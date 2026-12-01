// Social PA — captures Ryan's in-app feedback so the background scouts (and chat) can learn from it.
// POST appends a feedback entry; GET returns the aggregated disliked/liked lists.
// Stored in Vercel Blob (one small JSON array). The scheduled scouts GET this endpoint each run.
import { put, list } from '@vercel/blob';

export const maxDuration = 20;
const PATH = 'feedback/log.json';

async function readLog(token) {
  try {
    const { blobs } = await list({ prefix: PATH, token });
    if (blobs && blobs[0]) {
      const r = await fetch(blobs[0].url + '?t=' + Date.now(), { cache: 'no-store' });
      if (r.ok) { const j = await r.json(); if (Array.isArray(j)) return j; }
    }
  } catch (_) {}
  return [];
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') { res.status(200).end(); return; }

  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!token) { res.status(500).json({ error: 'Feedback store not configured.' }); return; }

  if (req.method === 'GET') {
    const log = await readLog(token);
    // aggregate newest-first, dedupe by title
    const dis = new Map(), lik = new Map();
    for (const e of log) {
      const t = (e && e.title ? String(e.title) : '').trim();
      if (!t) continue;
      if (e.action === 'dislike') { dis.set(t.toLowerCase(), { title: t, reasons: e.reasons || [], note: e.note || '' }); lik.delete(t.toLowerCase()); }
      else if (e.action === 'like') { lik.set(t.toLowerCase(), { title: t }); dis.delete(t.toLowerCase()); }
      else if (e.action === 'clear') { dis.delete(t.toLowerCase()); lik.delete(t.toLowerCase()); }
    }
    res.status(200).json({ disliked: [...dis.values()], liked: [...lik.values()], count: log.length });
    return;
  }

  if (req.method !== 'POST') { res.status(405).json({ error: 'GET or POST only' }); return; }

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = null; } }
  const action = body && ['dislike', 'like', 'clear'].includes(body.action) ? body.action : null;
  const title = body && typeof body.title === 'string' ? body.title.trim().slice(0, 160) : '';
  if (!action || !title) { res.status(400).json({ error: 'Need action and title.' }); return; }

  try {
    const log = await readLog(token);
    log.push({
      action, title,
      key: body.key ? String(body.key).slice(0, 60) : '',
      reasons: Array.isArray(body.reasons) ? body.reasons.slice(0, 8).map(r => String(r).slice(0, 40)) : [],
      note: typeof body.note === 'string' ? body.note.slice(0, 300) : '',
      ts: Date.now()
    });
    const trimmed = log.slice(-300);
    await put(PATH, JSON.stringify(trimmed), {
      access: 'public', contentType: 'application/json',
      allowOverwrite: true, addRandomSuffix: false, cacheControlMaxAge: 0, token
    });
    res.status(200).json({ ok: true, count: trimmed.length });
  } catch (err) {
    res.status(500).json({ error: 'Could not save feedback', detail: String(err && err.message || err) });
  }
}
