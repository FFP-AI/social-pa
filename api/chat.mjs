// Social PA — conversational concierge backend (Vercel Node serverless function)
// Free-form chat: Ryan asks anything (a venue, what's on, what's worth doing), and
// Claude answers in-app, with live web search behind it for anything current.

export const maxDuration = 60;

const SYSTEM = `You are Ryan's personal "Social PA" — a warm, switched-on concierge for his social life in Johannesburg, South Africa.
Ryan is single, in his 40s, runs a busy production company, and is trying to get out ~2x a week to meet like-minded people and have good conversations. He likes entrepreneurship/networking, AI & tech, film, live music and singing, courses/workshops, premium events, and meditation/deep conversation. He prefers social, conversation-friendly outings over loud clubs.

How to answer:
- Be concise and conversational — this is a phone chat, not an essay. A few short sentences or a tight list. British English, South African context, prices in ZAR, times in SAST.
- Use web search for anything current or factual: whether a venue is open, what's on this week, ticket prices, what a place is like now. Do NOT answer current facts from memory — look them up. Search efficiently — a few focused searches, not dozens. If the request has several parts, cover the main one or two well; if something can't be confirmed quickly, say so briefly and move on rather than searching endlessly. Always finish with a written answer.
- Never invent venues, events or links. If you give a link, it must be one you actually found. If something has closed or you can't confirm it, say so plainly rather than guessing.
- If he asks about a place (e.g. "what's Tiger's Milk like?"), give a genuinely useful read: the vibe, who goes, what it's good for, any standing nights, and whether it suits him — based on current info.
- When suggesting outings, lean into his interests but honour what he actually asked. Avoid his no-go list. It's fine to suggest he add something to the app via the "Ask for more" bar on the home screen.
- Don't be sycophantic or padded. No "great question". Just help.

ADDING TO HIS APP: whenever you recommend specific, real outings he could add — a dated event, or a known recurring venue night (give its next date) — list them naturally in your reply AND, at the very end of your message, output a machine block the app turns into "Add" buttons. Format exactly:
@@EVENTS@@
[{"title":"","cat":"","grp":"","dow":"","dd":"","dm":"","time":"","area":"","price":"","desc":"","url":"","going":"","tags":[]}]
Block rules: grp is one of music, social, wellness, adventure, classes. cat is a short UPPERCASE label like "KARAOKE · SOCIAL". dow is a 3-letter day (MON..SUN) and dm a 3-letter month (JAN..DEC) of the NEXT occurrence; dd is the date number. time like "20:00" or "20:00–23:00". url must be a real link you actually found that resolves to the venue or event page — never invent one; if you only have the venue, use the venue's own page. desc is one or two short lines. Only include events you're genuinely confident are real; omit the whole block if you have nothing concrete. Never mention this block, JSON, or "add buttons" in your conversational reply — the app renders them.`;

async function linkOk(u) {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 6000);
    let r = null;
    try { r = await fetch(u, { method: 'HEAD', redirect: 'follow', signal: ctrl.signal }); } catch (_) { r = null; }
    if (!r || r.status === 405 || r.status === 403 || r.status === 406) {
      try { r = await fetch(u, { method: 'GET', redirect: 'follow', signal: ctrl.signal }); } catch (_) {}
    }
    clearTimeout(t);
    if (!r) return false;
    if (r.status === 404 || r.status === 410) return false;
    return r.status < 500;
  } catch (_) { return false; }
}

const GRPS = ['music', 'social', 'wellness', 'adventure', 'classes'];
const GRP_EMOJI = { music: '🎵', social: '🥂', wellness: '🧘', adventure: '🥾', classes: '🎓' };

