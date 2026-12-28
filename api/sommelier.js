// Same public project URL and anon key the page itself uses (not secrets).
const SUPABASE_URL = 'https://aksjkadglsefsomeakkt.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFrc2prYWRnbHNlZnNvbWVha2t0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODUxMDcyMjYsImV4cCI6MjEwMDY4MzIyNn0.uMEHpI4bwRYYpbeioh5snddGeroH89JkPr_0A1Cy56g';

// Returns 200 if the caller has a valid app session, otherwise the status to send.
async function checkSession(req) {
  const auth = req.headers.authorization || '';
  if (!/^Bearer \S+$/.test(auth)) return 401;
  try {
    const r = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: auth },
      signal: AbortSignal.timeout(8000),
    });
    if (r.ok) return (await r.json()).id ? 200 : 401;
    return r.status === 429 || r.status >= 500 ? 503 : 401;
  } catch {
    return 503;
  }
}

const MAX_FILES = 20;
const MAX_TEXT = 30000;

const SYSTEM = 'You are the sommelier inside a wine app. Only help with wine: reading wine lists and labels, recommending wines, pairing and serving. If a request is about anything else, decline in one short sentence.';

// Only what the app sends: base64 photos or PDFs, then one text block.
function isValidContent(content) {
  if (!Array.isArray(content) || content.length < 1 || content.length > MAX_FILES + 1) return false;
  const text = content[content.length - 1];
  if (text?.type !== 'text' || typeof text.text !== 'string' || !text.text || text.text.length > MAX_TEXT) return false;
  return content.slice(0, -1).every((b) => {
    if (b?.source?.type !== 'base64' || typeof b.source.data !== 'string') return false;
    if (b.type === 'image') return /^image\/(jpeg|png|webp|gif)$/.test(b.source.media_type);
    return b.type === 'document' && b.source.media_type === 'application/pdf';
  });
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).send('Method Not Allowed');
    return;
  }

  const session = await checkSession(req);
  if (session !== 200) {
    res.status(session).json({
      error: {
        message: session === 401
          ? 'Your session has ended. Please refresh the page and sign in again.'
          : 'Could not check your sign-in just now. Please try again shortly.',
      },
    });
    return;
  }

  try {
    const { content } = req.body || {};
    if (!isValidContent(content)) {
      res.status(400).json({ error: { message: `That request could not be read. Try fewer files (up to ${MAX_FILES}) or shorter notes.` } });
      return;
    }

    const apiRes = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': process.env.ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: 'claude-sonnet-5-6',
        // Includes the model's thinking tokens, so keep well above the reply length.
        max_tokens: 16000,
        output_config: { effort: 'low' },
        system: SYSTEM,
        messages: [{ role: 'user', content }],
      }),
    });

    const data = await apiRes.json();

    if (!apiRes.ok) {
      res.status(apiRes.status).json({ error: data.error || { message: 'Anthropic API error' } });
      return;
    }

    res.status(200).json(data);
  } catch (err) {
    res.status(500).json({ error: { message: err.message } });
  }
}
