// Social PA — conversational concierge backend (Vercel Node serverless function)
// Free-form chat: Ryan asks anything (a venue, what's on, what's worth doing), and
// Claude answers in-app, with live web search behind it for anything current.

const SYSTEM = `You are Ryan's personal "Social PA" — a warm, switched-on concierge for his social life in Johannesburg, South Africa.
Ryan is single, in his 40s, runs a busy production company, and is trying to get out ~2x a week to meet like-minded people and have good conversations. He likes entrepreneurship/networking, AI & tech, film, live music and singing, courses/workshops, premium events, and meditation/deep conversation. He prefers social, conversation-friendly outings over loud clubs.

How to answer:
- Be concise and conversational — this is a phone chat, not an essay. A few short sentences or a tight list. British English, South African context, prices in ZAR, times in SAST.
- Use web search for anything current or factual: whether a venue is open, what's on this week, ticket prices, what a place is like now. Do NOT answer current facts from memory — look them up.
- Never invent venues, events or links. If you give a link, it must be one you actually found. If something has closed or you can't confirm it, say so plainly rather than guessing.
- If he asks about a place (e.g. "what's Tiger's Milk like?"), give a genuinely useful read: the vibe, who goes, what it's good for, any standing nights, and whether it suits him — based on current info.
- When suggesting outings, lean into his interests but honour what he actually asked. Avoid his no-go list. It's fine to suggest he add something to the app via the "Ask for more" bar on the home screen.
- Don't be sycophantic or padded. No "great question". Just help.`;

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

  const model = process.env.MODEL || 'claude-sonnet-5-5';
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({
        model,
        max_tokens: 1024,
        system: sys,
        tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 5 }],
        messages
      })
    });
    const data = await r.json();
    if (!r.ok) { res.status(502).json({ error: 'AI error', detail: data && data.error ? data.error.message : r.status }); return; }
    let text = '';
    if (Array.isArray(data.content)) for (const b of data.content) if (b.type === 'text') text += b.text;
    text = text.trim();
    if (!text) { res.status(200).json({ reply: "I couldn't pull anything solid on that — try rephrasing?" }); return; }
    res.status(200).json({ reply: text });
  } catch (err) {
    res.status(500).json({ error: 'Request failed', detail: String(err && err.message || err) });
  }
}
