// Reads files and builds meeting tables with Claude, for signed-in people only.
// The browser sends { prompt, images:[{media_type,data}], tier, json }.
import Anthropic from '@anthropic-ai/sdk';
import { bearer, caller, send, readJson } from './_auth.js';

export const config = { maxDuration: 300 };

const client = new Anthropic(); // reads ANTHROPIC_API_KEY
const MODEL = process.env.OIQ_MODEL || 'claude-opus-5-6';
// How hard Claude thinks for each kind of job.
const EFFORT = { default: 'low', complex: 'medium' };

function firstJson(text) {
  const t = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  try { return JSON.parse(t); } catch {}
  const s = t.search(/[[{]/);
  if (s < 0) throw new Error('Claude did not return JSON');
  const open = t[s], close = open === '{' ? '}' : ']';
  for (let e = t.lastIndexOf(close); e > s; e = t.lastIndexOf(close, e - 1)) {
    try { return JSON.parse(t.slice(s, e + 1)); } catch {}
  }
  throw new Error('Claude did not return valid JSON');
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
  const who = await caller(bearer(req));
  if (!who) return send(res, 401, { error: 'Please sign in again.' });
  // Reading files and building tables are admin jobs, except notes people add.
  if (!who.profile.is_admin && !who.profile.can_add_notes) return send(res, 403, { error: 'Not allowed.' });

  let body;
  try { body = await readJson(req); } catch { return send(res, 400, { error: 'Bad request' }); }
  const prompt = String(body.prompt || '');
  if (!prompt) return send(res, 400, { error: 'Missing prompt' });
  const images = Array.isArray(body.images) ? body.images.slice(0, 8) : [];
  const tier = body.tier === 'complex' ? 'complex' : 'default';

  const content = [
    ...images.map(im => ({ type: 'image', source: { type: 'base64', media_type: im.media_type || 'image/jpeg', data: String(im.data || '') } })),
    { type: 'text', text: body.json ? prompt + '\n\nRespond with only the JSON, no other text.' : prompt }
  ];

  try {
    const stream = client.beta.messages.stream({
      model: MODEL,
      max_tokens: 64000,
      output_config: { effort: EFFORT[tier] },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      messages: [{ role: 'user', content }]
    });
    const msg = await stream.finalMessage();
    if (msg.stop_reason === 'refusal') return send(res, 422, { error: 'Claude declined to read this content.', code: 'refusal' });
    const text = msg.content.filter(b => b.type === 'text').map(b => b.text).join('');
    if (msg.stop_reason === 'max_tokens') return send(res, 502, { error: 'Claude’s answer was cut off. Try fewer pages at once.' });
    if (!body.json) return send(res, 200, { text });
    try { return send(res, 200, { json: firstJson(text) }); }
    catch (e) { return send(res, 502, { error: e.message }); }
  } catch (err) {
    if (err instanceof Anthropic.RateLimitError) return send(res, 429, { error: 'Claude is busy or the usage limit was reached. Try again shortly.' });
    if (err instanceof Anthropic.AuthenticationError) return send(res, 500, { error: 'The Claude API key is missing or wrong in the site settings.' });
    if (err instanceof Anthropic.APIError) return send(res, 502, { error: `Claude error (${err.status ?? 'network'}): ${err.message}` });
    return send(res, 500, { error: err.message || 'Server error' });
  }
}
