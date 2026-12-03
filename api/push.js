/* /api/push.js — OneSignal REST API (zero custom crypto, zero npm deps)

   Only a signed-in user can send, and only to their own workspace's devices:
   the workspace comes from their profile, never from the request. No CORS
   headers are sent, so only pages on this site can call it from a browser. */
"use strict";

const ONESIGNAL_APP_ID       = process.env.ONESIGNAL_APP_ID;
const ONESIGNAL_REST_API_KEY = process.env.ONESIGNAL_REST_API_KEY;

const MAX_TITLE_CHARS   = 100;
const MAX_MESSAGE_CHARS = 500;

module.exports = async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });

  const url     = process.env.SUPABASE_URL      || process.env.VITE_SUPABASE_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
  if (!ONESIGNAL_APP_ID || !ONESIGNAL_REST_API_KEY || !url || !anonKey) {
    return res.status(500).json({ error: "Notifications are not configured in the Vercel env vars" });
  }

  const token = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || "")?.[1];
  if (!token) return res.status(401).json({ error: "Please sign in to send notifications" });

  const { title, message } = req.body || {};
  if (!title && !message) return res.status(400).json({ error: "title or message required" });

  try {
    const asUser = { apikey: anonKey, Authorization: `Bearer ${token}` };
    const userRes = await fetch(`${url}/auth/v1/user`, { headers: asUser });
    const user = userRes.ok ? await userRes.json() : null;
    if (!user?.id) return res.status(401).json({ error: "Your session has expired. Please sign in again" });

    const profRes = await fetch(`${url}/rest/v1/profiles?id=eq.${encodeURIComponent(user.id)}&select=workspace_id`, { headers: asUser });
    if (!profRes.ok) throw new Error(`profile lookup ${profRes.status}`);
    const workspaceId = (await profRes.json())[0]?.workspace_id;
    if (!workspaceId) return res.status(403).json({ error: "No workspace found for this account" });

    const response = await fetch("https://onesignal.com/api/v1/notifications", {
      method:  "POST",
      headers: {
        "Authorization": `Basic ${ONESIGNAL_REST_API_KEY}`,
        "Content-Type":  "application/json",
        "Accept":        "application/json",
      },
      body: JSON.stringify({
        app_id:                    ONESIGNAL_APP_ID,
        include_external_user_ids: [String(workspaceId)],
        channel_for_external_user_ids: "push",
        headings:                  { en: String(title   || "SKUFlow").slice(0, MAX_TITLE_CHARS) },
        contents:                  { en: String(message || "").slice(0, MAX_MESSAGE_CHARS) },
      }),
    });

    const data = await response.json();
    if (!response.ok) return res.status(response.status).json({ error: data });
    return res.status(200).json({ ok: true, recipients: data.recipients || 0, id: data.id });
  } catch (e) {
    console.error("Push error:", e);
    return res.status(500).json({ error: "The notification could not be sent" });
  }
};
