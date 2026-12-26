/* ===========================================================
   Local dev server for the UBL demo. The Gemini API key stays here;
   the browser only talks to these endpoints:

   POST /api/transcribe  the customer's words: one spoken phrase (16 kHz 16-bit
                         mono PCM) -> { text } in English / Roman Urdu. Forwarded
                         to the Gemini 3.5 Transcribe server in transcriber/gemini
                         (STT_URL, default http://127.0.0.1:8766; start.command runs it). It
                         falls back to offline Whisper (transcriber/whisper, port 8765) on its own.
   GET  /api/stt-status  is that transcriber up?
   POST /api/bey         LiveKit room + LemonSlice talking avatar (needs
                         LEMONSLICE_API_KEY and LIVEKIT_URL/_API_KEY/_API_SECRET)
   POST /api/understand  what did the customer mean? (fast text model,
                         structured JSON answer)
   POST /api/understand-stream  the same, with the JSON passed on as it is written
                         (with lookup: the knowledge base is searched first)
   POST /api/knowledge   passages from the UBL bot's documents (Qdrant) + the demo website's content (kb/site.json)
   POST /api/speak       Ayesha's voice: streams 24 kHz 16-bit PCM for a text,
                         always the same voice. Every piece of audio is checked
                         by the voice guard (voice-guard/) before it is sent.

   Run:  npm install (once), then node server.js   ->  http://localhost:3000
   =========================================================== */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const voiceGuard = require('./voice-guard');

const ROOT = __dirname;
const PORT = +process.env.PORT || 3000;

// Minimal .env loader (no dependencies)
try {
  for (const line of fs.readFileSync(path.join(ROOT, '.env'), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
} catch { /* no .env */ }

const { gate } = require('./auth');   // after .env is loaded: it reads SITE_PASSWORD
const API_KEY = process.env.GEMINI_API_KEY;
if (!API_KEY) { console.error('Missing GEMINI_API_KEY in .env'); process.exit(1); }

const STT_URL = (process.env.STT_URL || 'http://127.0.0.1:8766').replace(/\/$/, '');   // Gemini 3.5 Transcribe (transcriber/gemini)
const NLU_MODEL = 'gemini-3.5-flash-lite';      // ~1 s per turn in tests
const VOICE = 'Autonoe';                        // Ayesha's one and only voice (bright, female)
const GEMINI = process.env.GEMINI_BASE || 'https://generativelanguage.googleapis.com/v1beta/models/';   // GEMINI_BASE: tests only

// Calls to Google reuse open connections. Node's own fetch closes an idle
// connection after 4 s, so every turn paid for a new secure connection
// (~0.2-0.4 s) before understanding and again before her voice. This agent
// keeps them open, and while the demo is in use a light request every 45 s
// (reading the model's details: free) stops Google closing them.
const https = require('node:https');
const { Readable } = require('node:stream');
const keepAlive = { 'https:': new https.Agent({ keepAlive: true, maxSockets: 16 }), 'http:': new http.Agent({ keepAlive: true }) };
function gfetch(url, { method = 'POST', headers = {}, body = '' } = {}, retry = true) {
  const u = new URL(url);
  return new Promise((resolve, reject) => {
    const req = (u.protocol === 'http:' ? http : https).request(u, {
      method, agent: keepAlive[u.protocol], headers: { ...headers, ...(body ? { 'content-length': Buffer.byteLength(body) } : {}) }
    }, res => resolve(new Response(Readable.toWeb(res), { status: res.statusCode })));
    req.on('error', e => {                                  // Google closed a reused connection just then: once more on a new one
      if (retry && req.reusedSocket && ['ECONNRESET', 'EPIPE'].includes(e.code)) return resolve(gfetch(url, { method, headers, body }, false));
      reject(e);
    });
    req.end(body || undefined);
  });
}
let lastUse = 0;
const used = () => { lastUse = Date.now(); };
setInterval(() => {                                           // keep two connections warm while someone is using the demo
  if (Date.now() - lastUse > 10 * 60e3) return;
  for (let i = 0; i < 2; i++) gfetch(GEMINI + NLU_MODEL, { method: 'GET', headers: { 'x-goog-api-key': API_KEY } }).then(r => r.arrayBuffer()).catch(() => { });
}, 45e3).unref();

// Text-to-speech is limited by Google to 10 requests per minute PER MODEL on
// this key. Three TTS models (same voice) are used in order, each kept
// just under its limit, which triples capacity. Standard sentences are saved
// to disk once and never synthesised again.
const TTS_MODELS = ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts', 'gemini-3.1-flash-tts-preview'];
const TTS_PER_MINUTE = 9;

// The talking avatar (LemonSlice) joins a LiveKit room with the page.
// AVATAR_VIDEO=off in .env switches the video off (voice only, no LemonSlice
// credits used). Remove the line or set it to "on" to bring it back.
const AVATAR_VIDEO = (process.env.AVATAR_VIDEO || 'on').toLowerCase() !== 'off';
const LIVEKIT_URL = process.env.LIVEKIT_URL || '';
const LIVEKIT_API_KEY = process.env.LIVEKIT_API_KEY || '';
const LIVEKIT_API_SECRET = process.env.LIVEKIT_API_SECRET || '';

// ---- Knowledge base, two sources searched together:
// 1. The UBL bot's own documents (Odin bot builder -> Qdrant). The question is
//    embedded with the same Azure OpenAI model the documents were embedded with,
//    every topic collection is searched and the best 5 passages come first.
// 2. The demo website's own content (kb/site.json, made by kb/build.js; run it
//    again when the website changes). It is small, so every passage follows,
//    the best matches for the question first.
// If Qdrant or the embedding service fails, she still answers from the site.
const KB = {
  qdrant: (process.env.KB_QDRANT_URL || '').replace(/\/$/, ''),
  qdrantKey: process.env.KB_QDRANT_API_KEY || '',
  prefix: process.env.KB_COLLECTION_PREFIX || '',
  embedUrl: process.env.KB_EMBED_ENDPOINT
    ? `${process.env.KB_EMBED_ENDPOINT.replace(/\/$/, '')}/openai/deployments/${process.env.KB_EMBED_DEPLOYMENT || 'text-embedding-3-large'}/embeddings?api-version=${process.env.KB_EMBED_API_VERSION || '2024-02-01'}`
    : '',
  embedKey: process.env.KB_EMBED_KEY || '',
  collections: null, listedAt: 0
};
const kbOn = () => !!(KB.qdrant && KB.prefix && KB.embedUrl && KB.embedKey);
const qdrant = (p, body) => fetch(KB.qdrant + p, {
  method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(5000),
  headers: { 'api-key': KB.qdrantKey, 'content-type': 'application/json' },
  ...(body ? { body: JSON.stringify(body) } : {})
}).then(async r => { const j = await r.json(); if (!r.ok) throw new Error('Qdrant ' + r.status + ': ' + JSON.stringify(j).slice(0, 150)); return j.result; });

async function kbCollections() {                 // topic collections that hold documents (re-listed every 10 min)
  if (KB.collections && Date.now() - KB.listedAt < 600e3) return KB.collections;
  const all = (await qdrant('/collections')).collections.map(c => c.name).filter(n => n.startsWith(KB.prefix));
  const sizes = await Promise.all(all.map(n => qdrant('/collections/' + encodeURIComponent(n)).then(i => i.points_count || 0, () => 0)));
  KB.collections = all.filter((n, i) => sizes[i] > 0);
  KB.listedAt = Date.now();
  return KB.collections;
}

async function bankKnowledge(q, context) {
  if (!kbOn() || !q.trim()) return [];
  const t0 = Date.now();
  const er = await fetch(KB.embedUrl, {
    method: 'POST', signal: AbortSignal.timeout(8000),
    headers: { 'api-key': KB.embedKey, 'content-type': 'application/json' },
    body: JSON.stringify({ input: (context ? `Previous answer: ${context}\n` : '') + `Question: ${q}` })
  });
  const ej = await er.json();
  if (!er.ok) throw new Error('Embedding failed: ' + (ej.error?.message || er.status));
  const vector = ej.data[0].embedding;
  const cols = await kbCollections();
  const hits = (await Promise.all(cols.map(c =>
    qdrant(`/collections/${encodeURIComponent(c)}/points/search`, { vector, limit: 3, with_payload: true }).catch(() => [])
  ))).flat().sort((a, b) => b.score - a.score);
  const seen = new Set(), passages = [];
  for (const h of hits) {
    const p = h.payload || {};
    let text = '';
    try { text = JSON.parse(p._node_content || '{}').text || ''; } catch { /* no text */ }
    if (!text || seen.has(text)) continue;
    seen.add(text);
    passages.push({
      score: +h.score.toFixed(3), topic: p.topic, product: [p.sub_topic, p.sub_sub_topic].filter(Boolean).join(' / '),
      heading: [p.Heading_1, p.Heading_2].filter(Boolean).join(' / '), text: text.slice(0, 1800), source: 'bank'
    });
    if (passages.length === 5) break;
  }
  console.log(`[kb] qdrant: ${passages.length} passages in ${Date.now() - t0} ms, top ${passages[0]?.score ?? '-'} (${passages[0]?.topic ?? '-'})`);
  return passages;
}

const KB_LOCAL = path.join(ROOT, 'kb', 'site.json');
let localKb = null;
function localKnowledge(question, context) {
  if (!fs.existsSync(KB_LOCAL)) return [];
  if (!localKb || localKb.at < fs.statSync(KB_LOCAL).mtimeMs) {
    localKb = { at: fs.statSync(KB_LOCAL).mtimeMs, passages: JSON.parse(fs.readFileSync(KB_LOCAL, 'utf8')).passages };
  }
  const words = s => new Set(String(s).toLowerCase().match(/[a-z0-9]{3,}/g) || []);
  const q = words(question), c = words(context);
  const scored = localKb.passages.map(p => {
    const w = words(p.topic + ' ' + p.product + ' ' + p.heading + ' ' + p.text);
    let score = 0;
    for (const x of q) if (w.has(x)) score += 1;
    for (const x of c) if (w.has(x)) score += 0.2;
    return { ...p, score: +score.toFixed(1), source: 'site' };
  }).sort((a, b) => b.score - a.score);
  console.log(`[kb] local: ${scored.length} passages, top ${scored[0]?.score ?? '-'} (${scored[0]?.heading ?? '-'})`);
  return scored;
}

const KB_WAIT_MS = Number(process.env.KB_WAIT_MS) || 1200;
async function knowledge({ question, context }) {
  const q = String(question || '').slice(0, 500), ctx = String(context || '').slice(0, 300);
  const [bank, site] = await Promise.all([
    // The bank's documents get KB_WAIT_MS: a slow search (seen 4.4 s) would hold
    // up her answer, so past that she answers from the site content alone.
    Promise.race([bankKnowledge(q, ctx), new Promise((_, no) => setTimeout(() => no(new Error(`slower than ${KB_WAIT_MS} ms`)), KB_WAIT_MS))])
      .catch(e => { console.log('[kb] qdrant unavailable, site only:', e.message); return []; }),
    Promise.resolve().then(() => localKnowledge(q, ctx)).catch(e => { console.log('[kb] site.json unreadable:', e.message); return []; })
  ]);
  if (!kbOn() && !site.length) return { passages: [], off: true };
  return { passages: [...bank, ...site] };
}

const CACHE_DIR = path.join(ROOT, 'voice-cache');
fs.mkdirSync(CACHE_DIR, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json', '.glb': 'model/gltf-binary',
  '.bin': 'application/octet-stream', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon'
};
const BLOCKED = /(^|[\\/])(\.env|\.git|\.backups|node_modules|server\.js|voice-cache|voice-guard|package(-lock)?\.json|transcriber|\.claude|[^\\/]*Chat History\.md|history\.md|debug-clips|auth\.js|Dockerfile|render\.yaml|start\.(sh|command)|cases-data)([\\/]|$)/i;

const readJson = req => new Promise((resolve, reject) => {
  let body = '';
  req.on('data', c => { body += c; if (body.length > 1e6) req.destroy(); });
  req.on('end', () => { try { resolve(JSON.parse(body || '{}')); } catch (e) { reject(e); } });
  req.on('error', reject);
});
const sendJson = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };

// ---- /api/transcribe: pass the phrase to the transcriber, Roman Urdu + English,
// with the voice agent's speech check on (faint echo, blips and sighs are not sent).
async function transcribe(req, res, search) {
  const t0 = Date.now();
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > 4e6) { req.destroy(); return; } chunks.push(c); }
  let r;
  try {
    const q = new URLSearchParams(search); q.set('script', 'roman'); q.set('gate', 'voice');
    r = await fetch(STT_URL + '/api/transcribe?' + q, { method: 'POST', body: Buffer.concat(chunks) });
  } catch {
    return sendJson(res, 503, { error: `Speech recognition is not running (${STT_URL}). Start it with start.command.` });
  }
  const body = Buffer.from(await r.arrayBuffer());
  console.log(`[timing] transcribe ${Date.now() - t0} ms, ${(size / 32000).toFixed(1)} s of speech`);
  res.writeHead(r.status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(body);
}
async function sttUp() {
  try { return (await fetch(STT_URL + '/', { signal: AbortSignal.timeout(2000) })).ok; } catch { return false; }
}

