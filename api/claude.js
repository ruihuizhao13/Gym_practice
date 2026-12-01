// Practice Gym · AI backend (Vercel serverless function, served at /api/claude)
//
// The web page sends its prompt here. This function adds the secret API key,
// which lives only in Vercel's settings (ANTHROPIC_API_KEY), and passes the
// request on to Claude. The key never reaches the browser.
//
// Guard rails, so a stranger can't use the key for anything else:
//  - only calls coming from this site's own pages are accepted
//  - the model is chosen here, not by the page
//  - reply length and prompt size are capped

const MODELS = {
  default: process.env.PG_MODEL || 'claude-sonnet-5-5',
  quick: process.env.PG_QUICK_MODEL || 'claude-haiku-5-5',
};
const MAX_TOKENS = 4096;
const MAX_MESSAGES = 80;
const MAX_CHARS = 120000;
const UPSTREAM = (process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com') + '/v1/messages';

function reply(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
}

function originAllowed(request) {
  const origin = request.headers.get('origin');
  if (!origin) return false;
  let originHost;
  try { originHost = new URL(origin).host; } catch { return false; }
  const host = request.headers.get('x-forwarded-host') || request.headers.get('host');
  if (originHost === host) return true;
  // Optional: extra sites allowed to use this backend, comma separated,
  // e.g. ALLOWED_ORIGINS=https://yourname.github.io
  const extra = (process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  return extra.includes(origin);
}

function cleanMessages(list) {
  if (!Array.isArray(list) || list.length === 0 || list.length > MAX_MESSAGES) return null;
  let chars = 0;
  const out = [];
  for (const m of list) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant') || typeof m.content !== 'string') return null;
    chars += m.content.length;
    out.push({ role: m.role, content: m.content });
  }
  if (chars > MAX_CHARS || out[0].role !== 'user') return null;
  return out;
}

export async function POST(request) {
  if (!originAllowed(request)) return reply(403, { error: 'forbidden_origin' });

  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return reply(500, { error: 'missing_key' });

  let body;
  try { body = await request.json(); } catch { return reply(400, { error: 'bad_request' }); }
  const messages = cleanMessages(body && body.messages);
  if (!messages) return reply(400, { error: 'bad_request' });
  const model = body.tier === 'quick' ? MODELS.quick : MODELS.default;
  const stream = body.stream === true;

  let upstream;
  try {
    upstream = await fetch(UPSTREAM, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({ model, max_tokens: MAX_TOKENS, messages, stream }),
      signal: request.signal,
    });
  } catch {
    return reply(502, { error: 'upstream_unreachable' });
  }

  // Pass Claude's answer (or error) straight back to the page, streaming if asked.
  return new Response(upstream.body, {
    status: upstream.status,
    headers: {
      'content-type': upstream.headers.get('content-type') || 'application/json',
      'cache-control': 'no-store',
    },
  });
}

export function GET() {
  // Lets you check the backend is alive by opening /api/claude in a browser.
  return reply(200, { ok: true, key_set: Boolean(process.env.ANTHROPIC_API_KEY) });
}
