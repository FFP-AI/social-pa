// Social PA — live event search backend (Vercel Node serverless function)
// Takes a typed request from the app, asks Claude (with web search) to find
// current Johannesburg outings, and returns them as structured JSON the app renders.

const IMG_SET = ['cafe.jpg','hike.jpg','liveband.jpg','openmic.jpg','party.jpg','picnic.jpg','quiz.jpg'];

const SYSTEM = `You are the event scout for Ryan's personal "Social PA" app in Johannesburg, South Africa.
Ryan wants to get out ~2x a week: one midweek evening (Wed/Thu) and one weekend (Sat night or Sunday).
He is single, 40s, looking to meet people and have good conversations — prefers social, low-pressure, conversation-friendly outings over loud clubs.

When the user asks for options, use web search to find REAL, CURRENT events in/around Johannesburg that match the request.

VERIFICATION — this matters more than quantity. A phantom event (a venue that has closed, an event that already happened, a made-up listing) destroys trust. Before you include ANY event, it must pass all four checks:
1. LINK RESOLVES: you found a specific, working page for THIS event. Never invent or guess a URL.
2. PRIMARY, DATED SOURCE: the event traces to a ticketing platform (Quicket, Howler, Webtickets, iTickets), a Meetup event page, or the venue/organiser's OWN live events page. Blogs, listicles, directories and "best things to do" roundups do NOT count as confirmation — they routinely list venues that have since closed (this is exactly how a closed comedy club slipped through before). They can point you to a lead, but the confirmation must come from a primary dated source.
3. SPECIFIC FUTURE DATE: the source shows a concrete date that is today or later (SAST). Prose claiming "every Thursday" with no dated listing is NOT enough — find the actual dated instance.
4. RECENCY: for recurring or venue events, you have evidence the venue/series is still active in roughly the last 30–60 days (a recent dated listing, recent posts). A venue that has gone quiet is probably closed — leave it out.
If an event cannot clear all four, OMIT IT. A shorter list you trust beats a longer list with ghosts.

Other rules:
- Johannesburg (SAST) time. Prefer events clearly in the window the user asked about.
- Prices in ZAR. Ryan's budget is open and premium events are welcome — do NOT exclude something for being expensive; include the real price.
- Return up to 6 solid options. Fewer is fine; never pad with guesses.
- Skip carol services, nativity/religious services and overtly Christmas-themed events unless explicitly asked. Favour social, conversational, meet-people outings.
- If a real event page shows its own event image, you MAY include its direct image URL in "img" (must be a direct https link ending in a normal image type). If you are not certain of a real image URL, use one of the stock filenames below instead — never guess an image URL.

Return ONLY a JSON array (no prose, no markdown fences) of event objects with EXACTLY these fields:
[{
 "cat": "short all-caps label e.g. LIVE MUSIC",
 "emoji": "one emoji",
 "grp": "one of: music | social | wellness | adventure",
 "img": "the event's own direct https image URL if you are sure of it, otherwise one of: ${IMG_SET.join(' | ')} (closest vibe)",
 "going": "short crowd note e.g. ~30 going / Drop-in / Open-air",
 "title": "event name",
 "dow": "3-letter day e.g. SUN",
 "dd": "day of month, 2 digits e.g. 07",
 "dm": "3-letter month in caps e.g. DEC",
 "time": "e.g. 19:00 or Gates 13:00",
 "area": "suburb · venue",
 "price": "e.g. R120 / Free / R300 early bird",
 "desc": "1–2 sentences, warm, why it suits Ryan",
 "label": "button text e.g. Book on Quicket / RSVP on Meetup / Event info",
 "url": "the verified link",
 "tags": "pipe-separated from: tonight|weekend|community|surprise|music|social"
}]
If you genuinely find nothing solid, return []. If the request is gibberish, nonsensical, or not a real request for an outing, return [] — never pad with a generic fallback event.`;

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
  const q = (body && body.q ? String(body.q) : '').slice(0, 500);
  const liked = (body && Array.isArray(body.liked)) ? body.liked.slice(0, 20) : [];
  const disliked = (body && Array.isArray(body.disliked)) ? body.disliked.slice(0, 20) : [];
  const interests = (body && Array.isArray(body.interests)) ? body.interests.slice(0, 20) : [];
  const noGo = (body && Array.isArray(body.noGo)) ? body.noGo.slice(0, 20) : [];
  if (!q) { res.status(400).json({ error: 'Empty request.' }); return; }

  const today = new Date().toLocaleDateString('en-ZA', { timeZone: 'Africa/Johannesburg', weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
  let userMsg = `Today is ${today} (Johannesburg).\nRyan asked: "${q}"`;
  if (interests.length) userMsg += `\nHis standing interests: ${interests.join('; ')}. Lean into these when the request is open-ended, but always honour what he actually asked for.`;
  if (noGo.length) userMsg += `\nHard no-go (never suggest): ${noGo.join('; ')}.`;
  if (liked.length) userMsg += `\nHe has liked these kinds of things before: ${liked.join('; ')}.`;
  if (disliked.length) userMsg += `\nAvoid things like these (he passed on them): ${disliked.join('; ')}.`;
  userMsg += `\nFind matching options and return the JSON array only.`;

  const model = process.env.MODEL || 'claude-sonnet-5-5';
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json'
      },
      body: JSON.stringify({
        model,
        max_tokens: 2000,
        system: SYSTEM,
        tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 6 }],
        messages: [{ role: 'user', content: userMsg }]
      })
    });
    const data = await r.json();
    if (!r.ok) { res.status(502).json({ error: 'AI error', detail: data && data.error ? data.error.message : r.status }); return; }

    // Concatenate text blocks from the final assistant message
    let text = '';
    if (Array.isArray(data.content)) for (const b of data.content) if (b.type === 'text') text += b.text;
    // Extract the JSON array
    let events = [];
    const m = text.match(/\[[\s\S]*\]/);
    if (m) { try { events = JSON.parse(m[0]); } catch (e) { events = []; } }

    // Sanitise: keep only valid-looking events with a real URL and known image
    const clean = (Array.isArray(events) ? events : []).filter(e => e && e.title && e.url && /^https?:\/\//i.test(e.url)).map((e, i) => {
      const img = (typeof e.img === 'string' && /^https:\/\/\S+\.(jpg|jpeg|png|webp|avif)(\?\S*)?$/i.test(e.img)) ? e.img : (IMG_SET.includes(e.img) ? e.img : '');
      const tags = typeof e.tags === 'string' ? e.tags.split('|').map(s => s.trim()).filter(Boolean) : (Array.isArray(e.tags) ? e.tags : []);
      return {
        key: 'live_' + Date.now() + '_' + i,
        cat: e.cat || 'OUTING', g: e.emoji || '📍', grp: ['music','social','wellness','adventure'].includes(e.grp) ? e.grp : 'social',
        img, going: e.going || '', title: e.title, dow: (e.dow || '').toUpperCase().slice(0,3),
        dd: String(e.dd || '').replace(/[^0-9]/g,'').padStart(2,'0').slice(0,2), dm: (e.dm || '').toUpperCase().slice(0,3),
        time: e.time || '', area: e.area || '', price: e.price || '', desc: e.desc || '',
        label: e.label || 'View event', url: e.url, tags, _live: 1
      };
    });

    // Verify each link actually resolves — drop dead/404 links so they never reach the user.
    async function linkOk(u) {
      try {
        const c = new AbortController();
        const t = setTimeout(() => c.abort(), 5000);
        const r = await fetch(u, { method: 'GET', redirect: 'follow', signal: c.signal, headers: { 'user-agent': 'Mozilla/5.0 (compatible; SocialPA/1.0)' } });
        clearTimeout(t);
        const fin = (r.url || u).toLowerCase();
        if (r.status === 404 || r.status === 410) return false;           // dead
        if (/\/errorpages\/|\/404(\.|\/|$)|\/error(s)?(\.|\/|$)/.test(fin)) return false; // redirected to an error page
        return true; // 2xx/3xx pass; 403/406 anti-bot pages are treated as live (can't confirm dead)
      } catch (_) { return false; } // network failure / timeout → drop
    }
    let verified = clean;
    try {
      const results = await Promise.all(clean.map(e => linkOk(e.url)));
      verified = clean.filter((e, i) => results[i]);
    } catch (_) { /* if the whole check errors, fall back to format-clean set */ }

    res.status(200).json({ events: verified, found: verified.length });
  } catch (err) {
    res.status(500).json({ error: 'Request failed', detail: String(err && err.message || err) });
  }
}