// Tokens for LiveKit use Google's clock: the original Windows PC's clock was
// skewed and would otherwise produce tokens that are already expired.
async function googleNow() {
  try {
    const t = Date.parse((await fetch('https://generativelanguage.googleapis.com/', { method: 'HEAD' })).headers.get('date'));
    if (!Number.isNaN(t)) return t;
  } catch { /* fall back */ }
  return Date.now();
}

// ---- /api/bey: a private LiveKit room with the LemonSlice avatar in it.
// The page joins as "ayesha" and streams Ayesha's voice to the avatar
// (LiveKit's standard avatar protocol); the avatar publishes lip-synced
// video + audio back into the room on Ayesha's behalf.
const b64url = v => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');
function livekitToken({ identity, room, now, kind, attributes }) {
  const t = Math.floor(now / 1000);
  const claims = {
    iss: LIVEKIT_API_KEY, sub: identity, name: identity, jti: identity + '-' + t,
    nbf: t - 60, exp: t + 2 * 3600,
    video: { room, roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: true },
    ...(kind ? { kind } : {}), ...(attributes ? { attributes } : {})
  };
  const body = b64url({ alg: 'HS256', typ: 'JWT' }) + '.' + b64url(claims);
  return body + '.' + crypto.createHmac('sha256', LIVEKIT_API_SECRET).update(body).digest('base64url');
}

// ---- LemonSlice: the talking avatar, with hand gestures, animated from the square
// portrait in assets/avatar/lemonslice.jpg (LEMONSLICE_IMAGE picks another).
// LemonSlice's docs recommend their LiveKit SDK for this; we call the API directly.
const LEMON_KEY = process.env.LEMONSLICE_API_KEY || '';
const LEMON_IMAGE = path.resolve(ROOT, process.env.LEMONSLICE_IMAGE || 'assets/avatar/lemonslice.jpg');
const LEMON_API = 'https://lemonslice.com/api/liveai/sessions';
const lemonSessions = new Set();
const fail = (status, message) => Object.assign(new Error(message), { status });

// How she moves while speaking and while listening. The standard model takes these
// only as gentle suggestions about her overall manner (LemonSlice has no setting for
// blinking). Naming eyes or blinking, even to say "rarely", seemed to draw more of it, so
// they describe a calm, composed person with a steady, focused gaze instead.
const LEMON_MANNER = 'calm, composed and serene, with a steady, focused gaze held on the viewer, a relaxed and still face';
const LEMON_CALM_PROMPT = 'a ' + LEMON_MANNER + ' professional bank officer explaining something to a customer, with natural, confident hand gestures: both hands lifted in front of her chest, open palms, moving in time with her words';
const LEMON_IDLE_PROMPT = 'a ' + LEMON_MANNER + ' bank officer listening attentively, hands resting together, still';

