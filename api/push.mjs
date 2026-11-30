// Social PA — sends a Web Push nudge to Ryan's stored subscriptions.
// Triggered two ways:
//   1) Vercel Cron (GET, header x-vercel-cron) — the weekly accountability nudge.
//   2) An authorised POST (Authorization: Bearer <PUSH_TOKEN>) — e.g. "new options are in",
//      sent by the scheduled scour task with a custom {title, body, url}.
import webpush from 'web-push';
import { list } from '@vercel/blob';

const BLOB_PATH = 'push/subs.json';

function defaultNudge() {
  const dow = new Date().toLocaleDateString('en-ZA', { timeZone: 'Africa/Johannesburg', weekday: 'short' });
  if (dow === 'Sat' || dow === 'Sun') return { title: 'Social PA', body: 'Weekend plan sorted? Your picks are waiting — lock one in 👀', url: './' };
  return { title: 'Social PA', body: 'Two outings make a good week. Got your midweek one booked? Take a look 👀', url: './' };
}

export default async function handler(req, res) {
  const pushToken = process.env.PUSH_TOKEN;
  const isCron = !!req.headers['x-vercel-cron'];
  const auth = req.headers['authorization'] || '';
  if (!isCron && !(pushToken && auth === 'Bearer ' + pushToken)) {
    res.status(401).json({ error: 'unauthorized' }); return;
  }

  const vpub = process.env.VAPID_PUBLIC, vpriv = process.env.VAPID_PRIVATE;
  const vsub = process.env.VAPID_SUBJECT || 'mailto:ryan@flash-forward.co.za';
  if (!vpub || !vpriv) { res.status(500).json({ error: 'VAPID keys not configured.' }); return; }
  webpush.setVapidDetails(vsub, vpub, vpriv);

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  const base = (body && (body.title || body.body)) ? body : defaultNudge();
  const payload = JSON.stringify({ title: base.title || 'Social PA', body: base.body || defaultNudge().body, url: base.url || './' });

  const btoken = process.env.BLOB_READ_WRITE_TOKEN;
  let subs = [];
  try {
    const { blobs } = await list({ prefix: BLOB_PATH, token: btoken });
    if (blobs && blobs[0]) {
      const r = await fetch(blobs[0].url + '?t=' + Date.now(), { cache: 'no-store' });
      if (r.ok) subs = await r.json();
    }
  } catch (_) { /* none yet */ }
  if (!Array.isArray(subs) || !subs.length) { res.status(200).json({ sent: 0, note: 'no subscriptions yet' }); return; }

  let sent = 0, gone = 0, failed = 0;
  await Promise.all(subs.map(async s => {
    try { await webpush.sendNotification(s, payload); sent++; }
    catch (e) { if (e && (e.statusCode === 404 || e.statusCode === 410)) gone++; else failed++; }
  }));
  res.status(200).json({ sent, gone, failed, total: subs.length });
}
