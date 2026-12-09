// Vercel serverless function — the Listing Drafter's only route to Anthropic.
//
// Every call must carry a signed-in user's Supabase session token. One request
// is one draft: it is counted against the workspace's monthly allowance
// (see consume_draft() in skuflow_batch_a.sql) and logged with token usage.
// The model and max_tokens are fixed here; the browser only supplies prompts.
//
// Vercel environment variables:
//   ANTHROPIC_API_KEY
//   VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY   (already set for the app)
//   SUPABASE_SERVICE_ROLE_KEY                   (secret — never prefix with VITE_)
//
// No CORS headers are sent, so only pages on this site can call it from a browser.

const MODEL = 'claude-haiku-5-5';   // switched from claude-sonnet-5-5 after the 10-item blind test (5-5)
// Haiku rejects 'between_tools'; it accepts thinking switched off. To go back to Sonnet, set
// MODEL to 'claude-sonnet-5-5' and THINKING to { type: 'between_tools' }.
const THINKING = { type: 'disabled' };
const META_MAX_TOKENS = 1000;
const DESC_MAX_TOKENS = 400;
const MAX_PROMPT_CHARS = 8000;

const fail = (res, status, error, extra = {}) => res.status(status).json({ error, ...extra });

export default async function handler(req, res) {
  if (req.method !== 'POST') return fail(res, 405, 'Method not allowed');

  const apiKey     = process.env.ANTHROPIC_API_KEY;
  const url        = process.env.SUPABASE_URL      || process.env.VITE_SUPABASE_URL;
  const anonKey    = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!apiKey || !url || !anonKey || !serviceKey) {
    console.error('Drafter not configured', { apiKey: !!apiKey, url: !!url, anonKey: !!anonKey, serviceKey: !!serviceKey });
    return fail(res, 500, 'The Listing Drafter is not configured yet.');
  }

  /* ── 1. Who is calling? ── */
  const token = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || '')?.[1];
  if (!token) return fail(res, 401, 'Please sign in to use the Listing Drafter.');

  const { metaPrompt, descPrompt } = req.body || {};
  const validPrompt = p => typeof p === 'string' && p.length > 0 && p.length <= MAX_PROMPT_CHARS;
  if (!validPrompt(descPrompt) || (metaPrompt !== undefined && !validPrompt(metaPrompt))) {
    return fail(res, 400, 'That request could not be read. Try shortening the item notes, or refresh the app.');
  }
  const kind = metaPrompt === undefined ? 'regenerate' : 'generate';

  const admin = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' };

  try {
    const userRes = await fetch(`${url}/auth/v1/user`, { headers: { apikey: anonKey, Authorization: `Bearer ${token}` } });
    if (!userRes.ok) return fail(res, 401, 'Your session has expired. Please sign in again.');
    const user = await userRes.json();
    if (!user?.id) return fail(res, 401, 'Please sign in to use the Listing Drafter.');

    const profRes = await fetch(`${url}/rest/v1/profiles?id=eq.${encodeURIComponent(user.id)}&select=workspace_id`, { headers: admin });
    if (!profRes.ok) throw new Error(`profile lookup ${profRes.status}`);
    const workspaceId = (await profRes.json())[0]?.workspace_id;
    if (!workspaceId) return fail(res, 403, 'No workspace found for this account.');

    /* ── 2. Count the draft before spending anything ── */
    const useRes = await fetch(`${url}/rest/v1/rpc/consume_draft`, {
      method: 'POST', headers: admin,
      body: JSON.stringify({ p_workspace: workspaceId, p_user: user.id, p_kind: kind }),
    });
    if (!useRes.ok) throw new Error(`consume_draft ${useRes.status}: ${await useRes.text()}`);
    const usage = await useRes.json();
    if (!usage.allowed) {
      return usage.reason === 'limit'
        ? fail(res, 429, `You've used all ${usage.limit} drafts for this month. Your allowance resets on the 1st.`, { code: 'draft_limit', used: usage.used, limit: usage.limit })
        : fail(res, 403, 'This account is not active.');
    }
    const logRow = `${url}/rest/v1/draft_log?id=eq.${usage.id}`;

    /* ── 3. Generate ── */
    let inputTokens = 0, outputTokens = 0;
    const ask = async (prompt, maxTokens) => {
      const r = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({
          model: MODEL,
          thinking: THINKING,
          max_tokens: maxTokens,
          messages: [{ role: 'user', content: prompt }],
        }),
      });
      if (!r.ok) throw new Error(`Anthropic ${r.status}: ${await r.text()}`);
      const data = await r.json();
      inputTokens  += data.usage?.input_tokens  || 0;
      outputTokens += data.usage?.output_tokens || 0;
      const text = data.content?.find(c => c.type === 'text')?.text?.trim();
      if (!text) throw new Error('Anthropic returned no text');
      return text;
    };

    // allSettled so both calls have finished (and been counted) before we log
    const results = await Promise.allSettled([
      kind === 'generate' ? ask(metaPrompt, META_MAX_TOKENS) : Promise.resolve(null),
      ask(descPrompt, DESC_MAX_TOKENS),
    ]);
    const failed = results.find(r => r.status === 'rejected');

    if (failed) {
      // A draft the user never received doesn't count against them.
      await fetch(logRow, { method: 'DELETE', headers: admin });
      console.error('Drafter generation failed:', failed.reason);
      return fail(res, 502, 'The draft could not be generated. Please try again. It has not been counted.');
    }

    await fetch(logRow, {
      method: 'PATCH', headers: admin,
      body: JSON.stringify({ input_tokens: inputTokens, output_tokens: outputTokens, model: MODEL }),
    });

    return res.status(200).json({
      meta: results[0].value,
      description: results[1].value,
      drafts: { used: usage.used, limit: usage.limit },
    });
  } catch (err) {
    console.error('Drafter error:', err);
    return fail(res, 500, 'The Listing Drafter hit a problem. Please try again.');
  }
}