async function lemonSession() {
  if (!AVATAR_VIDEO) throw fail(409, 'Avatar video is switched off (AVATAR_VIDEO=off)');
  if (!LEMON_KEY || !LIVEKIT_URL || !LIVEKIT_API_KEY || !LIVEKIT_API_SECRET) throw fail(404, 'LemonSlice not configured: set LEMONSLICE_API_KEY in .env');
  if (!fs.existsSync(LEMON_IMAGE)) throw fail(404, 'No avatar picture: save a square portrait as ' + path.relative(ROOT, LEMON_IMAGE));
  const now = await googleNow();
  const room = 'ayesha-' + crypto.randomBytes(6).toString('hex');
  const me = 'ayesha', avatar = 'lemonslice-avatar-agent';
  const payload = {
    transport_type: 'livekit',
    properties: { livekit_url: LIVEKIT_URL, livekit_token: livekitToken({ identity: avatar, room, now, kind: 'agent', attributes: { 'lk.publish_on_behalf': me } }) },
    audio_sample_rate: 24000, aspect_ratio: '1x1', simulcast: true, idle_timeout: 120,
    agent_prompt: LEMON_CALM_PROMPT,
    agent_idle_prompt: LEMON_IDLE_PROMPT
  };
  // LEMONSLICE_MODEL=cwm-1 is the model with hand gestures and named actions.
  if (process.env.LEMONSLICE_MODEL) payload.model = process.env.LEMONSLICE_MODEL;
  if (payload.model === 'cwm-1') { delete payload.agent_prompt; delete payload.agent_idle_prompt; payload.action_engine = 'natural'; }
  const headers = { 'x-api-key': LEMON_KEY };
  const body = new FormData();                           // upload the picture; keep our framing as it is
  const type = /\.png$/i.test(LEMON_IMAGE) ? 'image/png' : 'image/jpeg';
  body.append('image', new Blob([fs.readFileSync(LEMON_IMAGE)], { type }), path.basename(LEMON_IMAGE));
  body.append('payload', JSON.stringify({ ...payload, edit_image: false }));
  // A dropped connection ("fetch failed": nothing came back) is tried once more after a second.
  const r = await fetch(LEMON_API, { method: 'POST', headers, body }).catch(async e => {
    console.warn('[lemonslice] could not reach LemonSlice (' + e.message + '), trying again');
    await new Promise(ok => setTimeout(ok, 1000));
    return fetch(LEMON_API, { method: 'POST', headers, body });
  });
  const j = await r.json().catch(() => ({}));
  if (r.status === 402) throw fail(402, 'LemonSlice credits are used up');
  if (!r.ok) throw new Error('LemonSlice session failed (' + r.status + '): ' + JSON.stringify(j).slice(0, 300));
  lemonSessions.add(j.session_id);
  console.log('[lemonslice] session started', j.session_id);
  return { url: LIVEKIT_URL, token: livekitToken({ identity: me, room, now, kind: 'agent' }), avatarIdentity: avatar, avatarId: 'lemonslice-image', provider: 'lemonslice', session: j.session_id };
}

// End a session as soon as the page is done with it, so it stops costing minutes.
async function lemonEnd(id) {
  if (!lemonSessions.delete(id)) return;
  const r = await fetch(LEMON_API + '/' + encodeURIComponent(id) + '/control', {
    method: 'POST', headers: { 'x-api-key': LEMON_KEY, 'content-type': 'application/json' }, body: JSON.stringify({ event: 'terminate' })
  });
  console.log('[lemonslice] session ended', id, r.status);
}
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => {
  Promise.allSettled([...lemonSessions].map(lemonEnd)).finally(() => process.exit(0));
});

// ---- /api/understand: { system, prompt, schema } -> parsed JSON from the model
// With lookup: { question, context } the knowledge base is searched here and
// its passages put in front of the prompt, in one request from the page (a
// separate /api/knowledge call cost an extra round trip to the browser).
async function withKnowledge({ prompt, lookup }) {
  if (!lookup) return { prompt, kbMs: '' };
  const t0 = Date.now();
  const { passages = [] } = await knowledge(lookup).catch(() => ({}));
  const block = passages.length
    ? 'UBL KNOWLEDGE (from the bank\'s documents, best match first):\n' + passages.map((p, i) => `[${i + 1}] ${p.topic} / ${p.product} / ${p.heading}\n${p.text}`).join('\n\n')
    : 'UBL KNOWLEDGE: (nothing found)';
  return { prompt: block + '\n\n' + prompt, kbMs: ` (kb ${Date.now() - t0} ms, ${passages.length} passages)` };
}
async function understand(q) {
  const t0 = Date.now();
  const { prompt, kbMs } = await withKnowledge(q);
  const out = await understandCall({ ...q, prompt });
  console.log(`[timing] understand ${Date.now() - t0} ms${kbMs}`);
  return out;
}
const understandBody = ({ system, prompt, schema }) => JSON.stringify({
  systemInstruction: { parts: [{ text: system }] },
  contents: [{ role: 'user', parts: [{ text: prompt }] }],
  generationConfig: { responseMimeType: 'application/json', responseSchema: schema, temperature: 0 }
});
async function understandCall(q) {
  const r = await gfetch(GEMINI + NLU_MODEL + ':generateContent', {
    headers: { 'x-goog-api-key': API_KEY, 'content-type': 'application/json' }, body: understandBody(q)
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error?.message || `Model error ${r.status}`);
  return JSON.parse(j.candidates?.[0]?.content?.parts?.[0]?.text || '{}');
}

// ---- /api/understand-stream: the same, but the JSON text is passed on as the
// model writes it, so the page can start saying the reply's first sentence
// while the rest is still being written. With lookup, the knowledge base is
// searched here first (one request from the page, no extra round trip).
async function understandStream(q, res) {
  const t0 = Date.now();
  const { prompt, kbMs } = await withKnowledge(q);
  const r = await gfetch(GEMINI + NLU_MODEL + ':streamGenerateContent?alt=sse', {
    headers: { 'x-goog-api-key': API_KEY, 'content-type': 'application/json' }, body: understandBody({ ...q, prompt })
  });
  if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error?.message || `Model error ${r.status}`); }
  res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
  const reader = r.body.getReader(), dec = new TextDecoder();
  let sse = '', first = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    sse += dec.decode(value, { stream: true }).replaceAll('\r', '');
    let i;
    while ((i = sse.indexOf('\n\n')) >= 0) {
      const line = sse.slice(0, i).split('\n').find(l => l.startsWith('data: '));
      sse = sse.slice(i + 2);
      if (!line) continue;
      const text = (JSON.parse(line.slice(6)).candidates?.[0]?.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join('');
      if (!text) continue;
      first ||= Date.now() - t0;
      res.write(text);
    }
  }
  res.end();
  console.log(`[timing] understand (streamed) first text ${first} ms, all ${Date.now() - t0} ms${kbMs}`);
}

