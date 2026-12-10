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

async function knowledge({ question, context }) {
  const q = String(question || '').slice(0, 500), ctx = String(context || '').slice(0, 300);
  const [bank, site] = await Promise.all([
    bankKnowledge(q, ctx).catch(e => { console.log('[kb] qdrant unavailable, site only:', e.message); return []; }),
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
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > 4e6) { req.destroy(); return; } chunks.push(c); }
  let r;
  try {
    const q = new URLSearchParams(search); q.set('script', 'roman'); q.set('gate', 'voice');
    r = await fetch(STT_URL + '/api/transcribe?' + q, { method: 'POST', body: Buffer.concat(chunks) });
  } catch {
    return sendJson(res, 503, { error: `Speech recognition is not running (${STT_URL}). Start it with start.command.` });
  }
  res.writeHead(r.status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(Buffer.from(await r.arrayBuffer()));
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
async function understand({ system, prompt, schema, lookup }) {
  const t0 = Date.now();
  let kbMs = '';
  if (lookup) {
    const { passages = [] } = await knowledge(lookup).catch(() => ({}));
    kbMs = ` (kb ${Date.now() - t0} ms, ${passages.length} passages)`;
    const block = passages.length
      ? 'UBL KNOWLEDGE (from the bank\'s documents, best match first):\n' + passages.map((p, i) => `[${i + 1}] ${p.topic} / ${p.product} / ${p.heading}\n${p.text}`).join('\n\n')
      : 'UBL KNOWLEDGE: (nothing found)';
    prompt = block + '\n\n' + prompt;
  }
  const out = await understandCall({ system, prompt, schema });
  console.log(`[timing] understand ${Date.now() - t0} ms${kbMs}`);
  return out;
}
async function understandCall({ system, prompt, schema }) {
  const r = await fetch(GEMINI + NLU_MODEL + ':generateContent', {
    method: 'POST',
    headers: { 'x-goog-api-key': API_KEY, 'content-type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json', responseSchema: schema, temperature: 0 }
    })
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error?.message || `Model error ${r.status}`);
  return JSON.parse(j.candidates?.[0]?.content?.parts?.[0]?.text || '{}');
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

async function speak({ text, persist, background }, res) {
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
    const r = await fetch(GEMINI + model + ':streamGenerateContent?alt=sse', {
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
      // Nothing is sent until the whole sentence has passed: a stretch rejected
      // late used to cut her off mid-sentence and replay it from the start.
      // (A whole sentence takes ~1.7 s to make, vs ~1.1 s to its first audio.)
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
    try {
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
  if (url.pathname === '/api/avatar-info') return sendJson(res, 200, { prewarm: AVATAR_VIDEO && process.env.AVATAR_PREWARM !== 'off' });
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
}).listen(PORT, () => console.log(`UBL demo running at http://localhost:${PORT}  (understand: ${NLU_MODEL}, voice: ${VOICE} via ${TTS_MODELS.length} TTS models, transcribe: Gemini 3.5 Transcribe via ${STT_URL}, knowledge base: Qdrant ${kbOn() ? 'on' : 'off'} + ${fs.existsSync(KB_LOCAL) ? 'kb/site.json' : 'kb/site.json missing, run node kb/build.js'})`));
