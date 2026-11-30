// Social PA — stores a Web Push subscription so the app can nudge Ryan when it's closed.
// The browser posts its PushSubscription here; we keep it in Vercel Blob (one small JSON array).
import { put, list } from '@vercel/blob';

const BLOB_PATH = 'push/subs.json';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') { res.status(200).end(); return; }
  if (req.method !== 'POST') { res.status(405).json({ error: 'POST only' }); return; }

  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!token) { res.status(500).json({ error: 'Push store not configured.' }); return; }

  let sub = req.body;
  if (typeof sub === 'string') { try { sub = JSON.parse(sub); } catch { sub = null; } }
  if (!sub || typeof sub.endpoint !== 'string') { res.status(400).json({ error: 'Invalid subscription.' }); return; }

  try {
    let subs = [];
    try {
      const { blobs } = await list({ prefix: BLOB_PATH, token });
      if (blobs && blobs[0]) {
        const r = await fetch(blobs[0].url + '?t=' + Date.now(), { cache: 'no-store' });
        if (r.ok) subs = await r.json();
      }
    } catch (_) { /* first write */ }
    if (!Array.isArray(subs)) subs = [];
    subs = subs.filter(s => s && s.endpoint !== sub.endpoint);
    subs.push(sub);
    subs = subs.slice(-5); // Ryan's handful of devices, newest kept

    await put(BLOB_PATH, JSON.stringify(subs), {
      access: 'public', contentType: 'application/json',
      allowOverwrite: true, addRandomSuffix: false, cacheControlMaxAge: 0, token
    });
    res.status(200).json({ ok: true, count: subs.length });
  } catch (err) {
    res.status(500).json({ error: 'Could not save subscription', detail: String(err && err.message || err) });
  }
}