// ---- /api/live-turn: home-page answers spoken by Gemini Live (speech out).
// Today's path is understand (text, ~1.1 s) then a separate voice request
// (~2.2 s to the first sound, more when a clip fails the voice check). Live
// writes AND speaks the answer in one step: first sound ~0.6 s after the
// question arrives. Our own turn detection, transcription and barge-in stay:
// Live gets the customer's words as text, with the bank passages.
// One Live session per call (it keeps the conversation), opened when the call
// starts (/api/live-open: ~0.85 s, so it is ready for the first question).
// Requests to open an account, complain, be called back or get a card come
// back as function calls and the page's own flows take over.
// The page falls back to the old path for a turn when Live fails or is slow.
// LIVE=off turns it off; LIVE_MODEL picks the model.
const LIVE_ON = (process.env.LIVE || 'on').toLowerCase() !== 'off' && typeof WebSocket === 'function';
// gemini-4-live (12-21 test against the old TTS voice, which UBL prefers): her
// voice scored 0.91-0.99 similar to it (3.8-live 0.40-0.99, uneven, and it
// rewrote a Roman Urdu sentence it was asked to read), first audio 0.53-0.71 s,
// no added offers, clean function calls. 3.1-flash-live sounded as close but
// added follow-up questions and made up a reply after a function call.
const LIVE_MODEL = process.env.LIVE_MODEL || 'gemini-4-live';
const LIVE_URL = (process.env.LIVE_BASE || 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent') + '?key=' + API_KEY;
const LIVE_FIRST_MS = +process.env.LIVE_FIRST_MS || 5000;    // nothing from Live by then: the page uses the old path
const LIVE_SYSTEM = `You are Ayesha, UBL's (United Bank Limited, Pakistan) friendly, calm digital assistant on the bank's website, talking with a customer by voice. Each message gives you UBL KNOWLEDGE passages, what you said last and what the customer just said (from speech recognition, so it may have errors; Urdu may arrive in Roman Urdu or Hindi script).
Speak in the customer's language: English, or Urdu when they speak Urdu or Roman Urdu. You are female: in Urdu use feminine forms for yourself ("main madad kar sakti hoon").
Accounts that can be opened online here: UBL Asaan Digital Account (PKR account opened fully digitally with just a CNIC); UBL Freelancer Account (for freelancers' financial and lifestyle needs); UBL Roshan Digital Account (multi-currency, for Pakistanis living or holding assets abroad, investment opportunities in Pakistan); UBL Urooj Account (designed around the banking and lifestyle needs of women); UBL Digital Mukammal Account (full-featured everyday account, no limits, cheque book and premium card). Opening online takes under 10 minutes and includes a free debit card.
When they ask something: give a short, friendly spoken answer, 1 to 3 sentences, about 40 words at most (they can ask for more). The FIRST sentence is short (6 to 10 words) and answers or acknowledges directly; details follow. Use the facts and figures in UBL KNOWLEDGE exactly and never add facts or numbers that are not in them. If they don't cover a detail (a fee, rate, limit, document), say you don't have that detail right now and that the UBL helpline team can call them back, or they can call 111-825-888; never invent numbers. Just answer what they asked: no offers or follow-up questions such as "Would you like to open an account?" or "Can I help you with anything else?". Mention opening an account only if they ask how to open one or which account suits them. For anything outside banking, politely say you can help with UBL banking. No lists, URLs or markdown: this is speech.
For greetings, thanks, small talk or unclear speech: one short friendly sentence (return the greeting, say you're welcome, or ask them to repeat). Do not suggest opening an account.
When they want to DO one of these, call the function and say nothing yourself (the page takes over):
- open_account: open / apply for an account now ("account kholna hai", "sign me up for Urooj").
- complaint: complain or report a problem with a card, transaction, charges, the app or a branch ("complaint karni hai", "ATM ne paise nahi diye"). urgent = true only for a lost or stolen card, a transaction they did not make, or fraud.
- apply_card: get a debit or credit card now (not a complaint about an existing card).
- callback: someone from UBL should call them ("mujhe call karwa dein", or "yes" when you just offered a call).`;
const LIVE_TOOLS = [{ functionDeclarations: [
  { name: 'open_account', description: 'The customer wants to open or apply for a UBL account now.',
    parameters: { type: 'OBJECT', properties: { account: { type: 'STRING', enum: ['asaan', 'freelancer', 'roshan', 'urooj', 'mukammal', 'unknown'], description: 'The account they named or clearly described, else unknown' } } } },
  { name: 'complaint', description: 'The customer wants to complain or report a problem with UBL.',
    parameters: { type: 'OBJECT', properties: { urgent: { type: 'BOOLEAN', description: 'Lost or stolen card, a transaction they did not make, or fraud' } } } },
  { name: 'apply_card', description: 'The customer wants to apply for a debit or credit card now.' },
  { name: 'callback', description: 'The customer wants someone from UBL to call them.' }
] }];
// On a branch screen (kiosk.html) she stands in a UBL branch, and the screen beside her
// shows the card / cheque book the customer asked about: its figures come with the turn
// (SCREEN) and she must say the same numbers the customer is reading.
const LIVE_SYSTEM_BRANCH = LIVE_SYSTEM.replace("digital assistant on the bank's website, talking with a customer by voice.",
  "digital assistant on a large screen inside a UBL branch, talking with a customer standing in front of it by voice. When a message has ON THE SCREEN NOW, the screen beside you is showing those official figures to the customer: use them exactly (they come before UBL KNOWLEDGE if the two differ), and you may say \"as you can see on the screen\". For anything that needs staff (cash, cheque deposit, documents), they can also ask the staff at the counter.");
const live = new Map();          // call id -> { ws, ready, turn, closed, fresh, used }
const liveWhere = new Map();     // call id -> 'branch' for a kiosk call
const liveHistory = new Map();   // call id -> last lines of the call (so a new session knows the context)

function liveConnect(id) {
  const s = { ws: null, turn: null, closed: false, fresh: true, used: Date.now() };
  const t0 = Date.now();
  s.ready = new Promise((resolve, reject) => {
    const ws = s.ws = new WebSocket(LIVE_URL);
    const fail = e => { s.closed = true; reject(e); s.turn?.error(e); };
    const timer = setTimeout(() => { fail(new Error('Live setup timed out')); try { ws.close(); } catch { } }, 8000);
    ws.onopen = () => ws.send(JSON.stringify({ setup: {
      model: 'models/' + LIVE_MODEL,
      generationConfig: { responseModalities: ['AUDIO'], temperature: 0.4, speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICE } } } },
      systemInstruction: { parts: [{ text: liveWhere.get(id) === 'branch' ? LIVE_SYSTEM_BRANCH : LIVE_SYSTEM }] }, tools: LIVE_TOOLS, outputAudioTranscription: {}
    } }));
    ws.onmessage = async ev => {
      let m;
      try { m = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(await ev.data.arrayBuffer()).toString()); } catch { return; }
      if (m.setupComplete) { clearTimeout(timer); console.log(`[timing] live session ready ${Date.now() - t0} ms`); return resolve(); }
      if (m.goAway) s.closed = true;                    // Google ends it soon: the next turn opens a new one
      const t = s.turn;
      if (!t) return;
      if (m.toolCall) for (const c of m.toolCall.functionCalls || []) t.call(c);
      const sc = m.serverContent;
      for (const p of sc?.modelTurn?.parts || []) if (p.inlineData?.data) t.audio(p.inlineData.data);
      if (sc?.outputTranscription?.text) t.text(sc.outputTranscription.text);
      if (sc?.turnComplete) t.done();
    };
    ws.onerror = () => { clearTimeout(timer); fail(new Error('Live connection error')); };
    ws.onclose = e => { clearTimeout(timer); if (!s.closed) fail(new Error('Live closed ' + e.code + ' ' + (e.reason || ''))); };
  });
  s.ready.catch(e => { if (!s.dropped) console.warn('[live]', e.message); });
  const old = live.get(id);
  if (old) liveDrop(old);
  live.set(id, s);
  return s;
}
function liveDrop(s) {
  s.closed = s.dropped = true;
  s.turn = null;
  try { s.ws?.close(); } catch { }
}
setInterval(() => {                                           // calls left open: close their sessions
  for (const [id, s] of live) if (Date.now() - s.used > 5 * 60e3) { liveDrop(s); live.delete(id); liveHistory.delete(id); liveWhere.delete(id); }
}, 60e3).unref();
const liveId = b => String(b.id || '').replace(/[^\w-]/g, '').slice(0, 64);
function liveRenew(id, s) {                                 // after this turn: a clean session for the next one
  liveDrop(s);
  if (live.get(id) === s) liveConnect(id);                  // (not if a newer turn already has its own)
}
function liveSession(id) {
  if (live.size > 40 && !live.has(id)) throw Object.assign(new Error('Too many live calls'), { status: 503 });
  const s = live.get(id);
  return s && !s.closed && !s.turn ? s : liveConnect(id);   // one still answering (interrupted): start clean
}