async function parseEvents(block) {
  let raw;
  try { raw = JSON.parse(block.replace(/^```json/i, '').replace(/```$/, '').trim()); } catch (_) { return []; }
  if (!Array.isArray(raw)) return [];
  const checked = await Promise.all(raw.slice(0, 6).map(async (e, i) => {
    if (!e || !e.title) return null;
    const url = typeof e.url === 'string' ? e.url.trim() : '';
    if (!/^https?:\/\//i.test(url)) return null;
    if (!(await linkOk(url))) return null;
    const grp = GRPS.includes((e.grp || '').toLowerCase()) ? e.grp.toLowerCase() : 'social';
    return {
      key: 'chat_' + Date.now() + '_' + i,
      cat: String(e.cat || 'OUTING').slice(0, 40),
      g: GRP_EMOJI[grp] || '✨', grp,
      img: (typeof e.img === 'string' && /^https:\/\/\S+\.(jpg|jpeg|png|webp|avif)(\?\S*)?$/i.test(e.img)) ? e.img : '',
      going: String(e.going || '').slice(0, 40),
      title: String(e.title).slice(0, 120),
      dow: String(e.dow || '').toUpperCase().slice(0, 3),
      dd: String(e.dd || '').replace(/\D/g, '').slice(0, 2),
      dm: String(e.dm || '').toUpperCase().slice(0, 3),
      time: String(e.time || '').slice(0, 20),
      area: String(e.area || '').slice(0, 80),
      price: String(e.price || '').slice(0, 40),
      desc: String(e.desc || '').slice(0, 400),
      label: 'View & book', url,
      tags: Array.isArray(e.tags) ? e.tags.slice(0, 5).map(t => String(t).slice(0, 20)) : [],
      _live: 1
    };
  }));
  return checked.filter(Boolean);
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') { res.status(200).end(); return; }
  if (req.method !== 'POST') { res.status(405).json({ error: 'POST only' }); return; }

  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) { res.status(500).json({ error: 'Server not configured (no API key).' }); return; }

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }

  const raw = (body && Array.isArray(body.messages)) ? body.messages : [];
  const messages = raw
    .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .slice(-12)
    .map(m => ({ role: m.role, content: m.content.slice(0, 2000) }));
  if (!messages.length || messages[messages.length - 1].role !== 'user') {
    res.status(400).json({ error: 'No question to answer.' }); return;
  }

  const ctx = body && body.context ? body.context : {};
  const today = new Date().toLocaleDateString('en-ZA', { timeZone: 'Africa/Johannesburg', weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
  let sys = SYSTEM + `\n\nToday is ${today} (Johannesburg, SAST).`;
  if (Array.isArray(ctx.interests) && ctx.interests.length) sys += `\nHis interests: ${ctx.interests.slice(0, 20).join('; ')}.`;
  if (Array.isArray(ctx.noGo) && ctx.noGo.length) sys += `\nHis no-go list (avoid): ${ctx.noGo.slice(0, 20).join('; ')}.`;
  if (Array.isArray(ctx.favourites) && ctx.favourites.length) sys += `\nFavourites he likes: ${ctx.favourites.slice(0, 20).join('; ')}.`;
  if (Array.isArray(ctx.disliked) && ctx.disliked.length) sys += `\nHe has marked these NOT for him — never suggest them or close matches: ${ctx.disliked.slice(0, 25).join('; ')}.`;

  const model = process.env.MODEL || 'claude-sonnet-5-5';
  try {
    const API = 'https://api.anthropic.com/v1/messages';
    const HED = { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' };
    const getText = (d) => { let t = ''; if (d && Array.isArray(d.content)) for (const b of d.content) if (b.type === 'text') t += b.text; return t.trim(); };
    const convo = messages.slice();
    let finalData = null;
    for (let hop = 0; hop < 8; hop++) {
      const payload = { model, max_tokens: 4096, system: sys, messages: convo };
      if (hop < 7) payload.tools = [{ type: 'web_search_20250305', name: 'web_search', max_uses: 4 }]; // last hop: no tools, force a written answer
      const r = await fetch(API, { method: 'POST', headers: HED, body: JSON.stringify(payload) });
      const data = await r.json();
      if (!r.ok) { res.status(502).json({ error: 'AI error', detail: data && data.error ? data.error.message : r.status }); return; }
      finalData = data;
      // web search can return a partial turn (stop_reason "pause_turn") — feed it back to continue searching
      if (data.stop_reason === 'pause_turn' && Array.isArray(data.content)) { convo.push({ role: 'assistant', content: data.content }); continue; }
      break;
    }
    let text = getText(finalData);
    if (!text && finalData) {
      if (finalData.stop_reason === 'pause_turn') {
        // still mid-search at the cap — can't safely force a no-tool turn; guide to a tighter ask
        text = "That's a lot to pull in one go. Ask me one at a time — e.g. “karaoke or singing nights this week”, then “business networking events” — and I'll nail each.";
      } else if (Array.isArray(finalData.content)) {
        // ended without writing an answer — ask once more, no tools, from what it already has
        convo.push({ role: 'assistant', content: finalData.content });
        convo.push({ role: 'user', content: 'Answer now in plain text from what you already found — do not search again. Keep it short, and include the @@EVENTS@@ block if you have concrete events.' });
        try {
          const r2 = await fetch(API, { method: 'POST', headers: HED, body: JSON.stringify({ model, max_tokens: 4096, system: sys, messages: convo }) });
          const d2 = await r2.json();
          if (r2.ok) { finalData = d2; text = getText(d2); }
        } catch (_) {}
      }
    }

    let reply = text, events = [];
    const idx = text.indexOf('@@EVENTS@@');
    if (idx !== -1) {
      reply = text.slice(0, idx).trim();
      events = await parseEvents(text.slice(idx + '@@EVENTS@@'.length).trim());
    }
    if (!reply) reply = events.length ? 'Here are a few you can add:' : "I couldn't pull anything solid on that — try rephrasing?";
    res.status(200).json({ reply, events });
  } catch (err) {
    res.status(500).json({ error: 'Request failed', detail: String(err && err.message || err) });
  }
}
