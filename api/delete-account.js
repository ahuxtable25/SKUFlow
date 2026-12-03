// Vercel serverless function — "Delete account" in Settings → Account.
//
// The caller can only delete themselves: who they are comes from their
// Supabase session token, never from the request body. If they are the only
// login on the workspace, the workspace and its data go too (profiles,
// app_state, drafter_config, snapshots and draft_log cascade from it).
// The internal workspace can't be deleted this way.
//
// Vercel environment variables:
//   VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY   (already set for the app)
//   SUPABASE_SERVICE_ROLE_KEY                   (secret — never prefix with VITE_)
//
// No CORS headers are sent, so only pages on this site can call it from a browser.

const fail = (res, status, error) => res.status(status).json({ error });

export default async function handler(req, res) {
  if (req.method !== 'POST') return fail(res, 405, 'Method not allowed');

  const url        = process.env.SUPABASE_URL      || process.env.VITE_SUPABASE_URL;
  const anonKey    = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !anonKey || !serviceKey) {
    console.error('Delete account not configured', { url: !!url, anonKey: !!anonKey, serviceKey: !!serviceKey });
    return fail(res, 500, 'Account deletion is not set up yet. Please contact us.');
  }

  const token = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || '')?.[1];
  if (!token) return fail(res, 401, 'Please sign in again.');
  if (req.body?.confirm !== 'DELETE') return fail(res, 400, 'Type DELETE to confirm.');

  const admin = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' };
  const rest = async (path, options = {}) => {
    const r = await fetch(`${url}/rest/v1/${path}`, { ...options, headers: admin });
    if (!r.ok) throw new Error(`${options.method || 'GET'} ${path.split('?')[0]} ${r.status}: ${await r.text()}`);
    return r;
  };

  try {
    const userRes = await fetch(`${url}/auth/v1/user`, { headers: { apikey: anonKey, Authorization: `Bearer ${token}` } });
    if (!userRes.ok) return fail(res, 401, 'Your session has expired. Please sign in again.');
    const user = await userRes.json();
    if (!user?.id) return fail(res, 401, 'Please sign in again.');
    const uid = encodeURIComponent(user.id);

    const profile = (await (await rest(`profiles?id=eq.${uid}&select=workspace_id`)).json())[0];
    // No profile means an earlier attempt got part-way: only the sign-in is left.
    if (profile?.workspace_id) {
      const ws = encodeURIComponent(profile.workspace_id);
      const workspace = (await (await rest(`workspaces?id=eq.${ws}&select=tier`)).json())[0];
      if (workspace?.tier === 'internal') return fail(res, 403, 'This account can\'t be deleted from the app.');

      const others = await (await rest(`profiles?workspace_id=eq.${ws}&id=neq.${uid}&select=id`)).json();
      if (!others.length) {
        // Contact messages only lose their link when the workspace goes, so note them first
        const messages = await (await rest(`contact_submissions?workspace_id=eq.${ws}&select=id`)).json();
        await rest(`workspaces?id=eq.${ws}`, { method: 'DELETE' });
        if (messages.length) {
          await rest(`contact_submissions?id=in.(${messages.map(m => encodeURIComponent(m.id)).join(',')})`, { method: 'DELETE' });
        }
      }
    }

    // Removes the sign-in; a remaining profile row cascades with it
    const gone = await fetch(`${url}/auth/v1/admin/users/${uid}`, { method: 'DELETE', headers: admin });
    if (!gone.ok) throw new Error(`delete user ${gone.status}: ${await gone.text()}`);

    return res.status(200).json({ deleted: true });
  } catch (err) {
    console.error('Delete account error:', err);
    return fail(res, 500, 'The account could not be deleted. Please try again, or contact us.');
  }
}