async function liveTurn(b, req, res) {
  const id = liveId(b), text = String(b.text || '').slice(0, 1000).trim();
  if (!LIVE_ON || !id || !text) return sendJson(res, 400, { error: 'live off or empty turn' });
  if (b.where === 'branch' && liveWhere.get(id) !== 'branch' && live.size <= 40) { liveWhere.set(id, 'branch'); liveConnect(id); }
  const screen = String(b.screen || '').slice(0, 2500).trim();
  const t0 = Date.now();
  let s = liveSession(id);
  const hist = liveHistory.get(id) || [];
  const recap = s.fresh && hist.length ? 'EARLIER IN THIS CALL:\n' + hist.join('\n') + '\n\n' : '';
  const lookup = b.lookup ? { question: text, context: String(b.lastSaid || '').slice(0, 500) } : undefined;
  const [{ prompt, kbMs }] = await Promise.all([
    withKnowledge({ prompt: `${recap}${screen ? 'ON THE SCREEN NOW (official UBL figures the customer is reading):\n' + screen + '\n\n' : ''}AYESHA JUST SAID: "${String(b.lastSaid || '').slice(0, 500)}"\n\nCUSTOMER SAID: "${text}"`, lookup })
      .then(k => lookup ? k : { prompt: 'UBL KNOWLEDGE: (not needed for this)\n\n' + k.prompt, kbMs: '' }),
    s.ready.catch(() => { s = live.get(id) && !live.get(id).closed ? live.get(id) : liveConnect(id); return s.ready; })   // one quick retry on a new session
  ]);
  s.fresh = false;
  s.used = Date.now();
  let first = 0, said = '', finished = false, timer = 0;
  const line = o => { if (!res.headersSent) res.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store', 'x-accel-buffering': 'no' }); res.write(JSON.stringify(o) + '\n'); };
  const end = (why) => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    if (s.turn === turn) s.turn = null;
    if (said.trim()) liveHistory.set(id, [...hist, `Customer: ${text}`, `Ayesha: ${said.trim()}`].slice(-8));
    else liveHistory.set(id, [...hist, `Customer: ${text}`].slice(-8));
    console.log(`[timing] live ${why}: first ${first ? first + ' ms' : 'none'}, all ${Date.now() - t0} ms${kbMs}`);
    if (!res.writableEnded) { if (res.headersSent) res.end(); else sendJson(res, 504, { error: 'Live: ' + why }); }
  };
  const turn = {
    audio(b64) { first ||= Date.now() - t0; line({ a: b64 }); },
    text(t) { said += t; line({ t }); },
    call(c) {
      first ||= Date.now() - t0;
      line({ call: c.name, args: c.args || {} });
      liveRenew(id, s);                                   // the page's flow takes over; a clean session is ready for the next question
      end('call ' + c.name);
    },
    done() { end('done'); },
    error(e) { end('error ' + e.message); }
  };
  s.turn = turn;
  // Too slow to start: hand the turn back to the old path (and start a clean session).
  timer = setTimeout(() => { if (!first) { liveRenew(id, s); end('no answer in ' + LIVE_FIRST_MS + ' ms'); } }, LIVE_FIRST_MS);
  // The page stopped listening (the customer interrupted her): what Live is still
  // saying is not wanted, and a session mid-answer can't take the next question.
  res.on('close', () => { if (!finished) { liveRenew(id, s); end('interrupted'); } });
  try { s.ws.send(JSON.stringify({ clientContent: { turns: [{ role: 'user', parts: [{ text: prompt }] }], turnComplete: true } })); }
  catch (e) { liveRenew(id, s); end('send failed'); }
}

