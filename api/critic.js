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

const buildPrompt = (query) => `Search the web for published critic reviews or ratings of this specific wine: "${query}". Check sources like Halliday Wine Companion, Wine Spectator, Decanter, James Suckling, Vivino, and similar.

Respond ONLY with valid JSON, no markdown, no preamble:
{
  "found": true or false,
  "summary": "One to two sentences paraphrasing what critics say, in your own words, no direct quotes over a few words",
  "score": "e.g. '94 points' or '4.2/5' if a specific score exists, otherwise null",
  "source": "Name of the publication or site the info came from",
  "source_url": "URL if available, otherwise null"
}

If nothing credible is found for this exact wine, set found to false and leave other fields null.`;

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
    const { wine } = req.body || {};
    if (typeof wine !== 'string' || !wine.trim() || wine.length > 300) {
      res.status(400).json({ error: { message: 'A wine name is required.' } });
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
        max_tokens: 8000,
        output_config: { effort: 'low' },
        messages: [{ role: 'user', content: buildPrompt(wine.trim()) }],
        tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 3 }],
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