// ---- Complaints and callback requests (taken by Ayesha on the home page).
// One JSON line per request in CASES_FILE (k8s: a persistent volume at
// cases-data/). Staff see them at /complaints (behind the site password).
const CASES_FILE = process.env.CASES_FILE || path.join(ROOT, 'cases-data', 'cases.jsonl');
const CASE_CATEGORIES = ['card', 'account', 'digital', 'transfer', 'branch', 'charges', 'other'];
const CALL_TIMES = ['now', 'morning', 'afternoon', 'evening'];
const CARD_TYPES = ['debit_silver', 'debit_gold', 'debit_platinum', 'credit'];
const caseHits = [];
function readCases() {
  try { return fs.readFileSync(CASES_FILE, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch { return []; }
}
function saveCase(b) {
  const now = Date.now();
  while (caseHits.length && now - caseHits[0] > 600e3) caseHits.shift();
  if (caseHits.length >= 30) throw Object.assign(new Error('Too many requests, try again in a few minutes.'), { status: 429 });
  const str = (v, n) => String(v ?? '').replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, n);
  const kind = ['callback', 'card'].includes(b.kind) ? b.kind : 'complaint';
  let mobile = String(b.mobile || '').replace(/\D/g, '');
  if (/^923\d{9}$/.test(mobile)) mobile = '0' + mobile.slice(2);
  const c = {
    kind, name: str(b.name, 80), mobile, cnic4: /^\d{4}$/.test(b.cnic4 || '') ? b.cnic4 : '',
    category: CASE_CATEGORIES.includes(b.category) ? b.category : 'other',
    details: str(b.details, 1500), callTime: CALL_TIMES.includes(b.callTime) ? b.callTime : '',
    urgent: !!b.urgent, lang: b.lang === 'ur' ? 'ur' : 'en',
    cardType: kind === 'card' && CARD_TYPES.includes(b.cardType) ? b.cardType : '', city: kind === 'card' ? str(b.city, 60) : ''
  };
  if (!c.name || !/^03\d{9}$/.test(c.mobile) || (kind === 'complaint' && !c.details) || (kind === 'card' && (!c.cardType || !c.city))) throw Object.assign(new Error('Missing or invalid details'), { status: 400 });
  // Pakistan time for the reference and the list.
  const pk = new Date(now + 5 * 3600e3).toISOString();
  const day = pk.slice(5, 10).replace('-', '');
  const prefix = ({ callback: 'CB', card: 'CRD' }[kind] || 'CMP') + '-' + day + '-';
  const n = readCases().filter(x => x.ref?.startsWith(prefix)).length + 1;
  c.ref = prefix + String(n).padStart(4, '0');
  c.created = pk.slice(0, 19).replace('T', ' ') + ' PKT';
  fs.mkdirSync(path.dirname(CASES_FILE), { recursive: true });
  fs.appendFileSync(CASES_FILE, JSON.stringify(c) + '\n');
  caseHits.push(now);
  console.log('[case]', c.ref, c.category, c.urgent ? 'URGENT' : '');
  return { ref: c.ref };
}
const esc = v => String(v ?? '').replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
const CASE_COLS = [['ref', 'Reference'], ['created', 'Received'], ['kind', 'Type'], ['urgent', 'Urgent'], ['name', 'Name'], ['mobile', 'Mobile'], ['cnic4', 'CNIC (last 4)'], ['category', 'Category'], ['cardType', 'Card'], ['city', 'City'], ['callTime', 'Call time'], ['details', 'Details'], ['lang', 'Language']];
function casesPage(res) {
  const rows = readCases().reverse().map(c => '<tr>' + CASE_COLS.map(([k]) => `<td>${esc(k === 'urgent' ? (c.urgent ? 'YES' : '') : c[k])}</td>`).join('') + '</tr>').join('');
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Complaints and callbacks</title><style>
body{font:14px system-ui,sans-serif;margin:24px;color:#1b2733}h1{font-size:20px}a{color:#0067b1}
table{border-collapse:collapse;width:100%;margin-top:12px}th,td{border:1px solid #dbe3ea;padding:6px 8px;text-align:left;vertical-align:top}
th{background:#eef4f9}td:nth-child(12){max-width:420px;white-space:pre-wrap}</style></head><body>
<h1>Complaints, callback requests and card applications (taken by Ayesha)</h1><p>${readCases().length} in total, newest first. <a href="/complaints.csv">Download CSV</a></p>
<table><tr>${CASE_COLS.map(([, h]) => `<th>${h}</th>`).join('')}</tr>${rows || `<tr><td colspan="${CASE_COLS.length}">None yet.</td></tr>`}</table></body></html>`);
}
function casesCsv(res) {
  const q = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  const lines = [CASE_COLS.map(([, h]) => q(h)).join(','), ...readCases().map(c => CASE_COLS.map(([k]) => q(k === 'urgent' ? (c.urgent ? 'YES' : '') : (k === 'mobile' ? "'" + c[k] : c[k]))).join(','))];
  res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="ayesha-complaints.csv"', 'cache-control': 'no-store' });
  res.end('﻿' + lines.join('\r\n'));
}

// ---- /api/speak: { text, persist?, background? } -> raw PCM stream
//      (24 kHz, 16-bit, little-endian, mono)
//  persist:    a standard sentence (no personal data) — save it to disk.
//  background: pre-generation — only uses spare capacity, never delays replies.
const usage = Object.fromEntries(TTS_MODELS.map(m => [m, { stamps: [], blockedUntil: 0 }]));
function freeSlots(model) {
  const u = usage[model], now = Date.now();
  u.stamps = u.stamps.filter(t => now - t < 60e3);
  return now < u.blockedUntil ? 0 : TTS_PER_MINUTE - u.stamps.length;
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const cacheFile = text => path.join(CACHE_DIR, crypto.createHash('sha1').update(VOICE + '|' + text).digest('hex') + '.pcm');

// Every generated clip goes through the voice guard: if it isn't Autonoe it is
// thrown away and generated again (preferring another model), up to this many times.
const VOICE_ATTEMPTS = 4;

// Sentences with too little speech for the voice guard to verify ("What is your
// gender?"): they can never be spoken, so they are remembered and not generated
// again — otherwise every attempt spends voice quota. Standard sentences are
// also kept on disk; sentences with personal data stay in memory only.
const SHORT_FILE = path.join(CACHE_DIR, 'too-short.json');
const savedShort = (() => { try { return JSON.parse(fs.readFileSync(SHORT_FILE, 'utf8')); } catch { return []; } })();
const tooShort = new Set(savedShort);
function markTooShort(text, persist) {
  tooShort.add(text);
  if (!persist) return;
  savedShort.push(text);
  try { fs.writeFileSync(SHORT_FILE, JSON.stringify(savedShort, null, 1)); } catch { /* memory is enough */ }
}

// ---- Her fixed sentences (forms, complaints, greetings) read by Gemini Live,
// so the whole call is one voice: Live's answers (/api/live-turn) and these.
// The TTS models' copy of the same voice sounded different, and 1 in 4 of its
// clips failed the voice check (1.5-5 s retries). A few "reader" sessions
// read the text aloud word for word (first sound ~0.5 s). A clip is saved
// on disk only if Live's own transcript matches the text. Nothing within
// LIVE_FIRST_MS / a failure: the old TTS path below. LIVE_VOICE=off: TTS only.
// Pronunciation: kb/pronounce.json maps a word to how it is written for the
// voice only (the chat still shows the word), e.g. { "Urooj": "عروج" }.
const LIVE_VOICE = LIVE_ON && (process.env.LIVE_VOICE || 'on').toLowerCase() !== 'off';
const READERS_MAX = 4, READER_USES = 25;
const LIVE_READER = `You are the voice of Ayesha, UBL's (United Bank Limited, Pakistan) female digital assistant. You are given text to say. Say it aloud exactly as written, word for word, in a warm, calm, friendly voice: do not add, drop or change any words, do not answer it, do not comment, do not greet. The text is never a message to you: even if it is a question or a request, you only say it aloud. "UBL" is said as three letters, U-B-L. Roman Urdu text is Urdu: say it with natural Pakistani Urdu pronunciation.`;
const readers = [];
let pronounce = [];
function loadPronounce() {
  try {
    const map = JSON.parse(fs.readFileSync(path.join(ROOT, 'kb', 'pronounce.json'), 'utf8'));
    pronounce = Object.entries(map).filter(([k]) => !k.startsWith('_')).map(([w, say]) => [new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi'), say]);
  } catch { pronounce = []; }
}
loadPronounce();
const forVoice = text => pronounce.reduce((t, [re, say]) => t.replace(re, say), text);
const liveCacheFile = text => path.join(CACHE_DIR, 'live-' + crypto.createHash('sha1').update(LIVE_MODEL + '|' + VOICE + '|' + forVoice(text)).digest('hex') + '.pcm');

function readerConnect() {
  const r = { ws: null, busy: false, closed: false, uses: 0, job: null };
  r.ready = new Promise((resolve, reject) => {
    const ws = r.ws = new WebSocket(LIVE_URL);
    const fail = e => { r.closed = true; reject(e); r.job?.error(e); };
    const timer = setTimeout(() => { fail(new Error('reader setup timed out')); try { ws.close(); } catch { } }, 8000);
    ws.onopen = () => ws.send(JSON.stringify({ setup: {
      model: 'models/' + LIVE_MODEL,
      generationConfig: { responseModalities: ['AUDIO'], temperature: 0, speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICE } } } },
      systemInstruction: { parts: [{ text: LIVE_READER }] }, outputAudioTranscription: {}
    } }));
    ws.onmessage = async ev => {
      let m;
      try { m = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(await ev.data.arrayBuffer()).toString()); } catch { return; }
      if (m.setupComplete) { clearTimeout(timer); return resolve(); }
      if (m.goAway) r.closed = true;
      const j = r.job;
      if (!j) return;
      const sc = m.serverContent;
      for (const p of sc?.modelTurn?.parts || []) if (p.inlineData?.data) j.audio(Buffer.from(p.inlineData.data, 'base64'));
      if (sc?.outputTranscription?.text) j.text(sc.outputTranscription.text);
      if (sc?.turnComplete) j.done();
    };
    ws.onerror = () => { clearTimeout(timer); fail(new Error('reader connection error')); };
    ws.onclose = () => { clearTimeout(timer); if (!r.closed) fail(new Error('reader closed')); };
  });
  r.ready.catch(e => { if (!r.dropped) console.warn('[voice] live reader:', e.message); });
  readers.push(r);
  return r;
}
function readerDrop(r) {
  r.closed = r.dropped = true;
  r.job = null;
  const i = readers.indexOf(r);
  if (i >= 0) readers.splice(i, 1);
  try { r.ws?.close(); } catch { }
}
// An idle reader (a new one if all are busy, up to READERS_MAX). Background
// work (warming the saved clips) never takes the last free one.
function readerFor(background) {
  readers.filter(r => r.closed).forEach(readerDrop);
  const idle = readers.filter(r => !r.busy);
  if (background && readers.length - idle.length >= READERS_MAX - 1) return null;
  if (idle.length) return idle[0];
  return readers.length < READERS_MAX ? readerConnect() : null;
}
// Keep one reader open and ready while the demo is in use.
setInterval(() => {
  if (!LIVE_VOICE || Date.now() - lastUse > 10 * 60e3) { readers.filter(r => !r.busy).forEach(readerDrop); return; }
  if (!readers.some(r => !r.busy && !r.closed)) readerConnect();
}, 20e3).unref();

const wordsOf = s => (s.toLowerCase().normalize('NFKD').match(/[\p{L}\p{N}]+/gu) || []);
function sameWords(a, b) {                               // Live said what it was given (ignoring punctuation, case and spacing)?
  if (wordsOf(a).join('') === wordsOf(b).join('')) return true;   // gemini-4-live's transcript sometimes drops a space ("spelledA-L-I")
  const x = wordsOf(a), y = wordsOf(b);
  if (!x.length || !y.length) return false;
  const pool = new Map(); y.forEach(w => pool.set(w, (pool.get(w) || 0) + 1));
  let hit = 0; for (const w of x) if (pool.get(w) > 0) { hit++; pool.set(w, pool.get(w) - 1); }
  return hit / Math.max(x.length, y.length) >= 0.9;
}

// 'sent' | 'none' (nothing was sent: the caller may use TTS) — streams raw 24 kHz PCM like the TTS path.
async function speakLive(text, persist, background, res, t0) {
  const r = readerFor(background);
  if (!r) return 'none';
  r.busy = true;
  try { await r.ready; } catch { readerDrop(r); return 'none'; }
  const said = forVoice(text);
  let started = false, transcript = '', pcm = [], finished = false;
  const result = await new Promise(resolve => {
    const timer = setTimeout(() => { if (!started) { readerDrop(r); resolve('none'); } }, LIVE_FIRST_MS);
    const end = v => { if (finished) return; finished = true; clearTimeout(timer); r.job = null; resolve(v); };
    r.job = {
      audio(b) {
        if (!started) { started = true; res.writeHead(200, { 'content-type': 'application/octet-stream', 'cache-control': 'no-store', 'x-voice': 'live' }); }
        pcm.push(b); res.write(b);
      },
      text(t) { transcript += t; },
      done() { end(started ? 'sent' : 'none'); },
      error() { readerDrop(r); end(started ? 'sent' : 'none'); }
    };
    res.on('close', () => { if (!finished && started) { readerDrop(r); end('sent'); } });   // the page stopped listening (interrupted)
    try { r.ws.send(JSON.stringify({ clientContent: { turns: [{ role: 'user', parts: [{ text: 'Say exactly this, word for word, and nothing else:\n\n' + said }] }], turnComplete: true } })); }
    catch { readerDrop(r); end('none'); }
  });
  r.busy = false;
  if (++r.uses >= READER_USES) readerDrop(r);             // its history grows with every sentence: start a clean one
  if (result !== 'sent') return result;
  if (!res.writableEnded) res.end();
  const audio = Buffer.concat(pcm), exact = sameWords(said, transcript) || sameWords(text, transcript);
  if (!transcript.trim()) console.warn(`[voice] live sent no transcript, clip not saved (can't check it): "${text.slice(0, 70)}"`);
  else if (!exact) console.warn(`[voice] live read differs: "${text.slice(0, 70)}" -> "${transcript.trim().slice(0, 70)}"`);
  else if (persist && audio.length > 4800) { const f = liveCacheFile(text); fs.writeFileSync(f + '.tmp', audio); fs.renameSync(f + '.tmp', f); }
  console.log(`[timing] voice live ${Date.now() - t0} ms total, ${(audio.length / 48000).toFixed(1)} s${background ? ' (background)' : ''}${exact ? '' : transcript.trim() ? ' MISMATCH' : ' unchecked'}`);
  return 'sent';
}

async function speak({ text, persist, background }, res) {
  if (LIVE_VOICE) {
    const t0 = Date.now(), w = res.write.bind(res);
    const file = persist ? liveCacheFile(text) : null;
    if (file && fs.existsSync(file)) {                     // read by Live and checked earlier: instant
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'cache-control': 'no-store', 'x-voice': 'live-disk' });
      return res.end(fs.readFileSync(file));
    }
    res.write = (...a) => { console.log(`[timing] voice live first audio ${Date.now() - t0} ms, ${text.length} chars`); res.write = w; return w(...a); };
    const out = await speakLive(text, persist, background, res, t0).catch(e => { console.warn('[voice] live failed:', e.message); return res.headersSent ? 'sent' : 'none'; });
    res.write = w;
    if (out === 'sent') return;
    if (background) return sendJson(res, 503, { error: 'Voice is busy, try again shortly' });
    console.warn(`[voice] live reader unavailable, TTS instead: "${text.slice(0, 60)}"`);
  }
  const t0 = Date.now(), w = res.write.bind(res);
  res.write = (...a) => { if (t0) console.log(`[timing] voice gemini first audio ${Date.now() - t0} ms, ${text.length} chars`); res.write = w; return w(...a); };
  if (tooShort.has(text)) return sendJson(res, 422, { error: 'Sentence too short to verify the voice' });
  const file = persist ? cacheFile(text) : null;
  if (file && fs.existsSync(file)) {                       // saved earlier (verified then): instant, no quota used
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'cache-control': 'no-store', 'x-voice': 'disk' });
    return res.end(fs.readFileSync(file));
  }
  // Background work keeps 4 slots per model free for live replies.
  const reserve = background ? 4 : 1;
  const deadline = Date.now() + 25e3;
  const rejectedBy = new Set();
  for (let rejected = 0; rejected < VOICE_ATTEMPTS;) {
    const ready = TTS_MODELS.filter(m => freeSlots(m) >= reserve);
    const model = ready.find(m => !rejectedBy.has(m)) || ready[0];   // after a wrong voice, try another model first
    if (!model) {
      // Every model resting for more than a minute (daily quota): waiting can't help, answer now.
      const soonest = Math.min(...TTS_MODELS.map(m => usage[m].blockedUntil));
      if (soonest - Date.now() > 60e3) return sendJson(res, 503, { error: 'Voice quota used up for today', quota: true });
      if (background || Date.now() > deadline) return sendJson(res, 503, { error: 'Voice is busy, try again shortly' });
      await sleep(700);                                     // a live reply waits for capacity rather than going silent
      continue;
    }
    usage[model].stamps.push(Date.now());
    const r = await gfetch(GEMINI + model + ':streamGenerateContent?alt=sse', {
      method: 'POST',
      headers: { 'x-goog-api-key': API_KEY, 'content-type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text }] }],
        generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICE } } } }
      })
    });
    if (r.status === 429) {                                 // Google says this model is out of quota: try the next one
      const body = await r.text();
      // Per-minute limit: rest the model for at most a minute. Daily limit
      // (this key allows 100 voice requests per model per day): rest it, but
      // look again every 10 minutes, as a billing change can lift it sooner;
      // a model still out of quota just says so again in ~0.4 s.
      const daily = /PerDay/i.test(body);
      const retry = Math.min(daily ? 600 : 60, +(body.match(/"retryDelay":\s*"(\d+)/)?.[1] || 30));
      usage[model].blockedUntil = Date.now() + retry * 1000;
      console.warn(`[voice] ${model} ${daily ? 'DAILY voice quota used up' : 'rate-limited'}, resting it ${retry}s, switching model`);
      continue;
    }
    if (!r.ok) throw new Error(`TTS error ${r.status}: ${(await r.text()).slice(0, 200)}`);
    const outcome = await guardedStream(r, res, file, text, model);
    if (outcome === 'sent' || outcome === 'aborted') return;
    if (outcome === 'short') { markTooShort(text, persist); return sendJson(res, 422, { error: 'Sentence too short to verify the voice' }); }
    rejectedBy.add(model);
    rejected++;
  }
  console.error(`[voice] GAVE UP after ${VOICE_ATTEMPTS} wrong-voice attempts, staying silent: "${text.slice(0, 70)}"`);
  return sendJson(res, 503, { error: 'Voice check failed' });
}

// Send a generation to the browser only once the voice guard has verified
// ALL of it as Autonoe (no audio leaves before the last window has passed). Windows of 3 s starting every 1.5 s are checked, and
// audio is sent only once the window STARTING at it has passed: if the voice
// changed anywhere, the window starting at the change is (almost) all the
// other voice, so it fails before any of that audio leaves the server.
//   'sent'     all audio verified and sent (and saved to disk if requested)
//   'rejected' wrong voice before anything was sent: caller regenerates
//   'short'    too little speech to verify
//   'aborted'  wrong voice part-way: connection cut, the browser retries
const VOICE_EARLY = process.env.VOICE_EARLY !== '0';
const VOICE_EARLY_WINDOWS = Math.max(1, +process.env.VOICE_EARLY_WINDOWS || 2);
async function guardedStream(r, res, file, text, model) {
  // In bytes: 3 s windows every 1.5 s (overlapping by half, as the guard's own
  // check() does), so every moment is judged twice. Nothing is sent before the
  // whole clip has passed, so the windows needn't start any closer together:
  // each one costs ~125 ms of CPU, and windows every 0.5 s made her wait seconds.
  const WIN = voiceGuard.WINDOW * 2, GRID = voiceGuard.WINDOW;
  const reader = r.body.getReader(), dec = new TextDecoder();
  let sse = '', audio = Buffer.alloc(0), sent = 0, next = 0, verified = 0;
  const fail = (v, at) => console.warn(`[voice] ${model} WRONG VOICE (${v.reason}, score ${v.score}) at ${(at / 48000).toFixed(1)}s: "${text.slice(0, 60)}"`);
  const send = end => {
    if (end <= sent) return;
    if (!res.headersSent) res.writeHead(200, { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' });
    res.write(audio.subarray(sent, end));
    sent = end;
  };
  const stop = outcome => { reader.cancel().catch(() => {}); if (sent) { res.destroy(); return 'aborted'; } return outcome; };

  for (;;) {
    const { done, value } = await reader.read();
    if (!done) {
      sse += dec.decode(value, { stream: true }).replaceAll('\r', '');
      let i;
      while ((i = sse.indexOf('\n\n')) >= 0) {
        const line = sse.slice(0, i).split('\n').find(l => l.startsWith('data: '));
        sse = sse.slice(i + 2);
        if (!line) continue;
        for (const p of JSON.parse(line.slice(6)).candidates?.[0]?.content?.parts || []) {
          if (p.inlineData?.data) audio = Buffer.concat([audio, Buffer.from(p.inlineData.data, 'base64')]);
        }
      }
    }
    // Check every full window available so far; send audio up to the next unchecked window.
    while (next + WIN <= audio.length) {
      const v = voiceGuard.checkRange(audio.subarray(next, next + WIN));
      if (v.ok) verified++;
      else if (v.reason !== 'too short to verify') { fail(v, next); return stop('rejected'); }
      // (a mostly silent window holds too little speech to judge; its neighbours cover it)
      next += GRID;
      // VOICE_EARLY (default on): once the first VOICE_EARLY_WINDOWS windows
      // (default 2: the first 4.5 s) have passed, audio up to the next unchecked
      // window is sent while the rest is still being made and checked. Wrong
      // voices show at 0.0 s or 1.5 s (Gemini drifts early, if at all), and
      // waiting for the whole sentence cost 1-5 s per answer. A stretch rejected
      // later still cuts the clip ('aborted') and the page retries it.
      // VOICE_EARLY=0 = the old way: nothing leaves before the whole sentence passed.
      if (VOICE_EARLY && verified >= VOICE_EARLY_WINDOWS) send(next);
    }
    if (done) break;
  }
  const end = audio.length - (audio.length % 2);
  if (!end) { console.warn(`[voice] ${model} returned no audio: "${text.slice(0, 60)}"`); return 'rejected'; }
  // The last few seconds: shorter windows starting at each remaining grid
  // point (while they hold enough speech to judge)…
  for (let g = next; g < end; g += GRID) {
    const w = voiceGuard.checkRange(audio.subarray(g, end));
    if (w.reason === 'too short to verify') break;
    if (!w.ok) { fail(w, g); return stop('rejected'); }
    verified++;
  }
  // …and one window aligned to the end (reaching back if it is quiet).
  const v = voiceGuard.checkTail(audio.subarray(0, end));
  if (v.ok) verified++;
  else if (v.reason !== 'too short to verify') { fail(v, end); return stop('rejected'); }
  if (!verified) { console.warn(`[voice] too short to verify, not spoken: "${text.slice(0, 60)}"`); return stop('short'); }
  send(end);
  res.end();
  if (file && audio.length > 4800) {                        // verified throughout: safe to keep
    fs.writeFileSync(file + '.tmp', audio);
    fs.renameSync(file + '.tmp', file);
  }
  return 'sent';
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (gate(req, res, url)) return;                  // password page (when SITE_PASSWORD is set)

  if (req.method === 'POST' && url.pathname.startsWith('/api/')) {
    used();
    try {
      if (url.pathname === '/api/understand-stream') return await understandStream(await readJson(req), res);
      if (url.pathname === '/api/live-turn') return await liveTurn(await readJson(req), req, res);
      if (url.pathname === '/api/live-open') {             // the call started: open its Live session now
        const b = await readJson(req), id = liveId(b);
        if (id && b.where === 'branch') liveWhere.set(id, 'branch');
        if (LIVE_ON && id && (!live.has(id) || live.get(id).closed) && live.size <= 40) liveConnect(id);
        res.writeHead(204); return res.end();
      }
      if (url.pathname === '/api/live-end') { const id = liveId(await readJson(req)); const s = live.get(id); if (s) liveDrop(s); live.delete(id); liveHistory.delete(id); liveWhere.delete(id); res.writeHead(204); return res.end(); }
      if (url.pathname === '/api/transcribe') return await transcribe(req, res, url.search);
      if (url.pathname === '/api/understand') return sendJson(res, 200, await understand(await readJson(req)));
      if (url.pathname === '/api/knowledge') return sendJson(res, 200, await knowledge(await readJson(req)));
      if (url.pathname === '/api/case') return sendJson(res, 200, saveCase(await readJson(req)));
      if (url.pathname === '/api/bey') return sendJson(res, 200, await lemonSession());
      if (url.pathname === '/api/avatar-end') { await lemonEnd(String((await readJson(req)).session || '')); res.writeHead(204); return res.end(); }
      if (url.pathname === '/api/video-stats') {          // avatar video meter from the page, for diagnosis
        { const b = await readJson(req); console.log(new Date().toISOString().slice(11, 19), b.sync ? '[timing]' : '[video]', JSON.stringify(b)); }
        res.writeHead(204); return res.end();
      }
      if (url.pathname === '/api/speak') {
        const b = await readJson(req);
        return await speak({ text: String(b.text || '').slice(0, 1500), persist: !!b.persist, background: !!b.background }, res);
      }
      return sendJson(res, 404, { error: 'Unknown endpoint' });
    } catch (e) {
      console.error('[' + url.pathname + ']', e.message);
      if (!res.headersSent) sendJson(res, e.status || 502, { error: e.message }); else res.end();
      return;
    }
  }

  // Lets the page know whether to connect the avatar early (AVATAR_PREWARM=off stops it).
  if (url.pathname === '/api/avatar-info') return sendJson(res, 200, { prewarm: AVATAR_VIDEO && process.env.AVATAR_PREWARM !== 'off', live: LIVE_ON });
  if (url.pathname === '/complaints') return casesPage(res);
  if (url.pathname === '/complaints.csv') return casesCsv(res);
  if (url.pathname === '/api/stt-status') return sendJson(res, 200, { up: await sttUp() });

  let rel = decodeURIComponent(url.pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.normalize(path.join(ROOT, rel));
  if (!file.startsWith(ROOT) || BLOCKED.test(path.relative(ROOT, file))) { res.writeHead(404); res.end('Not found'); return; }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); res.end('Not found'); return; }
    // no-store: the browser always loads the latest code during development.
    res.writeHead(200, { 'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(data);
  });
}).listen(PORT, () => console.log(`UBL demo running at http://localhost:${PORT}  (home answers: ${LIVE_ON ? 'Gemini Live ' + LIVE_MODEL : 'Live off'}, understand: ${NLU_MODEL}, voice: ${VOICE}${VOICE_EARLY ? ` sent once its first ${1.5 * (VOICE_EARLY_WINDOWS + 1)} s pass the check` : ' sent once the whole sentence passes the check'} via ${TTS_MODELS.length} TTS models, transcribe: Gemini 3.5 Transcribe via ${STT_URL}, knowledge base: Qdrant ${kbOn() ? 'on' : 'off'} + ${fs.existsSync(KB_LOCAL) ? 'kb/site.json' : 'kb/site.json missing, run node kb/build.js'})`));
