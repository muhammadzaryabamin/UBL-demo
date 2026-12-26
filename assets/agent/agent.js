/* ===========================================================
   Ayesha — voice assistant for the account opening form.

   Flow (our code runs the conversation; AI only hears, understands, speaks):

     mic ─► phrase at each pause ─► /api/transcribe (Gemini 3.5
                                     Transcribe, English + Roman Urdu) ─► customer's words
                                                           │
                   /api/understand (fast model) ─► { intent, values, reply }
                                                           │
            conversation controller (this file) ─► her cursor clicks / types
                                                   on the page (web-agent.js)
                                                           │
             what to say ─► /api/speak (fixed voice, cached) ─► avatar + speaker

   - She asks exactly the field on screen, one at a time, and speaks once
     per customer turn — no improvising, skipping ahead or repeating.
   - Web level only: she sees what a person sees and acts with her own
     cursor (clicks, key-by-key typing); she has no access to the form's code.
   - Typed fields are read back (spelled by code) and typed only after "yes".
   - Each section ends with a review before moving on.
   - The customer can interrupt her: while she talks, a voice clearly louder
     than her own echo turns her down at once and, if it continues, stops
     her; what they said is their next turn (see "Interrupting her").
   - Realistic talking face: a Beyond Presence avatar (lip-synced video via
     LiveKit). If it is unavailable she carries on by voice, with her photo.
   =========================================================== */

import { Web } from './web-agent.js';
import { commonSpelling, spelledName, soundsLike } from './names.js';

// On the home page there is no form yet: Ayesha talks with the customer as UBL's
// assistant, and when they want an account she opens the form on this same page
// (no reload, so the call, mic and avatar carry on) and fills it with them.
const HOME = !document.getElementById('screen');
// Inside the UBL chat widget (embed.html in its iframe): no launcher, the panel is the page,
// and a tap starts her (the browser wants a tap inside the frame for sound and the mic).
const EMBED = document.body.classList.contains('ay-embed');
// The widget's full-height side panel (panel.html): a text chat first, with her video as a
// banner on top. Typed questions get typed answers (no video, voice or mic); "Speak with
// Ayesha" turns the same conversation into a video + voice call, and "End voice" back.
const PANEL = document.body.classList.contains('ay-sidepanel');
// A branch notice-board screen (kiosk.html): the kiosk page around her shows the cards,
// charges and forms (window.ayKiosk); she works the same as in the widget.
const KIOSK = document.body.classList.contains('ay-kiosk');

/* ============================== UI ============================== */
const ICON = {
  wave: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="3" y="10" width="2.4" height="4" rx="1.2"/><rect x="7" y="7" width="2.4" height="10" rx="1.2"/><rect x="11" y="4" width="2.4" height="16" rx="1.2"/><rect x="15" y="7" width="2.4" height="10" rx="1.2"/><rect x="19" y="10" width="2.4" height="4" rx="1.2"/></svg>',
  mic: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>',
  micOff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9 9v2a3 3 0 0 0 5.1 2.1M15 9.3V6a3 3 0 0 0-5.7-1.3M5 11a7 7 0 0 0 11.5 5.4M19 11a7 7 0 0 1-.6 2.8M12 18v3M3 3l18 18"/></svg>',
  speaker: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16 9a4 4 0 0 1 0 6M19 6a8 8 0 0 1 0 12"/></svg>',
  speakerOff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 9v6h4l5 4V5L8 9z"/><path d="m17 9 5 6M22 9l-5 6"/></svg>',
  hang: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 9c-3.2 0-6.2.9-8.6 2.5-.6.4-.8 1.2-.5 1.9l1.2 2.3c.3.6 1.1.9 1.7.6l2.6-1.1c.5-.2.8-.8.7-1.3l-.3-1.8c2-.6 4.4-.6 6.4 0l-.3 1.8c-.1.5.2 1.1.7 1.3l2.6 1.1c.6.3 1.4 0 1.7-.6l1.2-2.3c.3-.7.1-1.5-.5-1.9C18.2 9.9 15.2 9 12 9z"/></svg>',
  send: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M3.4 20.4 21 12 3.4 3.6 3.4 10l12.6 2-12.6 2z"/></svg>',
  menu: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="4" y="4" width="7" height="7" rx="2"/><rect x="13" y="4" width="7" height="7" rx="2"/><rect x="4" y="13" width="7" height="7" rx="2"/><rect x="13" y="13" width="7" height="7" rx="2"/></svg>'
};

document.body.insertAdjacentHTML('beforeend', `
<div class="ay-launcher" id="ayLauncher">
  <div class="ay-greet">${HOME ? "Hi, I'm Ayesha, UBL's digital assistant. Tap to talk to me." : "Hi, I'm Ayesha, UBL's account opening guide. How can I help you today?"}</div>
  <div class="ay-card">
    <button class="ay-thumb" id="ayOpen" aria-label="Talk to Ayesha"><img src="assets/avatar/lemonslice.jpg" alt="Ayesha"></button>
    <form class="ay-card-body" id="ayQuick" autocomplete="off">
      <textarea id="ayQuickText" rows="2" placeholder="Talk to our agent Ayesha" aria-label="Message Ayesha"></textarea>
      <button type="button" class="ay-card-mic" id="ayQuickMic" aria-label="Talk to Ayesha by voice">${ICON.wave}</button>
    </form>
  </div>
</div>
<button type="button" class="ay-fmic" id="ayFloatMic" aria-pressed="true">${ICON.mic}<span>Mic on</span></button>
<aside class="ay-panel" id="ayPanel" aria-label="Ayesha assistant">
  <div class="ay-stage" id="ayStage">
    <img class="ay-photo" src="assets/avatar/lemonslice.jpg" alt="">
    <video class="ay-face" id="ayFaceVideo" autoplay playsinline muted></video>
    <audio id="ayFaceAudio" autoplay muted></audio>
    <audio id="ayVoice" autoplay></audio>
    <div class="ay-loading" id="ayLoading" hidden><span></span>Connecting to Ayesha…</div>
    <div class="ay-ctrls">
      <button class="ay-btn" id="aySpk" aria-label="Mute speaker">${ICON.speaker}</button>
      <button class="ay-btn ay-hang" id="ayEnd" aria-label="End conversation">${ICON.hang}</button>
    </div>
    <div class="ay-status" id="ayStatus"><i></i><span>Offline</span></div>
    <div class="ay-name"><b>Ayesha</b><small>UBL Digital Assistant</small></div>
    ${PANEL ? `<svg class="ay-sp-deco" viewBox="0 0 380 230" preserveAspectRatio="none" aria-hidden="true"><path d="M-20 170 C 90 120, 180 230, 400 140" stroke="#0072bc" stroke-opacity=".18" stroke-width="2" fill="none"/><path d="M-20 195 C 100 150, 190 250, 400 170" stroke="#0072bc" stroke-opacity=".12" stroke-width="2" fill="none"/><circle cx="340" cy="30" r="70" fill="#0072bc" fill-opacity=".07"/><circle cx="30" cy="40" r="46" fill="#0072bc" fill-opacity=".05"/></svg>
    <button type="button" class="ay-speak" id="aySpeak"><span class="ico">${ICON.mic}</span><span>Speak with UBL Digital Buddy</span></button>
    <button type="button" class="ay-endvoice" id="ayEndVoice">${ICON.hang}<span>End voice</span></button>` : ''}
    ${EMBED && !PANEL ? `<button type="button" class="ay-start" id="ayStart">${ICON.wave}<span>Tap to talk to Ayesha</span><small>Video and voice, in English or Urdu</small></button>` : ''}
  </div>
  <div class="ay-chat" id="ayChat"></div>
  <div class="ay-case" id="ayCase" hidden></div>
  <div class="ay-chips" id="ayChips" hidden></div>
  <form class="ay-input" id="ayForm" autocomplete="off">
    <div class="ay-menu" id="ayMenu" role="menu" aria-label="What I can help with" hidden></div>
    <button type="button" class="ay-menubtn" id="ayMenuBtn" aria-label="Show options" aria-haspopup="menu" aria-expanded="false" hidden>${ICON.menu}</button>
    <input id="ayText" placeholder="Type your message…" aria-label="Message">
    <button type="submit" class="ay-send" aria-label="Send">${ICON.send}</button>
    <button type="button" class="ay-micbtn" id="ayMic" aria-label="Microphone">${ICON.micOff}</button>
  </form>
</aside>`);

const $ = id => document.getElementById(id);
const ui = {
  launcher: $('ayLauncher'), stage: $('ayStage'), loading: $('ayLoading'),
  faceVideo: $('ayFaceVideo'), faceAudio: $('ayFaceAudio'), voiceOut: $('ayVoice'),
  status: $('ayStatus'), chat: $('ayChat'), text: $('ayText'), mic: $('ayMic'), spk: $('aySpk'), fmic: $('ayFloatMic'), chips: $('ayChips')
};

function setStatus(kind, label) {
  if (ui.status.dataset.kind === kind && ui.status.dataset.label === label) return;   // no needless redraws beside the video
  ui.status.dataset.kind = kind;
  ui.status.dataset.label = label;
  ui.status.querySelector('span').textContent = label;
}

/* ============================ Chat ============================ */
function bubble(cls, text = '') {
  const b = document.createElement('div');
  b.className = 'ay-msg ' + cls;
  b.textContent = text;
  ui.chat.appendChild(b);
  ui.chat.scrollTop = ui.chat.scrollHeight;
  return b;
}
const note = (text, cls = '') => bubble('ay-note ' + cls, text);

// Transcripts can contain non-speech markers like "<noise>" or "{pause}".
function clean(text) {
  return romanize(String(text || '')).replace(/<[^>]*>|\{[^}]*\}|\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();
}

// The transcriber sometimes writes spoken Urdu in Hindi (Devanagari) script;
// convert it to Roman Urdu so it reads like the rest of the chat.
const DV = { 'अ': 'a', 'आ': 'aa', 'इ': 'i', 'ई': 'ee', 'उ': 'u', 'ऊ': 'oo', 'ए': 'e', 'ऐ': 'ai', 'ओ': 'o', 'औ': 'au', 'ऑ': 'o' };
const DM = { 'ा': 'a', 'ि': 'i', 'ी': 'i', 'ु': 'u', 'ू': 'oo', 'ृ': 'ri', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॉ': 'o' };
const DC = {
  'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh', 'ट': 't', 'ठ': 'th', 'ड': 'd', 'ढ': 'dh',
  'ण': 'n', 'त': 't', 'थ': 'th', 'द': 'd', 'ध': 'dh', 'न': 'n', 'प': 'p', 'फ': 'ph', 'ब': 'b', 'भ': 'bh', 'म': 'm', 'य': 'y',
  'र': 'r', 'ल': 'l', 'व': 'w', 'श': 'sh', 'ष': 'sh', 'स': 's', 'ह': 'h'
};
const NUKTA = { 'क': 'q', 'ख': 'kh', 'ग': 'gh', 'ज': 'z', 'फ': 'f', 'ड': 'r', 'ढ': 'rh' };
function romanize(text) {
  if (!/[ऀ-ॿ]/.test(text)) return text;
  return text.replace(/[ऀ-ॿ]+/g, word => {
    const ch = [...word]; let out = '';
    for (let i = 0; i < ch.length; i++) {
      const c = ch[i];
      if (DC[c]) {
        const first = i === 0;
        let r = DC[c];
        if (ch[i + 1] === '़') { r = NUKTA[c] || r; i++; }               // nukta: ज़ → z
        const nx = ch[i + 1];
        if (nx === '्') { out += r; i++; }                              // virama: no vowel
        else if (DM[nx]) { out += r + DM[nx]; i++; }
        else if (i + 1 >= ch.length || (!first && DC[nx] && DM[ch[i + 2]])) out += r;   // silent inherent vowel
        else out += r + 'a';
      } else if (DV[c]) out += DV[c];
      else if (c === 'ं' || c === 'ँ') out += 'n';                 // anusvara / chandrabindu
      else if (c === '।') out += '.';                                   // danda
    }
    return out;
  });
}

// The customer's words from the transcriber: a live "interim" guess that
// keeps being refined, then "final" text. One bubble per utterance.
const said = {
  el: null, final: '', interim: '',
  show() {
    if (!this.el) this.el = bubble('ay-user');
    this.el.textContent = clean(this.final + ' ' + this.interim);
    this.el.classList.toggle('ay-interim', !!this.interim);
    ui.chat.scrollTop = ui.chat.scrollHeight;
  },
  onInterim(t) { this.interim = t; this.show(); },
  onFinal(t) { this.final += ' ' + t; this.interim = ''; this.show(); },
  text() { return clean(this.final); },
  reset() {
    if (this.el) { this.el.classList.remove('ay-interim'); if (!this.el.textContent) this.el.remove(); }
    this.el = null; this.final = this.interim = '';
  }
};

function reviewCard(section, rows) {
  const card = bubble('ay-review');
  card.innerHTML = `<b>Please check — ${section}</b><dl></dl>`;
  rows.forEach(r => {
    const [label, ...rest] = r.split(': ');
    const dt = document.createElement('dt'); dt.textContent = label;
    const dd = document.createElement('dd'); dd.textContent = rest.join(': ');
    card.querySelector('dl').append(dt, dd);
  });
  ui.chat.scrollTop = ui.chat.scrollHeight;
}

/* ================ Forms beside the widget (embed) ================ */
// Inside the UBL chat widget, a form (account opening, complaint, callback,
// card application) opens on the website BESIDE the widget: the widget shows
// side-form.html in a frame named "ayesha-side", and Ayesha works it from here
// with her own cursor (same site: this frame can reach that one). Where there
// is no room (phones) or the widget is an older build, the form stays inside
// this frame as before.
const side = { win: null, kind: '' };
const fromWidget = new Set();
addEventListener('message', e => {
  if (e.source !== parent || !e.data?.ayesha) return;
  fromWidget.forEach(fn => fn(e.data));
  if (e.data.ayesha === 'side-closed' && side.win) sideClosedByCustomer();
});
const widgetSays = (what, ms) => new Promise(resolve => {
  const t = setTimeout(() => { fromWidget.delete(fn); resolve(null); }, ms);
  const fn = d => { if (what.includes(d.ayesha)) { clearTimeout(t); fromWidget.delete(fn); resolve(d); } };
  fromWidget.add(fn);
});
async function openSide(kind, extra = '') {
  if (!EMBED || (parent === window && !KIOSK)) return false;
  if (side.win && side.kind === kind) return true;
  const url = new URL(`side-form.html?kind=${kind}${extra}`, location.href).href;
  let frame;
  if (KIOSK) {                                       // the kiosk page shows the form in its own frame
    if (!window.ayKiosk?.openSide(url)) return false;
    frame = () => window.ayKiosk.sideWindow();
  } else {
    const answer = widgetSays(['side-opened', 'side-unavailable'], 1500);
    parent.postMessage({ ayesha: 'side-open', kind, url }, '*');
    if ((await answer)?.ayesha !== 'side-opened') return false;
    frame = () => parent.frames['ayesha-side'];
  }
  for (let i = 0; i < 80; i++) {                     // until the page beside the widget has drawn its form
    try {
      const w = frame();
      if (w?.__ayReady && w.document.body.dataset.kind === kind) {
        side.win = w; side.kind = kind;
        Web.attach(w);
        ['click', 'input'].forEach(type => w.document.addEventListener(type, onManualActivity, true));
        return true;
      }
    } catch { /* not loaded yet */ }
    await new Promise(r => setTimeout(r, 100));
  }
  if (KIOSK) window.ayKiosk?.closeSide(); else parent.postMessage({ ayesha: 'side-close' }, '*');
  return false;
}
function closeSide() {
  if (!side.win) return;
  side.win = null; side.kind = '';
  Web.attach(window);
  if (KIOSK) window.ayKiosk?.closeSide(); else parent.postMessage({ ayesha: 'side-close' }, '*');
}
// The customer closed the form beside the widget (its X).
function sideClosedByCustomer() {
  side.win = null; side.kind = '';
  Web.attach(window);
  if (!conv.active) return;
  conv.turnId++; stopAudio(); sttReset(); conv.hushed = false;
  formOpen = false; formSide = false;
  Object.assign(caseFlow, { on: false, stage: '', asked: null }); caseCard();
  conv.mode = ''; conv.askedKey = null; conv.queue = []; conv.pending = null;
  conv.busy = true;
  talk(T().sideClosed).finally(async () => { await doneSpeaking(); becomeFree(); });
}

/* ======================== Audio engine ======================== */
// The page's own audio engine: microphone capture, and playing her voice
// directly if the realistic face is unavailable. Created on the first click
// (browsers only allow audio after the user interacts).
let audioCtx = null, outGain = null, voiceBus = null, outMeter = null, avatarBus = null;
// Lip sync: with the video on, the voice heard is the AVATAR's own audio, made
// together with its lips (so they can't drift apart). The page's copy still
// plays, silently, so the page knows when she is talking. ?voice=page = old way.
const AVATAR_VOICE = new URLSearchParams(location.search).get('voice') !== 'page';
// The avatar's sound plays straight from its own <audio> element, which the browser
// keeps in step with the <video>: lips and voice leave the same receiver together.
// (It used to go through the page's audio engine and the echo-cancelling loop below,
// which re-encodes and buffers it, so her voice came a little after her lips.)
// Chrome's echo canceller already covers WebRTC sound played from an element.
// The page still gets a silent copy of it, to know how loud she is in the speakers.
// ?voice=loop: the old route, for comparison.
const AVATAR_DIRECT = new URLSearchParams(location.search).get('voice') !== 'loop';
const avatarVoice = () => AVATAR_VOICE && bey.active && bey.meter && !sync.localNow;
let avatarVolume = 0, volumeTimer = 0;
function setAvatarVolume(v, fadeMs = 90) {         // a short fade, like the gain ramps (no click)
  clearInterval(volumeTimer);
  const el = ui.faceAudio, from = avatarVolume, t0 = performance.now();
  avatarVolume = v;
  if (v > 0 && el.muted) { el.volume = 0; el.muted = false; }
  volumeTimer = setInterval(() => {
    const k = Math.min(1, (performance.now() - t0) / fadeMs);
    el.volume = Math.max(0, Math.min(1, from + (v - from) * k));
    if (k === 1) clearInterval(volumeTimer);
  }, 15);
}
// When the customer interrupts, the avatar is told to clear its buffer, but
// what it has already made keeps arriving for up to a second or so. Her
// voice is the avatar's sound, so it is muted at once (avatarHushed) and
// stays muted until her next sentence starts (release()).
let avatarHushed = false;
function setVoiceLevels(ducked = false) {
  if (!audioCtx) return;
  const t = audioCtx.currentTime, level = ducked ? 0.06 : barge.state === 'maybe' ? MAYBE_LEVEL : 1, fromAvatar = avatarVoice() && !avatarHushed;
  voiceBus?.gain.setTargetAtTime(avatarVoice() ? 0 : level, t, 0.03);
  avatarBus?.gain.setTargetAtTime(fromAvatar ? level : 0, t, avatarHushed ? 0.01 : 0.03);
  if (AVATAR_DIRECT) setAvatarVolume(fromAvatar && !muted ? level : 0, avatarHushed ? 25 : 90);
}
function audio() {
  if (!audioCtx) {
    audioCtx = new AudioContext();
    outGain = audioCtx.createGain();               // speaker on/off
    outGain.connect(audioCtx.destination);
    voiceBus = audioCtx.createGain();              // her voice: turned down the moment the customer starts to speak
    voiceBus.connect(outGain);
    outMeter = audioCtx.createAnalyser();          // how loud she is in the speakers, to tell her echo from the customer
    outMeter.fftSize = 1024;
    outGain.connect(outMeter);
    echoCancelledOutput().catch(e => console.warn('[ayesha] echo cancellation loop unavailable, playing directly:', e.message || e));
  }
  return audioCtx;
}

// Chrome's echo canceller (the mic's echoCancellation) only removes sound that
// plays through WebRTC. Her voice is made with Web Audio, which it ignores, so on
// laptop speakers her own voice reached the mic and was taken for the customer.
// So her voice is sent round a local WebRTC loop (one connection to another,
// inside this page, no network) and played from an <audio> element: Chrome's
// canceller then takes it out of the microphone. If the loop can't be set up,
// she plays directly as before.
//
// Her voice moves onto the loop only once audio is proven to flow through it
// (the connection is up); until then, and if the loop ever drops, she plays
// directly, so she is always heard. (Before the mic is allowed, Chrome hides
// this computer's address behind a ".local" name that may not resolve, and the
// loop never connects: it is tried again as soon as the mic is allowed.)
let echoLoop = null, loopTrying = null;
function echoCancelledOutput() {
  if (echoLoop) return Promise.resolve();
  return loopTrying ||= setUpLoop().finally(() => { loopTrying = null; });
}
async function setUpLoop() {
  const ctx = audioCtx, msd = ctx.createMediaStreamDestination();
  const a = new RTCPeerConnection(), b = new RTCPeerConnection();
  try {
    a.onicecandidate = e => { if (e.candidate) b.addIceCandidate(e.candidate).catch(() => { }); };
    b.onicecandidate = e => { if (e.candidate) a.addIceCandidate(e.candidate).catch(() => { }); };
    const arrived = new Promise(r => { b.ontrack = e => r(e.streams[0] || new MediaStream([e.track])); });
    msd.stream.getTracks().forEach(t => a.addTrack(t, msd.stream));
    const offer = await a.createOffer();
    await a.setLocalDescription(offer);
    await b.setRemoteDescription(offer);
    const answer = await b.createAnswer();
    const opus = answer.sdp.match(/a=rtpmap:(\d+) opus\/48000/i)?.[1];   // full-quality voice over the loop
    if (opus) answer.sdp = answer.sdp.replace(new RegExp(`(a=fmtp:${opus} [^\\r\\n]*)`), '$1;maxaveragebitrate=128000');
    await b.setLocalDescription(answer);
    await a.setRemoteDescription(answer);
    const stream = await Promise.race([arrived, new Promise((_, no) => setTimeout(() => no(new Error('no audio track from the loop')), 4000))]);
    if (!await loopConnected(a, 3000)) throw new Error('the loop did not connect (' + a.iceConnectionState + ')');
    ui.voiceOut.srcObject = stream;
    await ui.voiceOut.play();
    outGain.disconnect(ctx.destination);               // from now on she plays only through the loop
    outGain.connect(msd);
    echoLoop = { a, b, msd };
    a.oniceconnectionstatechange = () => { if (['failed', 'disconnected', 'closed'].includes(a.iceConnectionState)) playDirectly('the loop dropped'); };
    console.info('[ayesha] her voice plays through the echo-cancelled path');
  } catch (e) {
    a.close(); b.close();
    throw e;
  }
}
function loopConnected(pc, ms) {
  return new Promise(resolve => {
    const ok = () => ['connected', 'completed'].includes(pc.iceConnectionState);
    if (ok()) return resolve(true);
    const t = setTimeout(() => { pc.removeEventListener('iceconnectionstatechange', check); resolve(false); }, ms);
    function check() {
      if (ok() || pc.iceConnectionState === 'failed') { clearTimeout(t); pc.removeEventListener('iceconnectionstatechange', check); resolve(ok()); }
    }
    pc.addEventListener('iceconnectionstatechange', check);
  });
}
// Back to playing straight to the speakers (always audible).
function playDirectly(why) {
  if (!echoLoop) return;
  const { a, b, msd } = echoLoop;
  echoLoop = null;
  try { outGain.disconnect(msd); } catch { }
  outGain.connect(audioCtx.destination);
  ui.voiceOut.srcObject = null;
  a.close(); b.close();
  console.warn('[ayesha] playing her voice directly:', why);
}
// Pictures saved by earlier versions are no longer used.
try { ['ayesha-thumb', 'ayesha-thumb-face', 'ayesha-thumb-v2', 'ayesha-thumb-v2-face'].forEach(k => localStorage.removeItem(k)); } catch { }
// Pictures saved by earlier versions are no longer used.
try { ['ayesha-thumb', 'ayesha-thumb-face', 'ayesha-thumb-v2', 'ayesha-thumb-v2-face'].forEach(k => localStorage.removeItem(k)); } catch { }

/* ============== Beyond Presence (realistic face) ============== */
// The server creates a private LiveKit room with a Beyond Presence avatar in
// it. The page joins the room as "ayesha" and streams each sentence of her
// voice to the avatar (LiveKit's standard avatar protocol: a byte stream on
// topic "lk.audio_stream", 24 kHz PCM16 — no resampling needed). The avatar
// publishes lip-synced video + audio back, which plays in the panel.
const bey = {
  room: null, active: false, talking: false, starting: null, avatar: null, avatarId: null,
  writer: null,          // byte stream for the sentence being spoken
  chain: Promise.resolve(),
  sentUntil: 0           // estimated end of the audio sent so far (performance.now ms)
};

function startBey() {
  bey.starting ||= (async () => {
    let room;
    // How long each connection step takes (seconds), written to the server log.
    const t0 = performance.now(), times = {}, mark = k => { times[k] = +((performance.now() - t0) / 1000).toFixed(1); };
    try {
      const r = await fetch('/api/bey', { method: 'POST' });
      if (r.status === 409) { bey.disabled = true; return false; }   // switched off on purpose (voice only)
      if (r.status === 402) { bey.noMinutes = true; return false; }  // the avatar account's minutes are used up
      if (!r.ok) return false;                         // not configured
      const { url, token, avatarIdentity, avatarId, provider, session } = await r.json();
      endAvatarSession(); bey.session = session || null; bey.provider = provider;
      // Same layout as before (the video fills the panel). LemonSlice's lip timing can be
      // tuned while testing: form.html?lips=450 holds her voice 450 ms (default 500) after the avatar starts.
      const lips = Number(new URLSearchParams(location.search).get('lips') ?? NaN);
      if (provider === 'lemonslice') SYNC.BUFFER = lips >= 0 && lips <= 1500 ? lips / 1000 : 0.5;   // 0.5 chosen by ear
      mark('session');
      const { Room, RoomEvent } = await import('livekit-client');
      // Full quality: the avatar publishes several layers (simulcast). With
      // adaptiveStream LiveKit picked the layer matching the panel's size on
      // screen — 640x360 at 20 fps, blurry — and it forbids asking for another.
      // So adaptiveStream is off and the top (1080p) layer is requested; if the
      // connection can't carry it (packet loss, freezes), watchVideo() steps
      // down one layer by itself.
      room = new Room({ adaptiveStream: false, dynacast: false });
      const videoReady = new Promise(resolve => {
        room.on(RoomEvent.TrackSubscribed, (track, pub, p) => {
          if (p.identity !== avatarIdentity) return;
          // A small playback buffer for her video and voice (both, to keep lip-sync):
          // WebRTC keeps only ~10 ms by default, so uneven frames played in clumps.
          // It starts at PLAYOUT.low (every 0.1 s added here is 0.1 s more before she
          // answers); watchVideo() raises it to PLAYOUT.high if frames arrive unevenly
          // or the picture freezes, so lost packets have time to be resent.
          bey.tracks = [...(bey.tracks || []).filter(t => t.mediaStreamTrack?.readyState === 'live'), track];
          try { track.setPlayoutDelay(PLAYOUT.low); } catch { }
          if (track.kind === 'video') {
            try { pub.setVideoQuality(QUALITY.HIGH); } catch { }
            track.attach(ui.faceVideo); watchVideo(track, room, pub); resolve();
            ui.faceVideo.addEventListener('loadedmetadata', () => {
              if (ui.faceVideo.videoWidth) ui.stage.style.setProperty('--ay-ar', ui.faceVideo.videoWidth / ui.faceVideo.videoHeight);
            });
          }
          else {
            track.attach(ui.faceAudio);
            ui.faceAudio.muted = true;                     // silent until she speaks through it (setVoiceLevels)
            avatarVolume = 0;
            watchAvatarSound(track);
          }
        });
      });
      room.on(RoomEvent.ParticipantDisconnected, p => { if (p.identity === avatarIdentity) beyEnded(room); });
      room.on(RoomEvent.Disconnected, () => beyEnded(room));
      // The avatar reports when it actually starts/finishes speaking.
      // Replies match LiveKit's reference avatar protocol ('ok'): after an interruption
      // the avatar waits for this acknowledgement before it plays the next audio.
      room.registerRpcMethod('lk.playback_started', async () => {
        bey.talking = true; bey.startedAt = performance.now();
        // Its voice went out on a guess and the avatar started later than that:
        // still learn this delay. (Only on-time delays used to be learnt, so the
        // guess stayed too early and the lips trailed the voice.)
        if (sync.guessedSince) { learnDelay(bey.startedAt - sync.guessedSince); sync.guessedSince = 0; }
        return 'ok';
      });
      // LemonSlice says "bot_ready" once it can take audio; its video can arrive earlier.
      const botReady = new Promise(resolve => {
        if (provider !== 'lemonslice') return resolve();
        room.on(RoomEvent.DataReceived, (data, p, kind, topic) => {
          if (topic === 'lemonslice' && new TextDecoder().decode(data).includes('bot_ready')) { mark('botReady'); resolve(); }
        });
      });
      sync.delays.length = 0;                            // timings from an earlier session don't carry over
      room.registerRpcMethod('lk.playback_finished', async () => { bey.talking = false; return 'ok'; });
      await room.connect(url, token);
      mark('room');
      await Promise.race([videoReady, new Promise((_, no) => setTimeout(() => no(new Error('avatar did not join')), 25000))]);
      mark('video');
      await sharpVideo();                              // keep her photo up until the picture is at full quality
      mark('sharp');
      await Promise.race([botReady, new Promise(r => setTimeout(r, 8000))]);
      mark('ready');
      fetch('/api/video-stats', { method: 'POST', body: JSON.stringify({ connect: times }) }).catch(() => { });
      if (!conv.active && !bey.prewarm) { await room.disconnect(); endAvatarSession(); return false; }   // closed while it was connecting: no session left running
      Object.assign(bey, { room, avatar: avatarIdentity, avatarId, ready: true, talking: false, writer: null, chain: Promise.resolve(), sentUntil: 0 });
      if (!AVATAR_DIRECT) ui.faceAudio.muted = true;   // old route: her voice plays from the page
      if (!speaking()) faceOn();                      // otherwise at the start of her next sentence (see say())
      return true;
    } catch (e) {
      console.warn('[ayesha] Beyond Presence unavailable:', e.message || e);
      try { await room?.disconnect(); } catch { }
      endAvatarSession();
      return false;
    } finally {
      bey.starting = null;
    }
  })();
  return bey.starting;
}

// The avatar's video starts on its smallest layer (blurry) and steps up to the top one
// (960 px for LemonSlice, 1080 for Beyond Presence) a second or two later. She is only
// shown once the top layer is playing and has settled; on a connection that can't carry
// it, after 6 s she is shown as she is.
async function sharpVideo() {
  const v = ui.faceVideo, t0 = performance.now();
  let best = 0, since = t0;
  while (performance.now() - t0 < 6000) {
    if (v.videoWidth > best) { best = v.videoWidth; since = performance.now(); }
    if (best >= 900 && performance.now() - since > 600) return;
    await new Promise(r => setTimeout(r, 100));
  }
  console.warn('[ayesha] avatar video did not reach full quality in time: ' + v.videoWidth + 'x' + v.videoHeight);
}

// Video meter: every 5 s, how smoothly the avatar video is arriving and
// playing. Kept in window.ayeshaVideoStats (and the console) for diagnosis:
// low fps / packet loss = network; dropped frames with good fps = this PC.
// LiveKit's video layers (its VideoQuality enum).
const QUALITY = { LOW: 0, MEDIUM: 1, HIGH: 2 };
// Playback buffer (s) for her video and voice together: low while frames arrive
// evenly, high once they don't. Her voice comes in the avatar's stream, so a
// short network drop cut her voice with 0.1 s; 0.5 s rides over it (lips and
// voice stay in step, both 0.4 s later).
// UAT logs 12-17..12-21: one uneven reading raised the buffer to 'high' for the
// rest of the call (2/3 of all readings were at high), though 88% of readings
// were smooth. Now: lower steps, raised only on a freeze or two uneven readings
// in a row, and back down after 30 s of smooth video. Every 0.1 s here is 0.1 s
// before she answers.
const PLAYOUT = { low: 0.3, high: 0.6, smoothToLower: 6 };   // 6 readings of 5 s
function watchVideo(track, room, pub) {
  let prev = null, buffer = PLAYOUT.low, prevA = null, uneven = 0, smooth = 0;
  const timer = setInterval(async () => {
    if (bey.room !== room) return clearInterval(timer);
    try {
      const report = await track.getRTCStatsReport();
      const voice = await voicePath();
      // Lips vs voice over the LAST 5 s (the figures above are averages since the
      // start, which hide a drift that comes and goes). Her voice and video come as
      // two tracks; the browser only holds them together if the avatar sends them
      // as one stream. avOffsetMs > 0: the picture is behind the voice.
      const aTrack = (bey.tracks || []).find(t => t.kind === 'audio' && t.mediaStreamTrack?.readyState === 'live');
      let a = null;
      (await aTrack?.getRTCStatsReport?.())?.forEach(x => { if (x.type === 'inbound-rtp' && x.kind === 'audio') a = x; });
      report?.forEach(s => {
        if (s.type !== 'inbound-rtp' || s.kind !== 'video') return;
        const dt = prev ? (s.timestamp - prev.timestamp) / 1000 : 0;
        const stats = {
          resolution: `${s.frameWidth}x${s.frameHeight}`,
          receivedFps: Math.round(s.framesPerSecond || 0),
          droppedFrames: s.framesDropped || 0,
          packetsLost: s.packetsLost || 0,
          jitterMs: Math.round((s.jitter || 0) * 1000),
          kbps: dt ? Math.round((s.bytesReceived - prev.bytesReceived) * 8 / dt / 1000) : null,
          freezes: s.freezeCount || 0,
          decodedFps: dt ? Math.round((s.framesDecoded - prev.framesDecoded) / dt) : null,
          // smoothness: how evenly frames arrive (spread of the gap between frames), and the buffering delay
          frameGapJitterMs: dt && s.framesDecoded > prev.framesDecoded ? Math.round(1000 * Math.sqrt(Math.max(0,
            (s.totalSquaredInterFrameDelay - prev.totalSquaredInterFrameDelay) / (s.framesDecoded - prev.framesDecoded)
            - ((s.totalInterFrameDelay - prev.totalInterFrameDelay) / (s.framesDecoded - prev.framesDecoded)) ** 2))) : null,
          bufferMs: s.jitterBufferEmittedCount ? Math.round(1000 * s.jitterBufferDelay / s.jitterBufferEmittedCount) : null
        };
        // Always ask for the top layer. A short dip on the connection makes LiveKit's
        // server send a smaller layer for a moment, and it moves back up by itself once
        // the connection recovers. (She used to be switched to the 360 px layer for the
        // rest of the call after one such dip.) If the picture is below full size, the
        // top layer is asked for again, in case the request was lost.
        if (s.frameWidth && s.frameWidth < 900) {
          try { pub?.setVideoQuality(QUALITY.HIGH); } catch { }
          console.info('[ayesha] avatar video below full size (' + s.frameWidth + ' px), asking for the top layer again');
        }
        // Frames arriving unevenly or a new freeze: a bigger buffer first (keeps full
        // quality, costs 0.2 s of delay).
        const froze = prev && (s.freezeCount || 0) > (prev.freezeCount || 0);
        uneven = prev && stats.frameGapJitterMs > 25 ? uneven + 1 : 0;
        smooth = prev && !froze && stats.frameGapJitterMs != null && stats.frameGapJitterMs < 15 ? smooth + 1 : 0;
        if (prev && buffer === PLAYOUT.low && (froze || uneven >= 2)) {
          buffer = PLAYOUT.high; smooth = 0;
          (bey.tracks || []).forEach(t => { try { t.setPlayoutDelay(PLAYOUT.high); } catch { } });
          console.warn('[ayesha] avatar video: uneven frames, playback buffer raised to ' + PLAYOUT.high + ' s');
        } else if (buffer === PLAYOUT.high && smooth >= PLAYOUT.smoothToLower) {
          buffer = PLAYOUT.low; smooth = 0;
          (bey.tracks || []).forEach(t => { try { t.setPlayoutDelay(PLAYOUT.low); } catch { } });
          console.info('[ayesha] avatar video smooth again: playback buffer back to ' + PLAYOUT.low + ' s');
        }
        stats.playoutS = buffer;
        stats.voice = voice;
        const bufNow = (x, p) => x && p && x.jitterBufferEmittedCount > p.jitterBufferEmittedCount
          ? 1000 * (x.jitterBufferDelay - p.jitterBufferDelay) / (x.jitterBufferEmittedCount - p.jitterBufferEmittedCount) : null;
        const vNow = bufNow(s, prev), aNow = bufNow(a, prevA);
        stats.now = {
          videoBufMs: vNow == null ? null : Math.round(vNow), voiceBufMs: aNow == null ? null : Math.round(aNow),
          avOffsetMs: vNow != null && aNow != null ? Math.round(vNow - aNow) : null,
          // the same, from the browser's own estimate of what is on screen / in the speakers now (sender's clock)
          playoutGapMs: s.estimatedPlayoutTimestamp && a?.estimatedPlayoutTimestamp ? Math.round(a.estimatedPlayoutTimestamp - s.estimatedPlayoutTimestamp) : null,
          freezeMs: prev ? Math.round(1000 * ((s.totalFreezesDuration || 0) - (prev.totalFreezesDuration || 0))) : null,
          lost: prev ? (s.packetsLost || 0) - (prev.packetsLost || 0) : null,
          nacks: prev ? (s.nackCount || 0) - (prev.nackCount || 0) : null,
          rttMs: null
        };
        report.forEach(x => { if (x.type === 'candidate-pair' && x.nominated && x.currentRoundTripTime) stats.now.rttMs = Math.round(x.currentRoundTripTime * 1000); });
        prevA = a;
        prev = s;
        window.ayeshaVideoStats = stats;
        console.info('[ayesha] avatar video', JSON.stringify(stats));
        fetch('/api/video-stats', { method: 'POST', body: JSON.stringify({ ...stats, tabVisible: !document.hidden,
          lipSync: sync.last,
          echo: { delayMs: barge.lag * 40, strength: +barge.coupling.toFixed(2), learnt: barge.learnt } }) }).catch(() => { });
      });
    } catch { }
  }, 5000);
}

// Lip sync, measured: how long the avatar's sound waits in its buffer next to the
// video's (the browser keeps these two equal), and the extra time her voice spends
// in the echo-cancelling loop when it goes that way (?voice=loop). behindLipsMs is
// how far her voice trails her lips; under ~45 ms nobody can see it.
async function voicePath() {
  const buf = async (getStats, kind) => {
    let ms = null;
    (await getStats())?.forEach(x => { if (x.type === 'inbound-rtp' && x.kind === kind && x.jitterBufferEmittedCount) ms = Math.round(1000 * x.jitterBufferDelay / x.jitterBufferEmittedCount); });
    return ms;
  };
  try {
    const sound = (bey.tracks || []).find(t => t.kind === 'audio' && t.mediaStreamTrack?.readyState === 'live');
    const out = { path: AVATAR_DIRECT ? 'direct' : 'loop', avatarSoundBufMs: sound ? await buf(() => sound.getRTCStatsReport(), 'audio') : null };
    if (!AVATAR_DIRECT) {
      out.loopBufMs = echoLoop ? await buf(() => echoLoop.b.getStats(), 'audio') : null;
      out.behindLipsMs = out.loopBufMs == null ? null : out.loopBufMs + 20 + Math.round(1000 * (audioCtx?.baseLatency || 0));   // + one 20 ms voice frame + the engine's own step
    } else out.behindLipsMs = 0;
    return out;
  } catch { return null; }
}

// Some avatar services keep billing until told to stop.
function endAvatarSession() {
  const session = bey.session;
  bey.session = null;
  if (session) fetch('/api/avatar-end', { method: 'POST', keepalive: true, body: JSON.stringify({ session }) }).catch(() => { });
}
window.addEventListener('pagehide', endAvatarSession);

function beyEnded(room) {
  if (room && bey.room !== room) return;
  if (room) endAvatarSession();
  const wasActive = bey.active;
  Object.assign(bey, { room: null, ready: false, active: false, talking: false, writer: null, startedAt: 0, meter: false });
  ui.stage.classList.remove('face');
  setVoiceLevels();                                  // the page's own copy is heard again
  // Session ended mid-conversation: she carries on by voice (with her photo); try the video again shortly.
  if (wasActive && conv.active) setTimeout(() => { if (conv.active && !bey.active) startFace(); }, 5000);
}

function stopBey() {
  const room = bey.room;
  beyEnded(room);
  try { room?.disconnect(); } catch { }
}

// One byte stream per sentence; writes are chained so they stay in order.
function beyPush(pcm24) {
  const room = bey.room, bytes = new Uint8Array(pcm24.buffer.slice(pcm24.byteOffset, pcm24.byteOffset + pcm24.byteLength));
  if (!bey.writer) {
    bey.writer = room.localParticipant.streamBytes({
      name: 'AUDIO_' + Date.now(), topic: 'lk.audio_stream',
      destinationIdentities: [bey.avatar], attributes: { sample_rate: '24000', num_channels: '1' }
    });
  }
  const w = bey.writer;
  bey.chain = bey.chain.then(async () => (await w).write(bytes)).catch(() => { });
  bey.sentUntil = Math.max(bey.sentUntil, performance.now()) + pcm24.length / 24;
}
function beyFlush() {                                 // end of the sentence
  const w = bey.writer;
  bey.writer = null;
  if (w) bey.chain = bey.chain.then(async () => (await w).close()).catch(() => { });
}
function beyClear() {
  const w = bey.writer;
  bey.writer = null;
  bey.sentUntil = 0;
  bey.talking = false;
  if (w) w.then(x => x.close()).catch(() => { });
  if (!bey.room) return;
  bey.room.localParticipant.performRpc({ destinationIdentity: bey.avatar, method: 'lk.clear_buffer', payload: '' }).catch(() => { });
}


// When the avatar's own (muted) sound starts and stops. It is made together with
// its video, so this shows when its lips really move, whatever it reports.
let avatarMeter = 0;
function watchAvatarSound(track) {
  clearInterval(avatarMeter);
  Object.assign(bey, { meter: false, soundOn: 0 });
  try {
    const ctx = audio(), node = ctx.createAnalyser(), buf = new Float32Array(512);
    const src = ctx.createMediaStreamSource(new MediaStream([track.mediaStreamTrack]));
    src.connect(node);
    try { avatarBus?.disconnect(); } catch { }
    avatarBus = ctx.createGain();                    // her voice from the avatar, in step with its lips
    avatarBus.gain.value = 0;
    src.connect(avatarBus);
    // Direct: the copy only feeds the meter (how loud she is); the element plays her.
    // Loop: the copy is what is heard, through the echo-cancelled loop.
    avatarBus.connect(AVATAR_DIRECT ? outMeter : outGain);
    let on = false, quiet = 0;
    avatarMeter = setInterval(() => {
      node.getFloatTimeDomainData(buf);
      let e = 0; for (const x of buf) e += x * x;
      const loud = Math.sqrt(e / buf.length) > 0.01;
      quiet = loud ? 0 : quiet + 1;
      if (loud && !on) { on = true; bey.soundOn = performance.now(); }
      else if (on && quiet >= 15) on = false;
    }, 20);
    bey.meter = true;
    setVoiceLevels();
  } catch (e) { console.warn('[ayesha] avatar meter failed', e); }
}

// The video takes over her lips only between sentences (never halfway through one).
function faceOn() {
  if (!bey.ready || bey.active) return;
  bey.active = true;
  ui.stage.classList.add('face');
  setVoiceLevels();
}

// Ask the LemonSlice avatar to wave. Its "ls.action" messages are documented for
// its CWM-1 model; other models may ignore them.
function wave() {
  bey.waveDue = false;
  if (bey.provider !== 'lemonslice' || !bey.room) return;
  bey.room.localParticipant.publishData(new TextEncoder().encode(JSON.stringify({ action: 'wave' })),
    { reliable: true, topic: 'ls.action', destinationIdentities: [bey.avatar] })
    .then(() => console.info('[ayesha] wave sent'), e => console.warn('[ayesha] wave failed', e));
}

// Realistic face: Beyond Presence. Without it she continues by voice, with her photo.
async function startFace() {
  return bey.ready ? true : startBey();              // already connected early: use that session
}

// Connect LemonSlice as the page loads, so she is ready when the customer clicks.
// It costs avatar minutes, so a session nobody opens is closed after a minute.
let prewarmTimer = 0;
async function prewarmFace() {
  try {
    const { prewarm } = await (await fetch('/api/avatar-info')).json();
    if (!prewarm || conv.active || document.hidden || bey.ready || bey.starting) return;
    clearTimeout(prewarmTimer);
    bey.prewarm = true;
    prewarmTimer = setTimeout(() => { bey.prewarm = false; if (!conv.active) stopBey(); }, 60000);
    await startFace();
  } catch { /* she connects on click instead */ }
}

// Connect the video in the background (she is already talking); one quiet retry.
function connectFace(retry = true) {
  ui.loading.hidden = false;
  return startFace().then(ok => {
    ui.loading.hidden = true;
    if (ok || bey.disabled || !conv.active) return;
    if (bey.noMinutes) {                               // retrying can't help: tell the customer now
      bey.noMinutes = false;
      note('The live video is unavailable today, so Ayesha will continue by voice.');
      return ok;
    }
    if (retry) setTimeout(() => { if (conv.active && !bey.ready) connectFace(false); }, 8000);
    else note('Live video is unavailable right now, so Ayesha will continue by voice.');
    return ok;
  });
}

/* ======================== Audio output ======================== */
// Her voice always plays from this page — with or without the avatar. The
// avatar only moves her lips: it is sent the same audio, and its own sound is
// muted. So the page always knows exactly when she is talking, and her echo
// can be measured (both were unreliable with the avatar's delayed audio).
//
// Lip-sync: the avatar's mouth moves ~0.5-2 s after it is sent the audio. So
// each sentence's voice is held back until the avatar starts it (its
// "playback started" message comes), then played 0.3 s later — the video's
// playback buffer (see hold()).
let playUntil = 0;                 // audioCtx time when queued speech ends
const playing = new Set();
const SYNC = { BUFFER: 0.3, GRACE: 250 };   // video buffer (s); how long past the usual delay to wait for the message (ms)
const sync = { state: 'idle', held: [], since: 0, timer: 0, ended: false, last: null, delays: [] };   // state: idle | waiting | playing
// +150 ms covers a short room echo.
const speaking = () => sync.held.length > 0 || (!!audioCtx && audioCtx.currentTime < playUntil + 0.15);

// pcm: Int16Array, 24 kHz mono
// The sentence she is saying now and when its first sound played (audioCtx
// time), so a false stop can carry on from where she was. base: seconds of
// the sentence skipped when it was resumed part-way.
let clip = null, cut = null;
function play(pcm) {
  if (!pcm.length) return;
  if (bey.active) beyPush(pcm);                      // the avatar moves her lips to it
  if (bey.active && sync.state !== 'playing') return hold(pcm);
  schedule(pcm);
}
function schedule(pcm, at) {
  const ctx = audio();
  const buf = ctx.createBuffer(1, pcm.length, 24000);
  const ch = buf.getChannelData(0);
  for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 32768;
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.connect(voiceBus);                              // → speakers
  playUntil = Math.max(playUntil, at ?? ctx.currentTime + 0.05);
  if (clip && clip.gen === speechGen && clip.at == null) clip.at = playUntil;
  src.start(playUntil);
  playUntil += buf.duration;
  playing.add(src);
  src.onended = () => playing.delete(src);
}
// Hold a sentence's voice until the avatar's lips start on it. The avatar says
// so with its "playback started" message (measured: 0.4-1 s after it gets the
// audio), and its video shows SYNC.BUFFER later. Sometimes it sends no message
// for a sentence (e.g. right after an interruption) though it does animate it:
// then its usual delay, learnt from earlier sentences, is used, so the voice is
// still in step instead of waiting and arriving late.
function learnDelay(ms) {
  if (ms > 0 && ms < 3000) { sync.delays.push(ms); if (sync.delays.length > 7) sync.delays.shift(); }
}
const usualDelay = () => {
  const d = [...sync.delays].sort((x, y) => x - y);
  return d.length ? Math.min(2000, d[d.length >> 1]) : 650;
};
function hold(pcm) {
  sync.held.push(pcm);
  if (sync.state === 'waiting') return;
  Object.assign(sync, { state: 'waiting', since: performance.now(), ended: false, guessedSince: 0, localNow: false });
  setVoiceLevels(ducking);
  sync.timer = setInterval(() => {
    const waited = performance.now() - sync.since;
    // LemonSlice: play her voice the moment the avatar's own sound starts. Its
    // "started" message comes 0.4-0.75 s before that, varying, so a fixed delay
    // after it left lips and voice apart. The message is only the fallback.
    if (bey.provider === 'lemonslice' && bey.meter) {
      if (bey.soundOn > sync.since) { skipLeadingSilence(); return release(0, 'avatar sound', waited); }
      if (bey.startedAt > sync.since && performance.now() - bey.startedAt > 1200) return release(0, 'started, no sound', waited);
      if (waited > 5000) return release(0, 'timeout', waited);
      return;
    }
    if (bey.startedAt > sync.since) {                  // the avatar has started this sentence
      learnDelay(waited);
      return release(SYNC.BUFFER, 'avatar', waited);
    }
    // LemonSlice starts later than the guess made for Beyond Presence (about 1.2 s),
    // so the first words wait for its own message; after that, allow more slack.
    const limit = bey.provider !== 'lemonslice' ? usualDelay() + SYNC.GRACE : sync.delays.length ? usualDelay() + 600 : 5000;
    if (waited > limit) { sync.guessedSince = sync.since; release(Math.max(0, SYNC.BUFFER - SYNC.GRACE / 1000), 'usual delay', waited); }
  }, 20);
}
// The avatar's sound is noticed when the words begin, so any silence at the start
// of our copy has already passed.
function skipLeadingSilence() {
  while (sync.held.length) {
    const i = sync.held[0].findIndex(x => Math.abs(x) > 500);
    if (i >= 0) {
      const start = sync.held[0].slice(Math.max(0, i - 480));             // 20 ms before the words (a copy: the cache stays intact)
      for (let j = 0; j < 240 && j < start.length; j++) start[j] = start[j] * j / 240;   // fade in
      sync.held[0] = start;
      return;
    }
    if (sync.held.length === 1) return;
    sync.held.shift();
  }
}
function release(delay, how, waited) {
  clearInterval(sync.timer);
  sync.last = { how, waitedMs: Math.round(waited) };
  if (avatarHushed) { avatarHushed = false; setVoiceLevels(ducking); }   // her new sentence: the avatar is heard again
  // The avatar made no sound for this sentence: let the page's copy be heard instead of silence.
  if (how !== 'avatar sound' && bey.provider === 'lemonslice') { sync.localNow = true; setVoiceLevels(ducking); }
  if (bey.waveDue) wave();                            // with the first words of the greeting
  console.debug('[sync] voice released ' + JSON.stringify(sync.last));
  fetch('/api/video-stats', { method: 'POST', body: JSON.stringify({ sync: sync.last }) }).catch(() => { });   // timing log: how long her voice waited for the lips
  const at = audio().currentTime + delay;
  sync.held.forEach((c, i) => schedule(c, i ? undefined : at));
  sync.held = [];
  sync.state = sync.ended ? 'idle' : 'playing';
}
function sentenceEnded() {                          // the next sentence waits for the avatar again
  if (sync.state === 'waiting') sync.ended = true; else sync.state = 'idle';
}
let speechGen = 0;                 // bumped to cancel anything still being spoken
let cancelSpeech = () => { }, speechCancelled = new Promise(r => { cancelSpeech = r; });
function stopAudio() {
  speechGen++;
  cut = null;
  clearInterval(sync.timer);
  Object.assign(sync, { state: 'idle', held: [], ended: false });
  playing.forEach(s => { try { s.stop(); } catch { } });
  playing.clear();
  playUntil = 0;
  if (voiceBus) {                                    // anything still queued from before can never be heard
    voiceBus.disconnect();
    voiceBus = audioCtx.createGain();
    voiceBus.gain.value = avatarVoice() ? 0 : 1;
    voiceBus.connect(outGain);
  }
  if (bey.active) { beyClear(); avatarHushed = true; }   // her lips stop too; what the avatar already made is not heard
  duck(false);
  cancelSpeech();                                   // whoever waits on that sentence carries on now
  speechCancelled = new Promise(r => { cancelSpeech = r; });
}

// Turn her voice down (customer may be starting to speak) or back up.
let ducking = false;
function duck(on) {
  ducking = on;
  setVoiceLevels(on);                                // near-silent: the overlap ends sooner
}

let muted = false;
ui.spk.onclick = () => {
  muted = !muted;
  if (outGain) outGain.gain.value = muted ? 0 : 1;
  setVoiceLevels(ducking);
  ui.spk.innerHTML = muted ? ICON.speakerOff : ICON.speaker;
  ui.spk.classList.toggle('off', muted);
};

/* ===================== Ayesha's voice (TTS) ===================== */
// Every sentence is synthesised once by the server in the same fixed voice
// and kept in memory, so repeated sentences play instantly. Standard
// sentences (no personal data) are also saved on the server's disk, so they
// never use Google's voice quota (10 requests/minute per model) again.
// The server only ever sends audio its voice guard has verified as Ayesha's
// voice; when it can't (status 422/503) she stays silent rather than risk another voice.
const voice = new Map();   // text -> { chunks: Int16Array[], done: Promise }

function voiceFor(text, background = false, persist = FIXED.has(text)) {
  if (voice.has(text)) return voice.get(text);
  const entry = { chunks: [], listeners: new Set(), samples: 0, finished: false };
  entry.done = (async () => {
    const r = await fetch('/api/speak', { method: 'POST', body: JSON.stringify({ text, persist, background, lang: background ? undefined : conv.lang }) });
    if (!r.ok) throw Object.assign(new Error('voice ' + r.status), { status: r.status, quota: !!(await r.json().catch(() => ({}))).quota });
    const reader = r.body.getReader();
    let carry = null;                                 // odd byte split across network chunks
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      let bytes = value;
      if (carry) { bytes = new Uint8Array(carry.length + value.length); bytes.set(carry); bytes.set(value, carry.length); carry = null; }
      if (bytes.length % 2) { carry = bytes.slice(-1); bytes = bytes.slice(0, -1); }
      const pcm = new Int16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
      entry.chunks.push(pcm);
      entry.samples += pcm.length;
      entry.listeners.forEach(fn => fn(pcm));
    }
    entry.finished = true;
    entry.listeners.forEach(fn => fn(null));          // "no more audio" (wakes anyone waiting)
  })();
  entry.done.catch(() => voice.delete(text));         // allow a retry later
  voice.set(text, entry);
  return entry;
}

// Speak one sentence: plays whatever is already synthesised, then streams the rest.
// A sentence still being generated first waits for a small head start of
// audio, so playback never catches up with generation and stalls mid-word.
const PREBUFFER_SAMPLES = 24000 * 0.8;               // 0.8 s at 24 kHz

function headStart(entry) {
  if (entry.finished || entry.samples >= PREBUFFER_SAMPLES) return Promise.resolve();
  return new Promise(resolve => {
    const check = () => { if (entry.finished || entry.samples >= PREBUFFER_SAMPLES) { entry.listeners.delete(check); resolve(); } };
    entry.listeners.add(check);
    entry.done.catch(() => { entry.listeners.delete(check); resolve(); });
  });
}

// The voice clips start with ~0.3 s of silence (median 0.28 s in the saved
// ones). When she starts talking from quiet, it is cut to 20 ms, before her
// voice or the avatar get it: the avatar would otherwise spend that long
// "saying" silence before its lips moved. (Between sentences it is a natural pause, so kept.)
function trimLead(pcm) {
  const i = pcm.findIndex(x => Math.abs(x) > 500);
  if (i < 0) return null;                             // all silence so far: drop it, look at the next chunk
  const out = pcm.slice(Math.max(0, i - 480));        // a copy: the saved clip stays intact
  for (let j = 0; j < 240 && j < out.length; j++) out[j] = Math.round(out[j] * j / 240);   // fade in: no click
  return out;
}

async function speakText(text, gen) {
  let lead = !speaking(), skipped = 0;
  const out = pcm => {                                 // silently drop if cancelled
    if (!pcm || gen !== speechGen) return;
    if (lead) {
      const t = trimLead(pcm);
      skipped += pcm.length - (t ? t.length : 0);
      if (clip?.entry && clip.gen === gen) clip.base = skipped / 24000;   // a false stop carries on from the right place
      if (!t) return;
      pcm = t; lead = false;
    }
    play(pcm);
  };
  for (let attempt = 0; attempt < 2; attempt++) {
    const entry = voiceFor(text);
    await headStart(entry);
    if (gen !== speechGen) return;
    clip = { text, entry, gen, at: null, base: 0 };
    entry.chunks.forEach(out);
    entry.listeners.add(out);
    try { return await Promise.race([entry.done, speechCancelled]); }   // interrupted: stop waiting at once
    catch (e) { if (attempt || e.status === 422 || e.quota) throw e; }   // e.g. a background fetch was refused: retry as a live request
    finally { entry.listeners.delete(out); }
  }
}

// Say something: one chat bubble. Short bits like
// "Thank you." are never voiced alone: a second of speech is too little for
// the voice guard to prove it is Ayesha's voice. A clip made only of
// standard sentences is saved on the server's disk once it passes the check.
const spoken = parts => parts.join(' ');

// A new answer (not a standard sentence, which is already saved and plays at
// once) is voiced a sentence at a time: the server only sends a clip once all
// of it has passed the voice check, so a whole answer made as one clip kept
// her silent until the last sentence was made. All pieces are requested at
// once; she starts with the first while the rest are made. Pieces of fewer
// than 6 words join the next one, as a second of speech is too little to check.
function speechPieces(text) {
  const out = [];
  let cur = '';
  for (const s of text.split(/(?<=[.?!])\s+/)) {
    cur = cur ? cur + ' ' + s : s;
    if (cur.split(/\s+/).length >= 6) { out.push(cur); cur = ''; }
  }
  if (cur) out.length ? out[out.length - 1] += ' ' + cur : out.push(cur);
  // Pieces end only at a full stop or question mark: a gap while the next
  // piece is made then falls between sentences, never in the middle of one.
  return out;
}

const NEXT_WAIT_MS = 1500;
async function say(...parts) {
  parts = parts.map(p => String(p || '').trim()).filter(Boolean);
  if (!parts.length || conv.hushed) return;           // interrupted: the customer has the floor this turn
  if (bey.ready && !bey.active) faceOn();             // the video is ready: it speaks from this sentence on
  const text = spoken(parts);
  bubble('ay-agent', text);
  if (!voiced()) return;                              // the side panel's text chat: no voice
  const fixed = parts.every(p => FIXED.has(p));
  const pieces = fixed || voice.has(text) ? [text] : speechPieces(text);
  pieces.forEach(p => voiceFor(p, false, fixed));
  const gen = speechGen;
  try {
    // Each piece is sent only once it has passed the voice check, so a later
    // piece can still be on its way when the one before it ends: a silence in
    // the middle of her answer. Once the first piece is ready she waits up to
    // NEXT_WAIT_MS more for the rest, so the answer plays through in one go.
    // The server streams each piece once its start has passed the check, so
    // waiting for the rest to START arriving (not to be finished) is enough.
    if (pieces.length > 1) {
      await headStart(voiceFor(pieces[0]));
      const rest = pieces.slice(1).map(p => headStart(voiceFor(p)));
      await Promise.race([Promise.all(rest), new Promise(r => setTimeout(r, NEXT_WAIT_MS)), speechCancelled]);
    }
    for (const p of pieces) { if (gen !== speechGen) break; await speakText(p, gen); }
  } catch (e) { voiceFailed(e); }
  if (gen === speechGen && bey.active) { beyFlush(); sentenceEnded(); }   // end of this sentence for the avatar
}
function voiceFailed(e) {
  console.warn('[ayesha] voice failed', e);
  if (e.quota && !say.quotaNoted) {                   // say once why she has gone quiet
    say.quotaNoted = true;
    note("Ayesha's voice is unavailable for now: today's limit of the voice service has been used up. She'll carry on in text here.");
  }
}

// Say a reply that is still being written (see homeTurn): update(text, final)
// gives all of it so far. Each sentence is voiced as soon as it is complete, so
// she starts on the first while the model writes the rest. The voice guard
// can't check a clip of fewer than 6 words, so a piece is only sent once it
// has 6 words AND at least 7 more have been written after it (the last piece
// will then have enough too); the end is split as say() does. finished():
// resolves when she has said it all.
function liveSay(holding) {
  const gen = speechGen, queue = [], words = s => (s.match(/\S+/g) || []).length;
  let text = '', pos = 0, b = null, wake = null, closed = conv.hushed;
  const push = p => { voiceFor(p); queue.push(p); wake?.(); };
  const cut = final => {
    if (final) { const rest = text.slice(pos).trim(); pos = text.length; if (rest) speechPieces(rest).forEach(push); return; }
    for (;;) {
      const rest = text.slice(pos), re = /[.?!](?=\s)/g;
      let m, at = -1;
      while ((m = re.exec(rest))) {
        const k = m.index + 1;
        if (words(rest.slice(0, k)) < 6) continue;
        if (words(rest.slice(k)) >= 8) at = k;          // 7 whole words, plus one perhaps still being written
        break;
      }
      if (at < 0) return;
      push(rest.slice(0, at).trim());
      pos += at;
    }
  };
  const player = (async () => {
    if (holding) await holding;                       // the "one moment" phrase plays first
    for (let i = 0; ;) {
      if (gen !== speechGen) return;
      if (i < queue.length) { try { await speakText(queue[i++], gen); } catch (e) { voiceFailed(e); } continue; }
      if (closed) return;
      await Promise.race([new Promise(r => { wake = r; }), speechCancelled]);
      wake = null;
    }
  })();
  return {
    update(t, final) {
      if (closed) return;
      if (conv.hushed || gen !== speechGen) { closed = true; wake?.(); return; }   // interrupted: the customer has the floor
      t = t.trim();
      if (!b && t) { if (bey.ready && !bey.active) faceOn(); b = bubble('ay-agent', t); }
      else if (b) { b.textContent = t; ui.chat.scrollTop = ui.chat.scrollHeight; }
      text = t;
      cut(final);
      if (final) { closed = true; wake?.(); }
    },
    async finished() {
      await player;
      if (gen === speechGen && bey.active) { beyFlush(); sentenceEnded(); }
    }
  };
}

// Wait until she has finished talking (used before listening again).
const doneSpeaking = () => new Promise(r => { const t = setInterval(() => { if (!speaking()) { clearInterval(t); r(); } }, 60); });

/* ===================== What Ayesha says ===================== */
// Every sentence exists in English and in Roman Urdu (Urdu written in English
// letters: the voice pronounces it correctly and the chat shows the same text).
// She speaks whichever language the customer last spoke in (conv.lang).
const TEXT = {
  en: {
    greeting: "Hello, I'm Ayesha from UBL. You can speak to me in English or Urdu.",
    voiceHello: "I'm listening now. Go ahead and ask me anything.",
    homeGreeting: "Hello, I'm Ayesha from UBL. I can tell you about our accounts and services, or open an account for you right now. You can speak to me in English or Urdu. How can I help?",
    kioskGreeting: "Welcome to UBL! I'm Ayesha. Ask me about our cards, cheque books, accounts and charges, and I'll show you the details on this screen. How can I help?",
    openingForm: "Sure. I've opened the account form.",
    chooseFill: 'Would you like me to fill in the form for you as we talk, or would you prefer to enter your details yourself on the screen?',
    fillForYou: "Great, I'll fill it in for you as we talk.",
    selfFill: 'Sure, please enter your details on the screen. Whenever you need help, just say help me, or tap Help me fill.',
    homeHelp: 'I can tell you about UBL accounts, or open one for you. What would you like to do?',
    holdOn: ['Sure, give me a moment while I check that for you.', 'Okay, just a moment please, let me look into that for you.'],
    sideClosed: "No problem, I've closed the form. What else can I help you with?",
    acks: ['Thank you.', 'Great.', 'Got it.', 'Perfect.'],
    great: 'Great.',
    sure: 'Sure.',
    noProblem: 'No problem.',
    sorryAbout: 'Sorry about that.',
    didntCatch: "Sorry, I didn't catch that.",
    problem: 'Sorry, I had a problem there. Could you say that again?',
    helpHere: "I'm here to help you open your account.",
    whichDetail: 'Which detail would you like to change?',
    noProblemWhichDetail: 'No problem. Which detail would you like to change?',
    noPhoto: "I can't see the photo yet. Please click the highlighted box and choose a photo.",
    tickTerms: 'Please tick the terms and conditions box first, then tell me to submit, or press Submit Application.',
    checkField: 'Please check the highlighted field on screen.',
    final: "I have taken all your details. Please have a look at your application, in case I missed anything. If everything is right, tick the terms and conditions box and tell me to submit, or tell me what to change.",
    submitted: 'Your application has been submitted. Thank you for choosing UBL!',
    standby: "No problem, take your time. I'm right here if you'd like any help.",
    resume: "Sure, let's continue from here.",
    standbyHint: "Whenever you'd like my help again, just say help me.",
    askAgain: 'Of course, let me ask that again.',
    review: (section, list) => `Before we move on, let me confirm your ${section.toLowerCase()}: ${list}. Is everything correct?`,
    changeLater: label => `Sure. This form can't go back to an earlier section, so I'll change your ${label.toLowerCase()} on the review page at the end.`,
    ask: label => `Please tell me your ${label.toLowerCase()}.`,
    err: {
      cnic: "Sorry, a CNIC number has 13 digits and I didn't get all of them.",
      tel: 'Sorry, a mobile number should be 11 digits starting with zero three.',
      date: "Sorry, I didn't catch a valid date.",
      email: "Sorry, that doesn't sound like a complete email address.",
      option: "Sorry, that isn't one of the options."
    },
    q: {
      banking: 'Would you like Ameen, which is Islamic Shariah-compliant banking, or Conventional banking?',
      debitcard: 'Which debit card would you like: UBL Silver, UBL Gold, or UBL Platinum?',
      chequebook: 'Would you like a cheque book with this account?',
      branchCity: 'In which city would you like your branch?',
      branchName: 'Which branch would you prefer? You can see the options on screen, for example Gulberg or Model Town.',
      fullName: 'What is your full name, as it appears on your identity card?',
      cnic: 'What is your 13-digit identity card number?',
      cnicIssue: 'When was your identity card issued?',
      cnicExpiry: 'And when does it expire? If it has no expiry date, just say so.',
      dob: 'What is your date of birth?',
      fatherName: "What is your father's or husband's name?",
      motherName: "What is your mother's maiden name?",
      gender: 'What is your gender?',
      marital: 'What is your marital status: single, married, or other?',
      placeOfBirth: 'Where were you born?',
      nationality: 'What is your nationality: Pakistani, dual national, or other?',
      mobile: 'What is your mobile number?',
      email: 'What is your email address?',
      address: 'What is your residential address?',
      city: 'Which city do you live in?',
      idFront: "Please click the highlighted box and upload a clear photo of the front of your identity card. Tell me when you're done.",
      idBack: "Now please upload a photo of the back of your identity card. Tell me when you're done.",
      selfie: "Finally, please take a live selfie using the highlighted box. Tell me when you're done.",
      occupation: 'What is your occupation? For example salaried, self-employed, business owner, freelancer, or student.',
      employer: 'What is the name of your employer or business? You can say skip if it does not apply.',
      purpose: 'What will this account mainly be used for: salary, savings, business, freelance income, remittances, or something else?',
      income: 'Roughly how much money do you expect in this account each month: up to 50 thousand, 50 thousand to 2 lakh, 2 to 5 lakh, or above 5 lakh rupees?',
      kinName: 'Who would you like to nominate as your next of kin? Please tell me their name.',
      kinRelation: 'What is your relationship with them?',
      currency: 'Which currency would you like for the account: Pakistani rupees, US dollars, pounds, or euros?',
      smsAlerts: 'Would you like SMS and email alerts for your transactions?',
      estatement: 'Would you like monthly e-statements by email?',
      source: 'Lastly, how did you hear about UBL?'
    }
  },
  ur: {
    greeting: "Assalam o Alaikum, main Ayesha hoon, UBL se. Aap mujh se Urdu ya English mein baat kar sakte hain.",
    voiceHello: "Ji, main sun rahi hoon. Boliye, main aap ki kya madad karoon?",
    homeGreeting: "Assalam o Alaikum, main Ayesha hoon, UBL se. Main aap ko hamare accounts aur services ke baare mein bata sakti hoon, ya abhi aap ka account khol sakti hoon. Aap Urdu ya English mein baat kar sakte hain. Main aap ki kya madad karoon?",
    kioskGreeting: "UBL mein khush aamdeed! Main Ayesha hoon. Mujh se hamare cards, cheque book, accounts aur charges ke baare mein poochiye, main aap ko is screen par tafseel dikhaoon gi. Main aap ki kya madad karoon?",
    openingForm: "Ji zaroor. Main ne account form khol diya hai.",
    chooseFill: 'Kya main baat karte hue aap ka form bhar doon, ya aap apni details khud screen par bharna chahenge?',
    fillForYou: 'Bohat acha, main baat karte hue aap ka form bhar doongi.',
    selfFill: 'Ji zaroor, apni details screen par khud bhar dijiye. Jab bhi madad chahiye ho, bas "madad" keh dijiye, ya Help me fill dabayein.',
    homeHelp: 'Main aap ko UBL accounts ke baare mein bata sakti hoon, ya account khol sakti hoon. Aap kya karna chahenge?',
    holdOn: ['Ek lamha, main aap ke liye check karti hoon.', 'Ji zaroor, main abhi dekh kar batati hoon.'],
    sideClosed: 'Koi baat nahi, main ne form band kar diya hai. Main aur kya madad kar sakti hoon?',
    acks: ['Shukriya.', 'Bohat acha.', 'Theek hai.', 'Ji, samajh gayi.'],
    great: 'Bohat acha.',
    sure: 'Ji zaroor.',
    noProblem: 'Koi baat nahi.',
    sorryAbout: 'Maazrat chahti hoon.',
    didntCatch: 'Maaf kijiye, main samajh nahi saki.',
    problem: 'Maaf kijiye, kuch masla ho gaya. Kya aap dobara keh sakte hain?',
    helpHere: 'Main aap ka account kholne mein madad ke liye yahan hoon.',
    whichDetail: 'Aap kaun si detail tabdeel karna chahenge?',
    noProblemWhichDetail: 'Koi baat nahi. Aap kaun si detail tabdeel karna chahenge?',
    noPhoto: 'Mujhe abhi tasveer nazar nahi aa rahi. Meharbani kar ke highlighted box par click kar ke tasveer chunein.',
    tickTerms: 'Pehle terms and conditions ka box tick kar dein, phir mujhe submit karne ka keh dein, ya Submit Application dabayein.',
    checkField: 'Meharbani kar ke screen par highlighted field check kar lein.',
    final: 'Main ne aap ki saari details le li hain. Meharbani kar ke apni application dekh lein, agar main ne kuch miss kiya ho to bata dein. Agar sab theek hai to terms and conditions ka box tick kar dein aur mujhe submit karne ka keh dein.',
    submitted: 'Aap ki application submit ho gayi hai. UBL chunne ka bohat shukriya!',
    standby: 'Koi baat nahi, aaram se bharein. Agar madad chahiye ho to main yahin hoon.',
    resume: 'Ji zaroor, yahan se aage barhte hain.',
    standbyHint: 'Jab bhi meri madad chahiye ho, bas "madad" keh dijiye.',
    askAgain: 'Ji zaroor, main dobara poochti hoon.',
    review: (section, list) => `Aage barhne se pehle, main aap ki ${section} ki details confirm kar leti hoon: ${list}. Kya sab theek hai?`,
    changeLater: label => `Ji zaroor. Yeh form pichle section mein wapas nahi jata, is liye aap ka ${label} main aakhir mein review page par tabdeel kar doongi.`,
    ask: label => `Meharbani kar ke apna ${label} bata dijiye.`,
    err: {
      cnic: 'Maaf kijiye, CNIC number 13 digits ka hota hai, aur mujhe saare digits nahi mile.',
      tel: 'Maaf kijiye, mobile number 11 digits ka hona chahiye, jo zero teen se shuru ho.',
      date: 'Maaf kijiye, mujhe sahi tareekh samajh nahi aayi.',
      email: 'Maaf kijiye, yeh poora email address nahi lag raha.',
      option: 'Maaf kijiye, yeh options mein se nahi hai.'
    },
    q: {
      banking: 'Aap ko Ameen, yaani Islami Shariah ke mutabiq banking chahiye, ya Conventional banking?',
      debitcard: 'Aap kaun sa debit card lena chahenge: UBL Silver, UBL Gold, ya UBL Platinum?',
      chequebook: 'Kya aap ko is account ke saath cheque book chahiye?',
      branchCity: 'Aap kis shehar mein apni branch chahte hain?',
      branchName: 'Aap kaun si branch pasand karenge? Options screen par hain, jaise Gulberg ya Model Town.',
      fullName: 'Aap ka poora naam kya hai, jaisa aap ke shanakhti card par likha hai?',
      cnic: 'Aap ka 13 digit ka CNIC number kya hai?',
      cnicIssue: 'Aap ka shanakhti card kis tareekh ko issue hua tha?',
      cnicExpiry: 'Aur yeh kab expire hoga? Agar is ki koi expiry date nahi hai, to bata dijiye.',
      dob: 'Aap ki date of birth kya hai?',
      fatherName: 'Aap ke walid ya shohar ka naam kya hai?',
      motherName: 'Aap ki walida ka shaadi se pehle ka naam kya hai?',
      gender: 'Aap ki gender kya hai: male, female, ya other?',
      marital: 'Aap ki marital status kya hai: single, married, ya other?',
      placeOfBirth: 'Aap kahan paida hue thay?',
      nationality: 'Aap ki nationality kya hai: Pakistani, dual national, ya other?',
      mobile: 'Aap ka mobile number kya hai?',
      email: 'Aap ka email address kya hai?',
      address: 'Aap ke ghar ka pata kya hai?',
      city: 'Aap kis shehar mein rehte hain?',
      idFront: 'Meharbani kar ke highlighted box par click karein aur apne shanakhti card ke saamne wale hisse ki saaf tasveer upload karein. Ho jaye to mujhe bata dijiye.',
      idBack: 'Ab apne shanakhti card ki pichli taraf ki tasveer upload karein. Ho jaye to bata dijiye.',
      selfie: 'Aakhir mein, highlighted box se ek live selfie lein. Ho jaye to bata dijiye.',
      occupation: 'Aap kya kaam karte hain? Jaise salaried, self-employed, business owner, freelancer, ya student.',
      employer: 'Aap ke employer ya business ka naam kya hai? Agar yeh laagu nahi hota, to skip keh dein.',
      purpose: 'Yeh account zyada tar kis liye istemal hoga: salary, savings, business, freelance income, remittances, ya kuch aur?',
      income: 'Har mahine is account mein taqreeban kitni raqam aayegi: 50 hazaar tak, 50 hazaar se 2 lakh, 2 se 5 lakh, ya 5 lakh se zyada?',
      kinName: 'Aap kisay apna next of kin nominate karna chahenge? Un ka naam bata dijiye.',
      kinRelation: 'Un se aap ka kya rishta hai?',
      currency: 'Aap ko account kis currency mein chahiye: Pakistani rupay, US dollar, pound, ya euro?',
      smsAlerts: 'Kya aap ko transactions ke liye SMS aur email alerts chahiye?',
      estatement: 'Kya aap ko har mahine email par e-statement chahiye?',
      source: 'Aakhri sawaal: aap ko UBL ke baare mein kahan se pata chala?'
    }
  }
};
const T = () => TEXT[conv.lang] || TEXT.en;           // sentences in the language she is speaking now
// "Thank you." etc. before the next question. Each question always gets the
// same one (chosen from the question's text), so "ack + question" is a fixed
// sentence: generated once, voice-checked, then played from the server's disk.
const ACK = Symbol('ack');
const ack = () => ACK;
const ackFor = (q, t = T()) => { const a = t.acks; let h = 0; for (const c of q) h = (h * 31 + c.charCodeAt(0)) >>> 0; return a[h % a.length]; };
const question = f => T().q[f.key] || T().ask(f.label);

// Read-backs are written by code, so spelling is always quick and exact.
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const spellWord = w => w.toUpperCase().replace(/[^A-Z0-9]/g, '').split('').join('-');
const digits = s => s.split('').join(' ');
const DATE_UR = { dob: 'Aap ki date of birth', cnicIssue: 'Aap ke card ki issue date', cnicExpiry: 'Aap ke card ki expiry date' };
const NAME_KEYS = ['fullName', 'fatherName', 'motherName', 'kinName'];   // read back letter by letter
function readBack(p) {
  const ur = conv.lang === 'ur', v = p.display;
  const ok = ur ? 'Kya yeh sahi hai?' : 'Is that correct?';
  switch (p.kind) {
    case 'cnic': {
      const n = `${digits(v.slice(0, 5))}, ${digits(v.slice(5, 12))}, ${v.slice(12)}`;
      return ur ? `Aap ka CNIC number hai ${n}. ${ok}` : `Your CNIC number is ${n}. ${ok}`;
    }
    case 'tel': {
      const d = v.replace(/\D/g, ''), n = `${digits(d.slice(0, 4))}, ${digits(d.slice(4))}`;
      return ur ? `Aap ka mobile number hai ${n}. ${ok}` : `Your mobile number is ${n}. ${ok}`;
    }
    case 'date': {
      if (p.none) return ur ? `Yaani aap ke shanakhti card ki koi expiry date nahi hai. ${ok}` : `So your identity card has no expiry date. ${ok}`;
      const [d, m, y] = v.split('/'), when = `${+d} ${MONTHS[m - 1]} ${y}`;
      return ur ? `${DATE_UR[p.key] || p.label} ${when} hai. ${ok}` : `${p.label} is ${when}. ${ok}`;
    }
    case 'email': {
      const [local, domain = ''] = v.split('@');
      const spoken = `${local.split('.').map(spellWord).join(' dot ')} at ${domain.replace(/\./g, ' dot ')}`;
      return ur ? `Aap ka email hai ${spoken}. ${ok}` : `Your email is ${spoken}. ${ok}`;
    }
    default:
      if (NAME_KEYS.includes(p.key)) {
        const spelled = v.split(/\s+/).map(spellWord).join(', ');
        return ur ? `${v}, spelling ${spelled}. ${ok}` : `${v}, spelled ${spelled}. ${ok}`;
      }
      const name = SHORT[p.key] || p.label;
      return ur ? `Aap ka ${name} maine yeh likha hai: ${v}. ${ok}` : `I have your ${name.toLowerCase()} as: ${v}. ${ok}`;
  }
}

function friendlyError(f, err) {
  const e = T().err;
  return e[f.kind] || (/not an option/.test(err) ? e.option : T().didntCatch);
}

/* ================== Understanding the customer ================== */
const NLU_SCHEMA = {
  type: 'OBJECT',
  properties: {
    intent: { type: 'STRING', enum: ['answer', 'yes', 'no', 'question', 'change', 'back', 'repeat', 'skip', 'done', 'resume', 'self', 'other'] },
    values: { type: 'ARRAY', items: { type: 'OBJECT', properties: { key: { type: 'STRING' }, value: { type: 'STRING' } }, required: ['key', 'value'] } },
    target: { type: 'STRING' },
    reply: { type: 'STRING' },
    language: { type: 'STRING', enum: ['en', 'ur', 'neutral'] }
  },
  required: ['intent', 'language']
};
const NLU_SYSTEM = `You interpret what a bank customer just said while Ayesha, UBL's assistant, fills an account opening form with them. The customer speaks English or Urdu (often Roman Urdu, sometimes mixed with English words; the text may also arrive in Hindi/Devanagari script). The customer may make speech-recognition errors; use the screen's options to infer what they meant. Return JSON only.
language: "ur" if the customer is speaking Urdu/Roman Urdu (even mixed with English words, e.g. "mujhe Gold card chahiye"), "en" if speaking English sentences, "neutral" if the answer is only a name, number, date, email or an option word with no language clue (e.g. "Gold", "Lahore", "Zaryab Amin").
Write every reply in the customer's language: English, or Roman Urdu (Urdu in English letters, never Urdu or Hindi script) when language is "ur". Ayesha is female: in Urdu use feminine forms for her ("main madad kar sakti hoon").
intent:
- "answer": they gave value(s) for field(s) on the CURRENT screen. Put them in values with the field key from the screen. Normalise: option fields use the option text exactly as listed; dates DD/MM/YYYY; CNIC 13 digits; mobile 03XXXXXXXXX; email lowercase; names capitalised as spelled. A "no expiry" answer for an expiry date is value "none".
- "yes" / "no": a reply to Ayesha's yes/no question (confirmation, section check, cheque book, alerts...). If they say no AND give a corrected value, use "answer" with the new value.
- "question": they ask something. reply = a short, friendly, factual answer (1-2 full sentences of at least 8 words, no markdown), using the screen info and general banking knowledge. For fees or rates, say they are in UBL's Schedule of Charges. Never ask for PINs, passwords or OTPs.
- "change": they want to change an earlier answer. target = that field's key from EARLIER ANSWERS; values = the new value if they gave it (same key).
- On the final review page, "submit kar dein", "submit it", "go ahead", "sab theek hai" = "yes".
- "back": go to the previous question. "repeat": they want the question again or didn't hear. "skip": they want to skip an optional field. "done": they finished an action (e.g. uploaded a photo).
- "resume": they want Ayesha to help again / fill the form for them / continue (e.g. "help me", "can you fill the rest", "let's continue").
- "self": they want to enter their details on the screen themselves, without Ayesha filling the form (e.g. "I'll do it myself", "main khud bhar loonga", "let me type it").
- "other": greetings, small talk, unclear speech. reply = one short sentence.
Urdu words to recognise: haan/ji/jee/bilkul/theek/sahi = yes; nahi/nahin/galat = no; madad = help; dobara = again; aage = next.`;

/* ============ Home page: before any form is open ============ */
const ACCOUNT_IDS = ['asaan', 'freelancer', 'roshan', 'urooj', 'mukammal'];
// A field of a JSON answer still being written: the whole string value once it
// is complete (jsonField), or as much as has arrived (partialString).
function jsonField(raw, key) {
  const m = new RegExp(`"${key}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`).exec(raw);
  try { return m ? JSON.parse('"' + m[1] + '"') : null; } catch { return null; }
}
function partialString(raw, key) {
  const m = new RegExp(`"${key}"\\s*:\\s*"`).exec(raw);
  if (!m) return null;
  let out = '';
  for (let i = m.index + m[0].length; i < raw.length; i++) {
    const c = raw[i];
    if (c === '"') return { text: out, done: true };
    if (c !== '\\') { out += c; continue; }
    if (i + 1 >= raw.length) break;                     // an escape cut in half: wait for the rest
    const n = raw[i + 1];
    if (n === 'u') { if (i + 5 >= raw.length) break; out += String.fromCharCode(parseInt(raw.slice(i + 2, i + 6), 16)); i += 5; }
    else { out += { n: ' ', t: ' ', r: '', b: '', f: '' }[n] ?? n; i++; }
  }
  return { text: out, done: false };
}
const HOME_SCHEMA = {
  type: 'OBJECT',
  propertyOrdering: ['language', 'intent', 'account', 'urgent', 'reply'],   // language first: her voice needs it; reply last: it streams
  properties: {
    intent: { type: 'STRING', enum: ['open_account', 'question', 'complaint', 'callback', 'apply_card', 'other'] },
    account: { type: 'STRING', enum: [...ACCOUNT_IDS, 'unknown'] },
    urgent: { type: 'BOOLEAN' },
    reply: { type: 'STRING' },
    language: { type: 'STRING', enum: ['en', 'ur', 'neutral'] }
  },
  required: ['intent', 'language']
};
const HOME_SYSTEM = `You are Ayesha, UBL's (United Bank Limited, Pakistan) friendly digital assistant on the bank's website, talking with a customer by voice. The customer speaks English or Urdu (often Roman Urdu, sometimes mixed with English; the text may arrive in Hindi/Devanagari script) and there may be speech-recognition errors. Return JSON only.
language: "ur" if the customer is speaking Urdu/Roman Urdu, "en" if English, "neutral" if unclear.
Write every reply in the customer's language: English, or Roman Urdu (Urdu in English letters, never Urdu or Hindi script) when language is "ur". Ayesha is female: in Urdu use feminine forms for her ("main madad kar sakti hoon").
Accounts that can be opened online here: asaan = UBL Asaan Digital Account (PKR account opened fully digitally with just a CNIC); freelancer = UBL Freelancer Account (for freelancers' financial and lifestyle needs); roshan = UBL Roshan Digital Account (multi-currency, for Pakistanis living or holding assets abroad, investment opportunities in Pakistan); urooj = UBL Urooj Account (designed around the banking and lifestyle needs of women); mukammal = UBL Digital Mukammal Account (full-featured everyday account, no limits, cheque book and premium card). Opening online takes under 10 minutes and includes a free debit card.
intent:
- "open_account": they want to open / apply for an account now (e.g. "I want to open an account", "account kholna hai", "sign me up for Urooj"). account = the account they named or clearly described, else "unknown". reply = empty.
- "question": they ask about UBL, its products, services, charges or banking in general. reply = a short, friendly, spoken answer (1-3 full sentences, plain text, no markdown, lists or URLs). The FIRST sentence must be short, 6 to 10 words, and answer or acknowledge directly (e.g. "Yes, the Urooj account is designed for women." / "Ji haan, Urooj account khawateen ke liye hai."); put the details in the next sentences. She starts speaking as soon as the first sentence is ready, so a long first sentence keeps the customer waiting. Base it on the UBL KNOWLEDGE passages when they cover the question: use their facts and figures exactly, and never add facts or numbers that are not in them. If the passages don't cover a specific detail (a fee, rate, limit, document), say you don't have that detail right now and offer to arrange a call from the UBL helpline team (or they can call 111-825-888); never invent numbers. Just answer what they asked: do not add offers or questions such as "Would you like to open an account?" or "Can I help you with anything else?". The customer will ask to open an account when they want to; mention it only if they ask how to open one or which account suits them. For anything outside banking, politely say you can help with UBL banking.
- "complaint": they want to complain or report a problem with UBL's service, a card, a transaction, charges, the app or a branch (e.g. "complaint karni hai", "my card was charged twice", "ATM ne paise nahi diye"). reply = empty.
- "apply_card": they want to apply for / get a debit card or credit card now (e.g. "I want a credit card", "card apply karna hai", "mujhe naya debit card chahiye"). Not a complaint about an existing card. reply = empty.
- "callback": they want someone from UBL / the helpline to call them (e.g. "mujhe call karwa dein", "can someone call me back", or "yes" when Ayesha just offered a call). reply = empty.
- "other": greetings, small talk, thanks, unclear speech. reply = one short friendly sentence that answers it naturally (return a greeting, say you're welcome, or ask them to repeat if it was unclear). Do not suggest opening an account.
urgent = true only for a complaint about a lost or stolen card, a transaction they did not make, or fraud; otherwise false.`;

// The bank's documents are searched only when the customer may be asking
// something. Greetings, thanks, yes/no and plain requests to complain, be
// called back, get a card or open an account skip the search (0.4-0.75 s):
// their reply is empty or one friendly sentence. Anything with a question
// word or "?" is always searched.
const SOCIAL = /^(hi|hello|hey|salam|salaam|assalam|assalamualaikum|alaikum|alaykum|o|wa|aoa|walaikum|please|thanks|thank|thankyou|shukriya|shukria|meherbani|bye|goodbye|allah|hafiz|khuda|ok|okay|yes|yeah|sure|no|nope|haan|han|ji|jee|nahi|nahin|theek|thik|hai|acha|achha|good|great|fine|morning|evening|you|very|much|bohat|bahut|buhat|sahi|bilkul|done|alright)$/;
const ASKING = /\?|\b(what|how|why|which|when|where|who|can|could|is|are|do|does|will|tell|explain|difference|fee|fees|charges|rate|limit|profit|documents|kya|kaise|kaisay|kyun|kyon|kaun|kon|konsa|kab|kahan|kitna|kitni|kitne|batayein|bataiye|bataein|tareeqa|tarika)\b/i;
const ACTION = /\b(complaint|complain|shikayat|call (me|back|karwa|karwain|karwa dein|kar lein)|callback|call back|open (an |my |a )?account|account (khol|khul|open)\w*|apply|card (chahiye|apply|lena|banwana))\b/i;
function needsKnowledge(text) {
  if (ASKING.test(text)) return true;
  const w = words(text);
  if (w.length && w.length <= 6 && w.every(t => SOCIAL.test(t))) return false;
  return !ACTION.test(text);
}

// Roman Urdu or English, guessed from the words (for the "one moment" phrase
// only; her answer's language comes from the model).
const URDU_HINT = /\b(kya|kia|hai|hain|hy|ka|ki|ke|kay|mein|mujhe|mujhay|kaise|kaisay|kitna|kitni|kitne|chahiye|batayein|bataiye|aap|ap|kab|kahan|kyun|nahi|karna|karni|sakta|sakti|kese)\b/i;

// A question needs the bank's documents and the model (1.5-3 s): she says a
// short saved phrase at once ("One moment, let me check that for you."), only
// if its voice is already here, so it never adds a wait of its own.
let holdOnTurn = 0;
function sayHoldOn(text) {
  if (!voiced() || conv.hushed) return null;
  const lang = URDU_HINT.test(text) ? 'ur' : conv.lang;
  const t = (TEXT[lang] || TEXT.en).holdOn[holdOnTurn++ % 2];
  const entry = voice.get(t);
  if (!entry || !entry.finished) { voiceFor(t, true, true); return null; }   // not warmed yet: next time
  const gen = speechGen;
  return (async () => {
    try { await speakText(t, gen); } catch { }
    if (gen === speechGen && bey.active) { beyFlush(); sentenceEnded(); }
  })();
}

/* ===== Home answers spoken by Gemini Live (server.js /api/live-turn) =====
   The old path below writes the answer (~1.1 s), then asks for its voice
   (~2.2 s to the first sound). Live writes and speaks it in one step (first
   sound ~0.6 s after the server gets the question). One Live session per call
   keeps the conversation; it is opened when the call starts. Requests to open
   an account, complain, be called back or get a card come back as function
   calls and go to the same flows as before. When Live fails or is slow, that
   turn takes the old path; after 3 failures in a row the call stays on it.
   Only for spoken calls: the side panel's text chat keeps the old path. */
const LIVE = {
  id: crypto.randomUUID?.() || String(Math.random()).slice(2) + Date.now(),
  on: fetch('/api/avatar-info').then(r => r.json()).then(j => !!j.live, () => false),
  fails: 0, ctl: null
};
async function liveOpen() {
  if (await LIVE.on) fetch('/api/live-open', { method: 'POST', body: JSON.stringify({ id: LIVE.id, ...(KIOSK ? { where: 'branch' } : {}) }) }).catch(() => { });
}
function liveEnd() {
  LIVE.ctl?.abort();
  fetch('/api/live-end', { method: 'POST', keepalive: true, body: JSON.stringify({ id: LIVE.id }) }).catch(() => { });
}
window.addEventListener('pagehide', liveEnd);

// true: Live handled the turn (spoke, handed over, or was interrupted);
// false: nothing came, use the old path.
async function liveHomeTurn(text) {
  const l = URDU_HINT.test(text) ? 'ur' : languageOf(words(text));
  if (l !== 'neutral') conv.lang = l;                 // for the fixed sentences that follow (forms, complaints)
  LIVE.ctl?.abort();                                  // the last answer's stream, if still coming: not wanted now
  const ctl = LIVE.ctl = new AbortController(), gen = speechGen, turn = conv.turnId, t0 = performance.now();
  const r = await fetch('/api/live-turn', { method: 'POST', signal: ctl.signal,
    body: JSON.stringify({ id: LIVE.id, text, lastSaid: conv.lastSaid, lookup: needsKnowledge(text),
      ...(KIOSK ? { where: 'branch', screen: window.ayKiosk?.screenFacts(text) || '' } : {}) }) });
  if (!r.ok) { console.warn('[ayesha] live: ' + ((await r.json().catch(() => ({}))).error || r.status)); return false; }
  if (gen !== speechGen || conv.hushed || turn !== conv.turnId) { ctl.abort(); return true; }   // the customer took over meanwhile
  // Shaped like a voiceFor() entry, so a false stop can carry on from it (carryOn).
  const entry = { chunks: [], listeners: new Set(), samples: 0, finished: false };
  let finish; entry.done = new Promise(res => { finish = res; });
  let lead = !speaking(), skipped = 0, started = false, pre = [], preN = 0, b = null, said = '', call = null, got = false;
  // Live sends its voice about as fast as it is spoken: without the avatar
  // (which holds her voice until its lips start anyway) 0.3 s is kept in hand
  // first, so playback never catches up and stalls mid-word.
  const feed = pcm => {
    if (gen !== speechGen || conv.hushed) return;
    if (lead) {
      const t = trimLead(pcm);
      skipped += pcm.length - (t ? t.length : 0);
      clip.base = skipped / 24000;
      if (!t) return;
      pcm = t; lead = false;
    }
    if (!started) {
      pre.push(pcm); preN += pcm.length;
      if (!bey.active && preN < 24000 * 0.3) return;
      started = true; pcm = null;
      pre.forEach(play); pre = [];
    }
    if (pcm) play(pcm);
  };
  const onLine = o => {
    got = true;
    if (o.call) { call = o; return; }
    if (o.t) {
      said += o.t;
      if (gen !== speechGen || conv.hushed) return;
      if (!b) b = bubble('ay-agent', clean(said));
      else { b.textContent = clean(said); ui.chat.scrollTop = ui.chat.scrollHeight; }
      if (clip?.entry === entry) clip.text = said;
    }
    if (o.a) {
      const bin = atob(o.a), bytes = new Uint8Array(bin.length - (bin.length % 2));
      for (let i = 0; i < bytes.length; i++) bytes[i] = bin.charCodeAt(i);
      const pcm = new Int16Array(bytes.buffer);
      if (!entry.samples) {
        console.debug(`[timing] live first audio ${Math.round(performance.now() - t0)} ms after asking`);
        if (gen === speechGen && !conv.hushed) {
          if (bey.ready && !bey.active) faceOn();     // the video is ready: it speaks from this answer on
          clip = { text: said, entry, gen, at: null, base: 0 };
        }
      }
      entry.chunks.push(pcm);
      entry.samples += pcm.length;
      entry.listeners.forEach(fn => fn(pcm));         // a carryOn() after a false stop
      feed(pcm);
    }
  };
  // Read in the background: if the customer interrupts her, the turn ends at
  // once (they have the floor) while the rest still arrives, so a false stop
  // can carry on to the end of her answer. The next turn cuts it off.
  const cancelled = speechCancelled;
  const pump = (async () => {
    try {
      const reader = r.body.getReader(), dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (value) buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n')) >= 0) { const s = buf.slice(0, i); buf = buf.slice(i + 1); if (s.trim()) onLine(JSON.parse(s)); }
        if (done) break;
      }
    } catch (e) { if (!got) throw e; }                // cut short after it started: what came is what she says
    finally {
      entry.finished = true;
      entry.listeners.forEach(fn => fn(null));
      finish();
    }
  })();
  if (await Promise.race([pump.then(() => false), cancelled.then(() => true)])) { pump.catch(() => { }); return true; }
  if (!started && pre.length && gen === speechGen && !conv.hushed) pre.forEach(play);   // a very short answer
  if (gen === speechGen && bey.active && entry.samples) { beyFlush(); sentenceEnded(); }
  if (said.trim()) conv.lastSaid = conv.lastQuestion = clean(said);
  if (call && gen === speechGen && !conv.hushed) {
    const a = call.args || {};
    if (call.call === 'open_account') {
      await applyFor(ACCOUNT_IDS.includes(a.account) ? a.account : 'asaan');
      await askChoice(T().openingForm);
    } else await startCase(call.call === 'apply_card' ? 'card' : call.call, text, call.call === 'complaint' && !!a.urgent);
    return true;
  }
  return got || gen !== speechGen || conv.hushed;
}

async function homeTurn(text) {
  if (voiced() && LIVE.fails < 3 && await LIVE.on) {
    try { if (await liveHomeTurn(text)) { LIVE.fails = 0; return; } }
    catch (e) { if (e.name === 'AbortError') return; console.warn('[ayesha] live failed, old path for this turn', e); }
    if (++LIVE.fails >= 3) console.warn('[ayesha] live failed 3 times: this call stays on the old path');
    if (conv.hushed) return;
  }
  // The server searches the knowledge base (when the words may be a question)
  // and streams the answer (language, intent, ..., reply, in that order): an
  // answer to a question is spoken sentence by sentence as it is written.
  // While the search and the model run, she says a short saved "one moment".
  const lookup = needsKnowledge(text) ? { question: text, context: conv.lastSaid } : undefined;
  const prompt = [...(lookup ? [] : ['UBL KNOWLEDGE: (nothing found)']), `AYESHA JUST SAID: "${conv.lastSaid}"`, `CUSTOMER SAID: "${text}"`].join('\n\n');
  const holding = lookup ? sayHoldOn(text) : null;
  const t0 = performance.now();
  const r = await fetch('/api/understand-stream', { method: 'POST', body: JSON.stringify({ system: HOME_SYSTEM, prompt, schema: HOME_SCHEMA, lookup }) });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'understand failed');
  const reader = r.body.getReader(), dec = new TextDecoder();
  let raw = '', intent = null, live = null;
  for (;;) {
    const { done, value } = await reader.read();
    if (value) raw += dec.decode(value, { stream: true });
    if (!intent) {
      const lang = jsonField(raw, 'language');
      intent = jsonField(raw, 'intent');
      if (intent && (lang === 'en' || lang === 'ur')) conv.lang = lang;   // before her voice is asked for
    }
    if (intent === 'question' || intent === 'other') {
      const reply = partialString(raw, 'reply');
      if (reply && reply.text.trim()) {
        if (!live) { live = liveSay(holding); console.debug(`[timing] reply starts ${Math.round(performance.now() - t0)} ms after asking`); }
        live.update(reply.text, reply.done || done);
      }
    }
    if (done) break;
  }
  const j = JSON.parse(raw || '{}');
  if (j.language === 'en' || j.language === 'ur') conv.lang = j.language;
  if (live) {
    live.update(j.reply || '', true);
    conv.lastSaid = conv.lastQuestion = (j.reply || '').trim();
    return live.finished();
  }
  if (holding) await holding;
  if (j.intent === 'open_account') {
    await applyFor(ACCOUNT_IDS.includes(j.account) ? j.account : 'asaan');
    return askChoice(T().openingForm);
  }
  if (j.intent === 'complaint' || j.intent === 'callback' || j.intent === 'apply_card') return startCase(j.intent === 'apply_card' ? 'card' : j.intent, text, j.intent === 'complaint' && !!j.urgent);
  return talk(j.reply || T().homeHelp);
}

/* ===== Home page: complaints and callback requests (saved via /api/case) ===== */
// The customer asks to complain or to be called back; Ayesha takes the details
// one question at a time (or several at once), reads them back, and submits.
// A card in the panel shows what she has noted; it can also be typed into.
const CASE_CATS = ['card', 'account', 'digital', 'transfer', 'branch', 'charges', 'other'];
const CALL_TIMES = ['now', 'morning', 'afternoon', 'evening'];
const CARD_TYPES = ['debit_silver', 'debit_gold', 'debit_platinum', 'credit'];
const CASE_FIELDS = { complaint: ['name', 'mobile', 'cnic4', 'category', 'details'], callback: ['name', 'mobile', 'details', 'callTime'], card: ['name', 'mobile', 'cnic4', 'cardType', 'city'] };
const CASE_TEXT = {
  en: {
    startComplaint: "I'm sorry about the trouble. I'll register your complaint, and our team will call you back.",
    startCallback: "Sure, I'll arrange a call from our helpline team.",
    startCard: "Sure, I'll take your card application, and our team will call you to complete it.",
    urgent: "If your card is lost or stolen, or you see a transaction you didn't make, please call the UBL helpline right away on 1 1 1, 8 2 5, 8 8 8 to block your card. I'll also register it for you.",
    q: {
      name: 'May I have your full name, please?',
      mobile: 'What is your mobile number, so our team can call you?',
      cnic4: 'What are the last four digits of your CNIC? You can also say skip.',
      category: 'What is it about: your card, your account, the app or internet banking, a transfer or remittance, a branch, charges, or something else?',
      details: 'Please tell me briefly what happened.',
      topic: 'What would you like to talk to them about?',
      callTime: 'When is the best time to call you: now, in the morning, afternoon or evening?',
      cardType: 'Which card would you like: a UBL Silver, Gold or Platinum debit card, or a UBL credit card?',
      city: 'Which city do you live in?'
    },
    badMobile: "That doesn't look like a complete mobile number. Please say all eleven digits, starting with zero three.",
    badCnic4: 'Please say just the last four digits of your CNIC, or say skip.',
    confirmQ: 'Is that correct? Shall I submit it?',
    preview: "I have taken your details. Please have a look at the form, in case I missed anything, or shall I submit it?",
    selfDone: "Thank you. Please have a look at the form, in case anything is missing, or shall I submit it?",
    readName: n => `${n}, spelled ${n.split(/\s+/).map(spellWord).join(', ')}. Is that correct?`,
    readMobile: m => `Your mobile number is ${spellDigits(m)}. Is that correct?`,
    readCnic4: c => `The last four digits of your CNIC are ${spellDigits(c)}. Is that correct?`,
    readCity: c => `Your city is ${c}. Is that correct?`,
    again: { name: 'Sorry about that. Please say your full name again, or spell it letter by letter.', mobile: 'Sorry about that. Please say your mobile number again, one digit at a time.', cnic4: 'Sorry about that. Please say the last four digits of your CNIC again.', city: 'Sorry about that. Which city do you live in?' },
    changeWhat: 'Sure, what would you like to change?',
    cancelled: "No problem, I haven't submitted anything. Is there anything else I can help you with?",
    submitFailed: 'Sorry, I could not submit it just now. Please try again in a moment, or call the helpline on 1 1 1, 8 2 5, 8 8 8.',
    cats: { card: 'your card', account: 'your account', digital: 'the app or internet banking', transfer: 'a transfer or remittance', branch: 'a branch', charges: 'charges', other: 'another matter' },
    times: { now: 'as soon as possible', morning: 'in the morning', afternoon: 'in the afternoon', evening: 'in the evening' },
    cards: { debit_silver: 'UBL Silver debit card', debit_gold: 'UBL Gold debit card', debit_platinum: 'UBL Platinum debit card', credit: 'UBL credit card' },
    gotMobile: m => `Thank you, I have ${m}.`,
    summary: c => c.kind === 'card'
      ? `Let me read it back. A ${CT().cards[c.cardType]} for ${c.name}, mobile ${spellDigits(c.mobile)}${c.cnic4 ? ', CNIC ending ' + spellDigits(c.cnic4) : ''}, in ${c.city}.`
      : c.kind === 'complaint'
      ? `Let me read it back. A complaint about ${CT().cats[c.category]}, from ${c.name}, mobile ${spellDigits(c.mobile)}${c.cnic4 ? ', CNIC ending ' + spellDigits(c.cnic4) : ''}. ${endDot(c.details)}`
      : `Let me read it back. A call for ${c.name} on ${spellDigits(c.mobile)}, ${CT().times[c.callTime]}, about ${endDot(c.details).replace(/^./, ch => ch.toLowerCase())}`,
    done: (c, ref) => c.kind === 'card'
      ? `Your card application is noted. Your reference number is ${spellRef(ref)}. Our team will call you on ${spellDigits(c.mobile)} to complete it. Is there anything else I can help you with?`
      : c.kind === 'complaint'
      ? `Your complaint is registered. Your reference number is ${spellRef(ref)}. Our team will call you on ${spellDigits(c.mobile)}. Is there anything else I can help you with?`
      : `Done. Our helpline team will call you ${CT().times[c.callTime]} on ${spellDigits(c.mobile)}. Your reference number is ${spellRef(ref)}. Is there anything else I can help you with?`
  },
  ur: {
    startComplaint: 'Mujhe afsos hai ke aap ko pareshani hui. Main aap ki complaint darj kar leti hoon, aur hamari team aap ko call karegi.',
    startCallback: 'Zaroor, main hamari helpline team se aap ko call karwa deti hoon.',
    startCard: 'Zaroor, main aap ki card application le leti hoon, aur hamari team aap ko call kar ke isay mukammal karegi.',
    urgent: 'Agar aap ka card gum ya chori ho gaya hai, ya koi aisi transaction hui hai jo aap ne nahi ki, to abhi UBL helpline 1 1 1, 8 2 5, 8 8 8 par call kar ke apna card block karwayein. Main bhi aap ki complaint darj kar rahi hoon.',
    q: {
      name: 'Apna poora naam bata dein, please.',
      mobile: 'Aap ka mobile number kya hai, taake hamari team aap ko call kar sake?',
      cnic4: 'Apne CNIC ke aakhri chaar hindse bata dein. Aap skip bhi keh sakte hain.',
      category: 'Yeh kis baare mein hai: card, account, app ya internet banking, transfer ya remittance, branch, charges, ya kuch aur?',
      details: 'Mukhtasar bata dein ke kya hua.',
      topic: 'Aap kis baare mein baat karna chahte hain?',
      callTime: 'Aap ko kis waqt call karna behtar hoga: abhi, subah, dopahar ya shaam?',
      cardType: 'Aap kaun sa card lena chahenge: UBL Silver, Gold ya Platinum debit card, ya UBL credit card?',
      city: 'Aap kis shehar mein rehte hain?'
    },
    badMobile: 'Yeh poora mobile number nahi lag raha. Zero teen se shuru kar ke gyarah hindse bata dein.',
    badCnic4: 'Sirf CNIC ke aakhri chaar hindse bata dein, ya skip keh dein.',
    confirmQ: 'Kya yeh sahi hai? Main submit kar doon?',
    preview: 'Main ne aap ki details le li hain. Meharbani kar ke form dekh lein, agar main ne kuch miss kiya ho to bata dein, ya main submit kar doon?',
    selfDone: 'Shukriya. Meharbani kar ke form dekh lein, agar kuch reh gaya ho to bata dein, ya main submit kar doon?',
    readName: n => `${n}, spelling ${n.split(/\s+/).map(spellWord).join(', ')}. Kya yeh sahi hai?`,
    readMobile: m => `Aap ka mobile number hai ${spellDigits(m)}. Kya yeh sahi hai?`,
    readCnic4: c => `Aap ke CNIC ke aakhri chaar hindse hain ${spellDigits(c)}. Kya yeh sahi hai?`,
    readCity: c => `Aap ka shehar ${c} hai. Kya yeh sahi hai?`,
    again: { name: 'Maazrat. Apna poora naam dobara bata dein, ya ek ek harf kar ke spelling bata dein.', mobile: 'Maazrat. Apna mobile number dobara bata dein, ek ek hindsa kar ke.', cnic4: 'Maazrat. CNIC ke aakhri chaar hindse dobara bata dein.', city: 'Maazrat. Aap kis shehar mein rehte hain?' },
    changeWhat: 'Zaroor, kya tabdeel karna hai?',
    cancelled: 'Koi baat nahi, main ne kuch submit nahi kiya. Main aur kis tarah aap ki madad kar sakti hoon?',
    submitFailed: 'Maazrat, abhi submit nahi ho saka. Thori der baad dobara koshish karein, ya helpline 1 1 1, 8 2 5, 8 8 8 par call karein.',
    cats: { card: 'card', account: 'account', digital: 'app ya internet banking', transfer: 'transfer ya remittance', branch: 'branch', charges: 'charges', other: 'kisi aur maamle' },
    times: { now: 'jald az jald', morning: 'subah', afternoon: 'dopahar', evening: 'shaam' },
    cards: { debit_silver: 'UBL Silver debit card', debit_gold: 'UBL Gold debit card', debit_platinum: 'UBL Platinum debit card', credit: 'UBL credit card' },
    gotMobile: m => `Shukriya, aap ka number ${m} hai.`,
    summary: c => c.kind === 'card'
      ? `Main dohra deti hoon. ${c.name} ke liye ${CT().cards[c.cardType]}, mobile ${spellDigits(c.mobile)}${c.cnic4 ? ', CNIC ke aakhri hindse ' + spellDigits(c.cnic4) : ''}, shehar ${c.city}.`
      : c.kind === 'complaint'
      ? `Main dohra deti hoon. ${cap(CT().cats[c.category])} ke baare mein complaint, ${c.name} ki taraf se, mobile ${spellDigits(c.mobile)}${c.cnic4 ? ', CNIC ke aakhri hindse ' + spellDigits(c.cnic4) : ''}. ${endDot(c.details)}`
      : `Main dohra deti hoon. ${c.name} ke liye call, number ${spellDigits(c.mobile)}, ${CT().times[c.callTime]}, is baare mein: ${endDot(c.details)}`,
    done: (c, ref) => c.kind === 'card'
      ? `Aap ki card application note ho gayi hai. Aap ka reference number ${spellRef(ref)} hai. Hamari team aap ko ${spellDigits(c.mobile)} par call kar ke isay mukammal karegi. Aur koi madad chahiye?`
      : c.kind === 'complaint'
      ? `Aap ki complaint darj ho gayi hai. Aap ka reference number ${spellRef(ref)} hai. Hamari team aap ko ${spellDigits(c.mobile)} par call karegi. Aur koi madad chahiye?`
      : `Ho gaya. Hamari helpline team aap ko ${CT().times[c.callTime]} ${spellDigits(c.mobile)} par call karegi. Aap ka reference number ${spellRef(ref)} hai. Aur koi madad chahiye?`
  }
};
const CT = () => CASE_TEXT[conv.lang] || CASE_TEXT.en;
const endDot = t => /[.!?]$/.test(t) ? t : t + '.';
const cap = t => t.charAt(0).toUpperCase() + t.slice(1);
const caseFixed = lang => {
  const t = CASE_TEXT[lang];
  const f = TEXT[lang];
  return [t.startComplaint, t.startCallback, t.startCard, t.urgent, ...Object.values(t.q), t.badMobile, t.badCnic4, t.confirmQ, t.changeWhat, t.cancelled, t.submitFailed,
    t.preview, t.selfDone, ...Object.values(t.again),
    ...[t.startComplaint, t.startCallback, t.startCard].map(x => spoken([x, f.chooseFill]))];
};
// Numbers are read one digit at a time, in groups: "0 3 0 0, 1 2 3, 4 5 6 7".
const spellDigits = d => {
  const s = String(d), groups = s.length === 11 ? [s.slice(0, 4), s.slice(4, 7), s.slice(7)] : [s];
  return groups.map(g => g.split('').join(' ')).join(', ');
};
const spellRef = ref => ref.split('-').map(p => p.split('').join(' ')).join(', ');

const CASE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    action: { type: 'STRING', enum: ['provide', 'yes', 'no', 'change', 'cancel', 'skip', 'repeat', 'question', 'fill', 'self'] },
    name: { type: 'STRING' },
    mobile: { type: 'STRING' },
    cnic4: { type: 'STRING' },
    category: { type: 'STRING', enum: [...CASE_CATS, 'none'] },
    details: { type: 'STRING' },
    callTime: { type: 'STRING', enum: [...CALL_TIMES, 'none'] },
    cardType: { type: 'STRING', enum: [...CARD_TYPES, 'none'] },
    city: { type: 'STRING' },
    reply: { type: 'STRING' },
    language: { type: 'STRING', enum: ['en', 'ur', 'neutral'] }
  },
  required: ['action', 'language']
};
const CASE_SYSTEM = `You are Ayesha, UBL's (United Bank Limited, Pakistan) digital assistant, taking down a customer's complaint, callback request or card application by voice. The customer speaks English or Urdu (often Roman Urdu, sometimes in Hindi/Devanagari script) and there may be speech-recognition errors. Return JSON only. Only fill a field with what the customer said in THIS turn; leave it empty (or "none") otherwise. Never invent details.
Fields:
- name: the customer's full name, properly capitalised, when they give it (an answer like "Ali Raza" to the name question is a name). If they spell it letter by letter ("A L I, R A Z A"), join the letters exactly as spelled ("Ali Raza").
- mobile: their Pakistani mobile number as digits only. Convert spoken numbers in English or Urdu to digits (zero/sifar=0, ek=1, do=2, teen=3, chaar=4, paanch=5, chhe=6, saat=7, aath=8, nau=9, "double five"=55, "teen sau"=300). Keep every digit they said, in order.
- cnic4: the last four digits of their CNIC. If they say the whole CNIC, return only its last four digits.
- category: card (debit/credit card, ATM, lost or stolen card), account (account opening, balance, statement, blocked or frozen account), digital (UBL Digital app, internet banking, login, OTP), transfer (fund transfer, IBFT, Raast, remittance, bill payment), branch (branch staff or service), charges (fees, deductions, charged twice), other; "none" if not clear.
- details: what the complaint or call is about, as one or two clear sentences in the customer's language (Roman Urdu if they speak Urdu), keeping all their facts (amounts, dates, places). When EXISTING DETAILS are given and the customer adds to them, return the combined text. Not names or phone numbers. Only the actual problem or topic: a bare request to complain or to be called ("complaint karni hai", "can someone call me", "I want to talk to someone") is NOT a detail: leave details empty then.
- cardType (card applications): debit_silver, debit_gold, debit_platinum (UBL Silver / Gold / Platinum debit card), credit (any UBL credit card); "none" if not said.
- city: the city they live in, properly capitalised (e.g. Karachi, Lahore), when they say it.
- callTime: now (abhi, jaldi), morning (subah), afternoon (dopahar), evening (shaam); "none" if not said.
action:
- "provide": they give any of the information above.
- "yes": they confirm or agree (haan, ji, jee, theek hai, sahi, bilkul, yes, correct, submit kar dein).
- "no": they say it is wrong but not what to change.
- "change": they correct something; also fill the corrected field.
- "cancel": they no longer want to go on (cancel, rehne dein, nahi karni, chhorein).
- "skip": they want to skip the question (skip, nahi batana, pata nahi).
- "repeat": they want the question again or didn't hear.
- "question": they ask something else. reply = a short answer (1-2 sentences) in their language; for account fees or rates say they are in UBL's Schedule of Charges.
- "fill": they want Ayesha to fill in the form for them / help them (fill it for me, aap bhar dein, aap hi bhar do, help me fill, madad karein). When STAGE says she asked who fills the form, a plain yes also means "fill".
- "self": they will type the details on the screen themselves (I'll fill it myself, main khud bhar loonga/loongi, let me type).
language: "ur" for Urdu/Roman Urdu, "en" for English, "neutral" if unclear. Never ask for PINs, passwords, OTPs or full card numbers.`;

// stage: 'choose' (asked who fills the form), 'self' (the customer types it), 'collect',
// 'check' (reading back a name / number for a yes or no), 'confirm' (preview: submit?), 'sending', 'done'.
const caseFlow = { on: false, kind: '', stage: '', urgent: false, asked: null, data: {}, skipped: new Set(), ref: '', checks: [], checked: {} };
// Read back letter by letter / digit by digit, and only go on once the customer says it is right.
const CASE_CHECK = ['name', 'mobile', 'cnic4', 'city'];
const caseReadBack = k => { const v = caseFlow.data[k]; return k === 'name' ? CT().readName(v) : k === 'mobile' ? CT().readMobile(v) : k === 'cnic4' ? CT().readCnic4(v) : CT().readCity(v); };
const caseMissing = () => CASE_FIELDS[caseFlow.kind].find(k => !caseFlow.data[k] && !caseFlow.skipped.has(k));
const normMobile = v => { let d = String(v || '').replace(/\D/g, ''); if (/^923\d{9}$/.test(d)) d = '0' + d.slice(2); if (/^3\d{9}$/.test(d)) d = '0' + d; return d; };

// Put what the customer gave into the request; returns problems ('mobile', 'cnic4').
function caseApply(j) {
  const d = caseFlow.data, bad = [];
  const val = k => (typeof j[k] === 'string' && j[k].trim() && j[k] !== 'none') ? j[k].trim() : '';
  if (val('name')) d.name = val('name').replace(/\s+/g, ' ').slice(0, 80);
  if (val('mobile')) { const m = normMobile(val('mobile')); if (/^03\d{9}$/.test(m)) d.mobile = m; else { d.mobile = ''; bad.push('mobile'); } }
  if (val('cnic4')) { const c = val('cnic4').replace(/\D/g, ''); if (c.length >= 4) { d.cnic4 = c.slice(-4); caseFlow.skipped.delete('cnic4'); } else bad.push('cnic4'); }
  if (CASE_CATS.includes(j.category)) d.category = j.category;
  if (CALL_TIMES.includes(j.callTime)) d.callTime = j.callTime;
  if (CARD_TYPES.includes(j.cardType)) d.cardType = j.cardType;
  if (val('city')) d.city = val('city').slice(0, 60);
  if (val('details')) d.details = val('details').slice(0, 1500);
  caseCard();
  return bad;
}

async function caseUnderstand(text) {
  const c = caseFlow, d = c.data;
  const prompt = [
    `REQUEST TYPE: ${c.kind === 'complaint' ? 'complaint' : c.kind === 'card' ? 'card application' : 'callback request'}`,
    `NOTED SO FAR: ${JSON.stringify(d)}`,
    d.details ? `EXISTING DETAILS: "${d.details}"` : '',
    `STAGE: ${c.stage === 'confirm' ? 'Ayesha showed the filled form and asked whether to submit it or whether she missed anything'
      : c.stage === 'choose' ? 'Ayesha asked whether she should fill in the form for them or they fill it in themselves'
      : c.stage === 'self' ? 'the customer is filling in the form on screen themselves'
      : c.stage === 'check' ? `Ayesha read back the ${c.checks[0]} and asked if it is correct (yes / no, or the corrected value)`
      : 'collecting details'}`,
    c.asked ? `CURRENT QUESTION is for the field: ${c.asked}` : '',
    `AYESHA JUST SAID: "${conv.lastSaid}"`,
    `CUSTOMER SAID: "${text}"`
  ].filter(Boolean).join('\n');
  const r = await fetch('/api/understand', { method: 'POST', body: JSON.stringify({ system: CASE_SYSTEM, prompt, schema: CASE_SCHEMA }) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || 'understand failed');
  if (j.language === 'en' || j.language === 'ur') conv.lang = j.language;
  return j;
}

// Ask for the next missing detail, or read everything back.
function caseAsk(...prefix) {
  const k = caseMissing();
  caseFlow.asked = k || null;
  caseFlow.stage = k ? 'collect' : 'confirm';
  caseCard();
  if (!k) return talk(...prefix, CT().preview);
  const q = CT().q[k === 'details' && caseFlow.kind === 'callback' ? 'topic' : k];
  return talk(...prefix, q);
}

async function startCase(kind, text, urgent) {
  Object.assign(caseFlow, { on: true, kind, stage: 'collect', urgent, asked: null, data: {}, skipped: new Set(), ref: '', checks: [], checked: {} });
  if (kind !== 'complaint') caseFlow.data.category = 'other';
  if (await openSide(kind)) Web.show();
  caseCard();
  const j = await caseUnderstand(text).catch(() => ({}));
  if (j.action === 'provide' || j.action === 'change') caseApply(j);
  // Every journey starts the same way: she asks whether to fill it in for them.
  caseFlow.stage = 'choose'; caseFlow.asked = null; caseCard();
  if (side.win) Web.pointAt(null);
  return talk(kind === 'complaint' ? CT().startComplaint : kind === 'card' ? CT().startCard : CT().startCallback, urgent ? CT().urgent : '', T().chooseFill);
}

// After new details: read back the ones that must be exactly right, one at a time.
function caseNext(before, ...prefix) {
  const c = caseFlow;
  for (const k of CASE_CHECK) if (c.data[k] && c.data[k] !== before[k] && c.checked[k] !== c.data[k] && !c.checks.includes(k)) c.checks.push(k);
  c.checks = c.checks.filter(k => c.data[k] && c.checked[k] !== c.data[k]);
  if (c.checks.length) {
    c.stage = 'check'; c.asked = c.checks[0]; caseCard();
    return talk(...prefix, caseReadBack(c.checks[0]));
  }
  return caseAsk(...prefix);
}

async function caseTurn(text) {
  const c = caseFlow;
  const j = await caseUnderstand(text);
  if (j.action === 'cancel') return caseCancel();
  if (c.stage === 'choose') {
    if (j.action === 'self') return caseSelf();
    if (j.action === 'question') return talk(j.reply, T().chooseFill);
    if (j.action === 'repeat') return talk(T().chooseFill);
    if (j.action === 'fill' || j.action === 'yes') { c.stage = 'collect'; return caseNext({}, T().fillForYou); }
    if (j.action === 'provide' || j.action === 'change') { c.stage = 'collect'; const before = { ...c.data }; caseApply(j); return caseNext(before); }
    return talk(T().didntCatch, T().chooseFill);
  }
  if (c.stage === 'self') {
    if (j.action === 'question') return talk(j.reply);
    if (j.action === 'fill' || j.action === 'yes') { c.stage = 'collect'; return caseNext({}, T().resume); }
    if (j.action === 'provide' || j.action === 'change') { c.stage = 'collect'; const before = { ...c.data }; caseApply(j); return caseNext(before); }
    return;                                             // they are typing: stay quiet
  }
  if (j.action === 'repeat') return c.stage === 'check' ? talk(caseReadBack(c.checks[0])) : caseAsk();
  if (j.action === 'question') return c.stage === 'check' ? talk(j.reply, caseReadBack(c.checks[0])) : caseAsk(j.reply);
  if (j.action === 'skip' && c.asked === 'cnic4' && c.stage !== 'check') { c.skipped.add('cnic4'); return caseAsk(); }
  const before = { ...c.data };
  const bad = caseApply(j);
  if (bad.includes('mobile')) { c.checks = c.checks.filter(k => k !== 'mobile'); c.asked = 'mobile'; c.stage = 'collect'; caseCard(); return talk(CT().badMobile); }
  if (bad.includes('cnic4') && c.asked === 'cnic4') { c.checks = c.checks.filter(k => k !== 'cnic4'); c.stage = 'collect'; caseCard(); return talk(CT().badCnic4); }
  const changed = JSON.stringify(c.data) !== JSON.stringify(before);
  if (c.stage === 'check') {
    const k = c.checks[0];
    if (changed) return caseNext(before);               // a corrected value: read that back
    if (j.action === 'yes') { c.checked[k] = c.data[k]; c.checks.shift(); return caseNext(before); }
    // Wrong, and no new value yet: clear it and ask again.
    c.checks.shift(); delete c.data[k]; delete c.checked[k];
    c.stage = 'collect'; c.asked = k; caseCard();
    return talk(CT().again[k]);
  }
  if (c.stage === 'confirm') {
    if (j.action === 'yes' && !changed) return caseSubmit();
    if (!changed) return talk(CT().changeWhat);
    return caseNext(before);                            // corrected: check it, then preview again
  }
  if (!changed && j.action !== 'provide') return caseAsk();
  return caseNext(before);
}

// The customer fills the form on screen; she stands by and, once every box is
// filled, asks them to look it over before submitting.
async function caseSelf() {
  const c = caseFlow;
  c.stage = 'self'; c.asked = null; c.checks = []; caseCard();
  Web.hide();
  return talk(T().selfFill);
}
let selfTimer = 0;
function selfFilled() {
  clearTimeout(selfTimer);
  if (caseFlow.stage !== 'self' || caseMissing()) return;
  selfTimer = setTimeout(() => {
    if (caseFlow.stage !== 'self' || caseMissing() || !conv.active) return;
    if (conv.busy) return selfFilled();
    conv.busy = true;
    caseFlow.stage = 'confirm'; caseFlow.asked = null; caseCard();
    talk(CT().selfDone).finally(async () => { await doneSpeaking(); becomeFree(); });
  }, 2500);
}

async function caseSubmit() {
  const c = caseFlow;
  if (c.stage === 'sending' || caseMissing()) return;
  c.stage = 'sending'; caseCard();
  try {
    const r = await fetch('/api/case', { method: 'POST', body: JSON.stringify({ kind: c.kind, urgent: c.urgent, lang: conv.lang, ...c.data }) });
    const j = await r.json();
    if (!r.ok || !j.ref) throw new Error(j.error || 'case ' + r.status);
    c.ref = j.ref; c.stage = 'done'; c.on = false; c.asked = null; caseCard();
    return talk(CT().done({ kind: c.kind, ...c.data }, j.ref));
  } catch (e) {
    console.warn('[ayesha] case submit failed:', e.message);
    c.stage = 'confirm'; caseCard();
    return talk(CT().submitFailed);
  }
}

function caseCancel() {
  Object.assign(caseFlow, { on: false, stage: '', asked: null });
  caseCard();
  closeSide();
  return talk(CT().cancelled);
}

// The card: what she has noted, editable by hand; Submit / Cancel.
const CASE_LABELS = { name: 'Full name', mobile: 'Mobile number', cnic4: 'CNIC last 4', category: 'About', details: 'Details', callTime: 'Best time to call', cardType: 'Card', city: 'City' };
const CASE_TITLES = { complaint: 'Register a complaint', callback: 'Request a callback', card: 'Apply for a card' };
const CASE_DONE = { complaint: 'Complaint registered', callback: 'Callback requested', card: 'Card application received' };
const CASE_OPTS = {
  category: { card: 'Card', account: 'Account', digital: 'App / internet banking', transfer: 'Transfer / remittance', branch: 'Branch', charges: 'Charges', other: 'Other' },
  callTime: { now: 'As soon as possible', morning: 'Morning', afternoon: 'Afternoon', evening: 'Evening' },
  cardType: { debit_silver: 'UBL Silver debit card', debit_gold: 'UBL Gold debit card', debit_platinum: 'UBL Platinum debit card', credit: 'UBL credit card' }
};
let sideFill = Promise.resolve();
function caseCard() {
  const onSide = !!side.win && side.kind === caseFlow.kind;
  const panelEl = $('ayCase');
  if (onSide) { panelEl.hidden = true; panelEl.innerHTML = ''; panelEl.dataset.kind = ''; }
  const el = onSide ? side.win.document.getElementById('sfCase') : panelEl, c = caseFlow;
  if (!el) return;
  if (!c.on && c.stage !== 'done') { el.hidden = !onSide; if (!onSide) { el.innerHTML = ''; el.dataset.kind = ''; } return; }
  el.hidden = false;
  if (c.stage === 'done') {
    el.dataset.kind = '';
    el.innerHTML = `<div class="ay-case-head">${CASE_DONE[c.kind]} ✓</div>
      <div class="ay-case-ref">Reference <b>${c.ref}</b></div><div class="ay-case-hint">We will call you on ${c.data.mobile}.</div>
      <div class="ay-case-btns"><button type="button" class="ay-case-close">Close</button></div>`;
    el.querySelector('.ay-case-close').onclick = () => { c.stage = ''; caseCard(); closeSide(); };
    if (onSide) Web.hide();
    return;
  }
  if (el.dataset.kind !== c.kind) {                    // build once per request; later only values change
    el.dataset.kind = c.kind;
    caseCard.pointed = null;
    el.innerHTML = `<div class="ay-case-head">${CASE_TITLES[c.kind]}${c.urgent ? ' <span class="ay-case-urgent">Urgent: call 111-825-888 to block your card</span>' : ''}</div>`
      + (onSide ? `<p class="sf-sub">${c.kind === 'card' ? 'Tell Ayesha your details, or type them here. Our team will call you to complete the application.' : 'Tell Ayesha your details, or type them here. Our team will call you back.'}</p>` : '')
      + CASE_FIELDS[c.kind].map(k => {
        const label = k === 'details' && c.kind === 'callback' ? 'Topic' : CASE_LABELS[k];
        const input = CASE_OPTS[k]
          ? `<select data-k="${k}"><option value="">Choose…</option>${Object.entries(CASE_OPTS[k]).map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select>`
          : k === 'details' ? `<textarea data-k="${k}" rows="2"></textarea>`
          : `<input data-k="${k}" ${k === 'mobile' ? 'inputmode="numeric" placeholder="03XXXXXXXXX"' : k === 'cnic4' ? 'inputmode="numeric" maxlength="4" placeholder="Optional"' : ''}>`;
        return `<label class="ay-case-row" data-row="${k}"><span>${label}</span>${input}</label>`;
      }).join('')
      + `<div class="ay-case-check" hidden>Please check your details. Tell Ayesha if anything is missing or wrong, or press Submit.</div>`
      + `<div class="ay-case-btns"><button type="button" class="ay-case-cancel">Cancel</button><button type="button" class="ay-case-submit">Submit</button></div>`;
    el.querySelectorAll('[data-k]').forEach(inp => inp.addEventListener('change', () => {
      const k = inp.dataset.k, v = inp.value.trim();
      if (k === 'mobile') { const m = normMobile(v); c.data.mobile = /^03\d{9}$/.test(m) ? m : ''; inp.classList.toggle('bad', !!v && !c.data.mobile); }
      else if (k === 'cnic4') { c.data.cnic4 = /^\d{4}$/.test(v) ? v : ''; if (!v) c.skipped.add('cnic4'); }
      else c.data[k] = v;
      if (inp.isConnected && !inp.dataset.filling && c.stage === 'self') c.checked[k] = c.data[k];   // typed by the customer: seen by them
      caseCard();
      selfFilled();
    }));
    el.querySelector('.ay-case-cancel').onclick = () => { if (!conv.busy) { conv.busy = true; caseCancel().finally(async () => { await doneSpeaking(); becomeFree(); }); } };
    el.querySelector('.ay-case-submit').onclick = () => { if (!conv.busy) { conv.busy = true; caseSubmit().finally(async () => { await doneSpeaking(); becomeFree(); }); } };
  }
  el.querySelectorAll('[data-k]').forEach(inp => {
    const k = inp.dataset.k;
    const want = c.data[k] || '';
    if (onSide && want && inp.value !== want && inp.dataset.filling !== want && el.ownerDocument.activeElement !== inp) {
      inp.dataset.filling = want;                     // her cursor types it in, one box at a time
      sideFill = sideFill.then(() => inp.isConnected && Web.fillBox(inp, want)).catch(() => { }).finally(() => { delete inp.dataset.filling; });
    } else if (!inp.dataset.filling && el.ownerDocument.activeElement !== inp && !inp.classList.contains('bad')) inp.value = want;
    inp.closest('.ay-case-row').classList.toggle('asking', c.asked === k);
    if (onSide && c.asked === k && caseCard.pointed !== k) {   // her cursor goes to the box she is asking about
      caseCard.pointed = k;
      const row = inp.closest('.ay-case-row');
      sideFill = sideFill.then(() => row.isConnected && Web.pointAt(row)).catch(() => { });
    }
  });
  if (onSide && !c.asked && caseCard.pointed) {            // reading it back: no box is being asked about
    caseCard.pointed = null;
    sideFill = sideFill.then(() => Web.pointAt(null)).catch(() => { });
  }
  el.querySelector('.ay-case-check').hidden = c.stage !== 'confirm';
  el.classList.toggle('ay-case-preview', c.stage === 'confirm');
  el.querySelector('.ay-case-submit').disabled = !!caseMissing() || c.stage === 'sending';
  el.querySelector('.ay-case-submit').textContent = c.stage === 'sending' ? 'Submitting…' : 'Submit';
}

// Swap the home page for the account form, in place: same document, so the
// panel, mic, audio and avatar session stay connected.
let formOpen = !HOME;
let formSide = false;

// She opens an account the way a person does: her cursor goes to the account's
// card in the "Select Account" list (paging the list with its arrows if the card
// is out of view), and clicks its "Apply Now" button. Only where there is no
// such page to click (inside the UBL chat widget) is the form opened beside it.
async function applyFor(account) {
  if (formOpen) return;
  const card = HOME && document.querySelector(`.acct-card[data-id="${account}"]`);
  const apply = card?.querySelector('a.btn-primary[href*="form.html"]');
  if (!apply) return enterForm(`form.html?account-type=${account}`);
  Web.show();
  const box = card.parentElement.parentElement;          // the window the cards slide through
  const inView = () => { const c = card.getBoundingClientRect(), b = box.getBoundingClientRect(); return c.left >= b.left - 2 && c.right <= b.right + 2; };
  const arrow = document.getElementById('next');
  for (let i = 0; i < 6 && !inView() && arrow; i++) {
    await Web.pressBox(arrow);
    await new Promise(r => setTimeout(r, 450));          // the list slides
  }
  await Web.pressBox(apply);                              // the click opens the form (see the link handler below)
  for (let i = 0; i < 50 && !formOpen; i++) await new Promise(r => setTimeout(r, 100));
  if (!formOpen) await enterForm(apply.getAttribute('href'));   // the click did nothing: open it anyway
  while (formOpening) await new Promise(r => setTimeout(r, 100));
}

// The home page's links to the account form ("Apply for a Bank Account", "Apply
// Now", "Resume", "Track"), clicked by the customer or by Ayesha's cursor while
// a conversation is on: the form opens in this same page, so the call with her
// stays connected. With no conversation they work as plain links.
if (HOME && !EMBED) document.addEventListener('click', e => {
  const a = e.target.closest?.('a[href*="form.html"]');
  if (!a || !conv.active || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
  e.preventDefault();
  enterForm(a.getAttribute('href'));
}, true);

let formOpening = false;
async function enterForm(href) {
  if (formOpen) return;
  const account = new URL(href, location.href).searchParams.get('account-type') || 'asaan';
  if (await openSide('account', `&account-type=${account}`)) { formOpen = true; formSide = true; Web.show(); return; }
  formOpen = true; formOpening = true;
  history.pushState({ ayForm: true }, '', href);
  addEventListener('popstate', () => location.reload());   // browser Back: go to the real home page
  document.title = 'Account Opening Form';
  const css = document.createElement('link');
  css.rel = 'stylesheet'; css.href = 'assets/form.css';
  await new Promise(r => { css.onload = css.onerror = r; document.head.append(css); });
  document.querySelectorAll('.test-banner, .site-header, .subbar, .hero, section.block, .site-footer, .chat-widget').forEach(el => el.remove());
  document.body.classList.add('form-body');
  document.body.insertAdjacentHTML('afterbegin', `
<div class="test-banner">Internal test build — no data is submitted anywhere. For authorized UBL testing only.</div>
<header class="fhead"><div class="container">
  <span class="logo"><span class="oval">UBL</span><span class="tag">where <b>you</b> come first</span></span>
  <div class="applying"><small>You're applying for</small><b id="acctName">Asaan Digital Account</b></div>
  <div class="right"><a href="${EMBED ? 'embed.html' : 'index.html'}" class="close" aria-label="Close"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M6 6l12 12M18 6 6 18"/></svg></a></div>
</div></header>
<div class="stepper"><div class="inner" id="stepper"></div></div>
<main id="screen"></main>`);
  await import('../form.js');                          // the bank's form renders itself into <main>
  await new Promise(r => setTimeout(r, 300));          // let it paint before she reads it
  formOpening = false;
}

async function understand(text) {
  const s = Web.read();
  const context = conv.mode === 'confirm' ? `Ayesha is waiting for a yes/no: is ${conv.pending.label} "${conv.pending.display}" correct?`
    : conv.mode === 'review' ? 'Ayesha read back the section and asked if everything is correct (yes/no).'
    : conv.mode === 'upload' ? 'Ayesha asked them to upload a photo and say when done.'
    : conv.mode === 'choose' ? 'Ayesha asked whether she should fill in the form for them as they talk ("resume") or they would rather enter their details on the screen themselves ("self").'
    : conv.mode === 'standby' ? 'The customer is filling the form by themselves; Ayesha is standing by until they ask for help.' : '';
  const prompt = [
    `CURRENT SCREEN: ${JSON.stringify({ section: s.section, question: s.title, fields: s.fields.map(promptField) })}`,
    `EARLIER ANSWERS: ${JSON.stringify(answered().map(a => ({ key: a.key, label: a.label })))}`,
    `AYESHA JUST SAID: "${conv.lastSaid}"`,
    context,
    `CUSTOMER SAID: "${text}"`
  ].filter(Boolean).join('\n');
  const r = await fetch('/api/understand', { method: 'POST', body: JSON.stringify({ system: NLU_SYSTEM, prompt, schema: NLU_SCHEMA }) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || 'understand failed');
  return j;
}
const promptField = f => ({ key: f.key, label: f.label, kind: f.kind, required: f.required, value: f.value,
  ...(f.options ? { options: f.options } : {}), ...(f.noneOption ? { note: 'may be "none": ' + f.noneOption } : {}) });

/* ============ What Ayesha knows: only what she has seen ============ */
// She works the page like a person (assets/agent/web-agent.js): she reads the
// screen, and keeps her own notes of every field she has seen and its value,
// for section reviews and "I want to change my …".
const notes = new Map();      // key -> { key, label, value, section, si, n }
const SHORT = {               // short names for answers whose question is a whole sentence
  banking: 'Banking Type', debitcard: 'Debit Card', chequebook: 'Cheque Book', branchCity: 'Branch City',
  branchName: 'Branch Name', idFront: 'ID Card (Front)', idBack: 'ID Card (Back)', selfie: 'Live Selfie',
  smsAlerts: 'SMS & Email Alerts', estatement: 'E-Statements'
};
function remember(s = Web.read()) {
  for (const f of s.fields) {
    const old = notes.get(f.key);
    if (old && old.value !== f.value) conv.reviewed.delete(s.section);    // changed: check this section again
    notes.set(f.key, { key: f.key, label: SHORT[f.key] || f.label, value: f.value, section: s.section, si: s.si, n: s.n });
  }
  return s;
}
const answered = () => [...notes.values()].filter(n => n.value);
const fieldNow = key => Web.read().fields.find(f => f.key === key);

// Checking what the customer said before it goes on screen (Ayesha's own rules).
const TYPED = ['text', 'textarea', 'cnic', 'date', 'tel', 'email'];
const normWords = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
function pickOption(options, raw) {
  const v = normWords(raw);
  if (!v) return null;
  return options.find(o => normWords(o) === v) || options.find(o => normWords(o).startsWith(v))
    || options.find(o => normWords(o).includes(v)) || options.find(o => v.includes(normWords(o))) || null;
}
function toDate(raw) {
  const s = String(raw).trim(); let d, m, y, r;
  if ((r = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/))) [, y, m, d] = r;
  else if ((r = s.match(/^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{4})$/))) [, d, m, y] = r;
  else return null;
  const t = new Date(+y, m - 1, +d);
  if (t.getFullYear() !== +y || t.getMonth() !== m - 1 || t.getDate() !== +d) return null;
  return `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`;
}
// -> { value (what to type or click), display, none } or { error }
function checkValue(f, raw) {
  const s = String(raw ?? '').trim();
  const ok = (value, extra) => ({ value, display: value, none: false, ...extra });
  switch (f.kind) {
    case 'upload': return { error: `${f.label} must be uploaded by the customer.` };
    case 'card': case 'choice': case 'select': {
      const o = pickOption(f.options, s);
      return o ? ok(o) : { error: `"${s}" is not an option for ${f.label}.` };
    }
    case 'cnic': {
      const d = s.replace(/\D/g, '');
      return d.length === 13 ? ok(d) : { error: `CNIC must be 13 digits; got ${d.length}.` };
    }
    case 'date': {
      if (f.noneOption && /^(none|no expiry|lifetime)$/i.test(s)) return { value: '', display: 'No expiry', none: true };
      const d = toDate(s);
      return d ? ok(d) : { error: `"${s}" is not a valid date.` };
    }
    case 'tel': {
      let d = s.replace(/\D/g, '');
      if (d.startsWith('92')) d = '0' + d.slice(2);
      return /^03\d{9}$/.test(d) ? ok(d.slice(0, 4) + ' ' + d.slice(4)) : { error: `Mobile number must be 11 digits starting with 03.` };
    }
    case 'email': {
      const e = s.replace(/\s+/g, '').toLowerCase();
      return /^[^@]+@[^@]+\.[^@]+$/.test(e) ? ok(e) : { error: `"${s}" is not a valid email address.` };
    }
    default: return s ? ok(s) : { error: `${f.label} cannot be empty.` };
  }
}

// Put a checked value on screen with her cursor: click the option, tick the
// box, or click into the field and type it key by key.
async function fillField(f, c) {
  Web.show();
  const r = c.none ? await Web.tick(f.key)
    : TYPED.includes(f.kind) ? await Web.type(f.key, c.value)
    : await Web.choose(f.key, c.value);
  remember();
  return r;
}

/* ===================== Conversation controller ===================== */
// mode: 'ask' (waiting for the field on screen), 'confirm' (read-back
// yes/no), 'review' (section summary yes/no), 'upload', 'final'.
// mode 'standby': the customer took over and is filling the form by hand.
const conv = {
  active: false, busy: false, mode: 'ask', pending: null, queue: [], skipped: new Set(),
  lastSaid: '', lastQuestion: '',
  reask: null,      // recipe for the open question (see ask())
  lang: 'en',       // "en" or "ur" (Roman Urdu): follows the language the customer speaks
  askedKey: null,   // the field she is currently asking about
  reviewed: new Set(),   // sections the customer has confirmed
  later: [],        // changes to earlier sections, made from the final review page
  turnId: 0,        // bumped when the customer takes over, to drop in-flight replies
  waiting: null     // a message typed while she was busy
};

// Ask an open question. makeQ builds it in the current language, so when she
// re-asks it later (after a side question) it comes out in the language in use then.
function ask(prefix, makeQ) {
  conv.reask = makeQ;
  const q = makeQ();
  return talk(prefix === ACK ? ackFor(q) : prefix, q);
}
const reask = () => (conv.reask ? conv.reask() : conv.lastQuestion);

// Say something. The last part is remembered as the open question, so after
// answering a side question she can re-ask it (without "Great." etc.).
async function talk(...parts) {
  parts = parts.filter(Boolean);
  conv.lastSaid = parts.join(' ');
  if (parts.length) conv.lastQuestion = parts[parts.length - 1];
  await say(...parts);
}

// The first empty field on the screen (optional ones can be skipped).
// On the home page there is no form yet (no main#screen): no field.
const nextField = (s = formOpen ? Web.read() : null) => s?.fields.find(f => !f.value && !conv.skipped.has(f.key));

// Ask whatever the screen needs next. When the screen is complete she
// presses its Next button herself; at the end of a section she reviews it first.
async function askNext(prefix = '', reviewed = false) {
  Web.show();                                         // back to guiding: her cursor reappears
  conv.askedKey = null;
  for (let guard = 0; guard < 60; guard++) {          // enough to walk the whole form with Next
    const s = remember();
    if (s.kind === 'submitted') { conv.mode = 'final'; Web.pointAt(null); return ask(prefix, () => T().submitted); }
    if (s.kind === 'intro' || s.kind === 'unknown') {             // "Let's Begin" / "Continue"
      if (!(await Web.next()).moved) return ask(prefix, () => T().checkField);
      continue;
    }
    if (s.kind === 'review') {
      const later = conv.later.shift();                            // changes promised for here
      if (later) return changeField(later.key, later.values);
      conv.mode = 'final'; Web.pointAt(s.terms); return ask(prefix, () => T().final);
    }
    const f = nextField(s);
    if (f) {
      conv.mode = f.kind === 'upload' ? 'upload' : 'ask';
      conv.askedKey = f.key;
      Web.pointAt(f.key);                                          // her cursor goes there as she asks
      return ask(prefix, () => question(f));
    }
    if (s.n === s.total && !reviewed && !conv.reviewed.has(s.section)) {
      conv.mode = 'review';
      const rows = [...notes.values()].filter(n => n.section === s.section).map(n => `${n.label}: ${n.value || '(empty)'}`);
      reviewCard(s.section, rows);
      // Spoken summary: "Debit Card, UBL Silver; …" without branch codes like "- 0233".
      const list = rows.map(r => r.replace(/ - \d+$/, '').replace(': ', ', ')).join('; ');
      return ask(prefix, () => T().review(s.section, list));
    }
    if (s.n === s.total) conv.reviewed.add(s.section);
    reviewed = false;
    if (!(await Web.next()).moved) { conv.mode = 'ask'; return ask(prefix, () => T().checkField); }
  }
  conv.mode = 'ask';                                               // never go quiet if the walk didn't end
  return ask(prefix, () => T().checkField);
}

// When the form opens she asks how they want to fill it: she fills it as they
// talk, or they enter the details on screen themselves (touch/type) and she stands by.
async function askChoice(prefix) {
  if (formOpen && Web.read().kind === 'intro') await Web.next();   // past "Let's Begin" so the fields show
  conv.mode = 'choose';
  conv.askedKey = null;
  Web.pointAt(null);
  return ask(prefix, () => T().chooseFill);
}
async function startSelf() {
  Object.assign(conv, { mode: 'standby', hinted: true, pending: null, queue: [], askedKey: null });
  Web.hide();
  await talk(T().selfFill);
}

// Uploads happen by the customer's own click, so carry on once the photo shows.
setInterval(() => {
  if (conv.active && !conv.busy && conv.mode === 'upload' && nextField()?.kind !== 'upload') {
    conv.busy = true;
    askNext(ack()).finally(async () => { await doneSpeaking(); becomeFree(); });
  }
}, 500);

/* ============ The customer filling the form by hand ============ */
// Real clicks/typing inside the form. Ayesha's own clicks and keys are
// untrusted synthetic events, so only the customer's actions are seen here.
// Once they pause:
//  - if they just clicked the answer to her question → carry on guiding;
//  - otherwise (typed themselves, moved to another step…) → stand by, and
//    pick up later from whatever the screen shows when they ask for help.
const manual = { timer: 0, start: null };

function onManualActivity(e) {
  if (!conv.active || !formOpen || !e.isTrusted || Web.isActing() || ['standby', 'upload', 'final'].includes(conv.mode)) return;
  if (!e.target.closest?.('main')) return;
  Web.hide();                                  // the customer is using the page: her cursor gets out of the way
  if (!manual.start) manual.start = { pos: Web.read().id, asked: conv.askedKey, mode: conv.mode, typed: false };
  if (e.type === 'input') manual.start.typed = true;
  clearTimeout(manual.timer);
  manual.timer = setTimeout(manualSettled, 1200);
}
['click', 'input'].forEach(type => document.addEventListener(type, onManualActivity, true));

async function manualSettled() {
  const s = manual.start;
  manual.start = null;
  if (!s || !conv.active || conv.mode === 'standby') return;
  const asked = s.asked && fieldNow(s.asked);
  const answeredHerQuestion = !conv.busy && s.mode === 'ask' && !s.typed && s.pos === Web.read().id && !!asked?.value;
  conv.turnId++;                               // drop any reply still being prepared
  stopAudio();
  sttReset();
  conv.hushed = false;
  conv.busy = true;
  try {
    if (answeredHerQuestion) await askNext(ack());
    else {
      conv.mode = 'standby';
      conv.hinted = false;
      conv.pending = null;
      conv.queue = [];
      conv.askedKey = null;
      Web.hide();
      await talk(T().standby);
    }
  } finally {
    await doneSpeaking();
    becomeFree();
  }
}

// Check and use values for the current screen: options are clicked at once,
// typed fields are queued for a read-back.
// Was this option actually heard? One of its words, or a word that sounds like it,
// is in what the customer said. (Not, e.g., a guess from "UBL, please.")
function optionHeard(option, heard) {
  const said = words(heard || ''), mine = words(option).filter(t => t.length > 2 && t !== 'ubl');
  return !mine.length || mine.some(t => said.includes(t) || said.some(h => soundsLike(h, t)));
}

async function useValues(values, heard) {
  const fields = Web.read().fields, picks = [];
  conv.queue = [];
  for (const { key, value, spelled } of values || []) {
    const f = fields.find(x => x.key === key);
    if (!f) continue;
    // A name said aloud gets its usual Pakistani spelling ("Kureishi" -> "Qureshi");
    // one the customer spelled out letter by letter is kept exactly.
    const c = checkValue(f, NAME_KEYS.includes(key) && !spelled ? commonSpelling(value) : value);
    if (c.error) { Web.pointAt(key); return talk(friendlyError(f, c.error), question(f)); }
    if (TYPED.includes(f.kind)) conv.queue.push({ ...f, raw: c.value, display: c.display, none: c.none });
    // An option the model picked though it wasn't really heard: confirm before clicking it.
    else if (heard && !f.options.includes('Yes') && !optionHeard(c.value, heard)) conv.queue.push({ ...f, raw: c.value, display: c.display, none: false });
    else picks.push([f, c]);
  }
  for (const [f, c] of picks) {
    const r = await fillField(f, c);
    if (r.error) { Web.pointAt(f.key); return talk(T().checkField, question(f)); }
  }
  if (conv.queue.length) return confirmNext();
  if (!picks.length) return talk(T().didntCatch, question(nextField() || { key: '', label: 'answer' }));
  return askNext(ack());
}

async function confirmNext() {
  conv.pending = conv.queue.shift();
  conv.mode = 'confirm';
  Web.pointAt(conv.pending.key);
  const p = conv.pending;
  return ask('', () => readBack(p));
}

// Go to the screen showing a field, the way a person would: the review
// page's "Edit" link for its section, then Back or Next until it is on screen.
// If it can't be reached, return to where the customer was.
async function goTo(note) {
  const here = () => Web.read().fields.some(f => f.key === note.key);
  if (here()) return true;
  const start = Web.read().id;
  if (Web.read().kind === 'review') await Web.edit(note.section);
  for (let i = 0; i < 30 && !here(); i++) {
    const s = Web.read();
    const earlier = note.si < s.si || (note.si === s.si && note.n < s.n) || s.kind === 'review' || s.kind === 'submitted';
    if (!(earlier ? await Web.back() : await Web.next()).moved) break;
  }
  if (here()) return true;
  for (let i = 0; i < 30 && Web.read().id !== start; i++) if (!(await Web.next()).moved) break;
  return false;
}

// This form can't go back from one section to an earlier one (its section
// intro pages have no Back button), so a person — and Ayesha — can only
// change an earlier section from the final review page's "Edit" links.
const reachable = note => {
  const s = Web.read();
  return s.kind === 'review' || s.kind === 'submitted' || note.si < 0 || note.si >= s.si;
};

async function changeField(target, values) {
  const t = String(target || '').toLowerCase();
  const note = notes.get(target) || (t && answered().find(a => a.label.toLowerCase().includes(t)));
  if (!note) return talk(T().whichDetail);
  if (!reachable(note)) {
    conv.later.push({ key: note.key, values });
    return talk(T().changeLater(note.label), reask());
  }
  if (!(await goTo(note))) return talk(T().checkField, reask());
  const v = (values || []).find(x => x.key === note.key);
  if (v) { conv.mode = 'ask'; return useValues([v]); }
  conv.mode = 'ask';
  conv.askedKey = note.key;
  Web.pointAt(note.key);
  return talk(T().sure, question(fieldNow(note.key) || note));
}

async function respond(r, text) {
  if (conv.mode === 'choose') {
    if (r.intent === 'self' || r.intent === 'no') return startSelf();
    if (r.intent === 'question') return talk(r.reply || T().helpHere, reask());
    if (r.intent === 'answer' && r.values?.length) { conv.mode = 'ask'; return useValues(r.values, text); }
    if (['resume', 'yes', 'done'].includes(r.intent)) return askNext(T().fillForYou);
    return talk(T().didntCatch, reask());
  }
  // Standing by: only come back when asked; answer questions; stay quiet otherwise.
  if (conv.mode === 'standby') {
    // Anything said to her that isn't an answer or a question ("let's start again",
    // "yes", "go on", "Ayesha") means: help me again. Only "no" and chatter that
    // isn't for her keep her standing by; for chatter she says once how to call her.
    if (r.intent === 'answer' && r.values?.length) { conv.mode = 'ask'; return useValues(r.values, text); }
    if (r.intent === 'question') return talk(r.reply);
    if (r.intent === 'no') return;
    if (r.intent === 'other') { if (conv.hinted) return; conv.hinted = true; return talk(T().standbyHint); }
    return askNext(T().resume);
  }
  const f = nextField();
  // Yes/no questions on screen (cheque book, alerts…) arrive as yes/no.
  if (conv.mode === 'ask' && (r.intent === 'yes' || r.intent === 'no') && f && f.options?.includes('Yes')) {
    return useValues([{ key: f.key, value: r.intent === 'yes' ? 'Yes' : 'No' }]);
  }
  switch (r.intent) {
    case 'question': case 'other':
      return talk(r.reply || T().helpHere, conv.mode === 'final' ? '' : reask());
    case 'repeat': return talk(T().askAgain, reask());
    case 'change': return changeField(r.target, r.values);
    case 'back': conv.mode = 'ask'; await Web.back(); return askNext();
  }
  switch (conv.mode) {
    case 'confirm':
      if (r.intent === 'yes') {
        const p = conv.pending;
        const res = await fillField(p, { value: p.raw, none: p.none });
        conv.pending = null;
        if (res.error) return talk(friendlyError(p, res.error), question(p));
        if (conv.queue.length) return confirmNext();
        return askNext(ack());
      }
      if (r.intent === 'answer' && r.values?.length) return useValues(r.values, text);
      conv.mode = 'ask';
      return talk(T().sorryAbout, question(conv.pending));
    case 'review':
      if (r.intent === 'yes') { conv.mode = 'ask'; return askNext(T().great, true); }
      return talk(T().noProblemWhichDetail);
    case 'upload':
      if (f && f.kind === 'upload') return talk(T().noPhoto);
      return askNext(ack());
    case 'final': {
      const s = Web.read();
      if (s.kind === 'review' && ['yes', 'done', 'resume'].includes(r.intent)) {
        // The terms box is the customer's own consent: she never ticks it for them.
        if (!s.terms?.querySelector('input[type=checkbox]')?.checked) return talk(T().tickTerms);
        await Web.submit();
        return askNext();
      }
      if (s.kind === 'review' && r.intent === 'no') return talk(T().noProblemWhichDetail);
      return talk(T().tickTerms);
    }
    default:
      if (r.intent === 'skip' && f && !f.required) { conv.skipped.add(f.key); return askNext(T().noProblem); }
      if (r.intent === 'answer') return useValues(r.values, text);
      return talk(T().didntCatch, reask());
  }
}

// Clear-cut answers are understood instantly in code (no model call):
// a short yes/no, or exactly one of the options on screen. Anything that
// looks like a question or is ambiguous goes to the model.
const words = s => s.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean);
function quickUnderstand(text) {
  const w = words(text);
  if (conv.mode === 'choose') {
    if (/\?/.test(text) || w.length > 8) return null;
    if (w.some(t => /^(myself|self|khud|own|manually|type)$/.test(t))) return { intent: 'self', language: languageOf(w) };
    if (w.some(t => /^(you|fill|help|yes|sure|ok|okay|please|madad|bhar|bhardo|bhardein|bhar|aap|haan|ji|jee)$/.test(t))) return { intent: 'resume', language: languageOf(w) };
    return null;
  }
  if (conv.mode === 'standby') {
    if (/\?/.test(text) || w.length > 6) return null;
    if (w.some(t => /^(continue|resume|help|fill|assist|start|again|restart|ayesha|agent|proceed|ahead)$/.test(t))) return { intent: 'resume', language: 'en' };
    if (w.some(t => /^(madad|aage|bharein|bhar|bhariye|shuru|dobara|chalein|chaliye|ayesha)$/.test(t))) return { intent: 'resume', language: 'ur' };
    return null;
  }
  // A name spelled out letter by letter is put together here, not by the model
  // ("No, it's S-A-I-M-A then N-O-O-R"); a lost word break is split to match
  // the name she read back.
  const nameKey = conv.mode === 'confirm' && NAME_KEYS.includes(conv.pending?.key) ? conv.pending.key
    : conv.mode === 'ask' && NAME_KEYS.includes(conv.askedKey) ? conv.askedKey : null;
  const spelled = nameKey && spelledName(text, conv.mode === 'confirm' ? conv.pending.display : '');
  if (spelled) return { intent: 'answer', values: [{ key: nameKey, value: spelled, spelled: true }], language: languageOf(w) };
  if (!w.length || /\?/.test(text) || /^(what|how|why|which|can|could|is|are|do|does|tell|explain|kya|kaise|kyun|kaun|kab|kahan|batayein|bataiye)$/.test(w[0])) return null;
  if (w.length <= 5) {
    if (/^(yes|yeah|yep|yup|sure|correct|right|ok|okay|absolutely|exactly)$/.test(w[0]) && !w.includes('not')) return { intent: 'yes', language: 'en' };
    if (/^(haan|han|haa|ji|jee|jii|bilkul|theek|thik|sahi|acha|achha)$/.test(w[0]) && !w.some(t => /^(nahi|nahin|nai)$/.test(t))) return { intent: 'yes', language: 'ur' };
    if (/^(no|nope|nah|wrong|incorrect)$/.test(w[0]) && w.length <= 2) return { intent: 'no', language: 'en' };
    if (/^(nahi|nahin|nai|galat|ghalat)$/.test(w[0]) && w.length <= 3) return { intent: 'no', language: 'ur' };
  }
  const f = conv.mode === 'ask' ? nextField() : null;
  if (!f || !f.options || f.options.includes('Yes') || w.length > 6) return null;
  const said = new Set(w);
  const keyWords = o => words(o).filter(t => t.length > 2 && t !== 'ubl');
  let hits = f.options.filter(o => keyWords(o).some(t => said.has(t)));
  // Nothing exact: an option that clearly sounds like what was heard ("Kulberg" -> Gulberg).
  if (!hits.length) hits = f.options.filter(o => keyWords(o).some(t => w.some(h => soundsLike(h, t))));
  return hits.length === 1 ? { intent: 'answer', values: [{ key: f.key, value: hits[0] }], language: languageOf(w) } : null;
}

// Language of a short answer from its little words: "mujhe Gold chahiye" is
// Urdu, "I want Gold please" is English, a bare "Gold" is neutral.
const UR_WORDS = /^(mujhe|mujhay|mera|meri|mere|hai|hain|ka|ki|ke|ko|chahiye|chahie|wala|wali|wale|lena|leni|dena|karna|karein|hoon|hun|aap|aapka|yeh|woh|aur|bhi|se|mein|liye|haan|ji|nahi|nahin|theek|bilkul)$/;
const EN_WORDS = /^(i|i'd|want|would|like|the|please|my|is|it|a|an|one|take|choose|prefer|go|with|for|and)$/;
function languageOf(w) {
  const ur = w.filter(t => UR_WORDS.test(t)).length, en = w.filter(t => EN_WORDS.test(t)).length;
  return ur > en ? 'ur' : en > ur ? 'en' : 'neutral';
}

// One customer turn (spoken or typed) → one reply.
async function handle(text) {
  text = clean(text);
  if (!conv.active || !/[a-z0-9]/i.test(text)) return;
  if (conv.busy) { conv.waiting = text; return; }   // typed while she is busy: answer it next
  conv.busy = true;
  const turn = conv.turnId;
  if (KIOSK) dispatchEvent(new CustomEvent('ay:heard', { detail: { text } }));
  try {
    if (!formOpen) { await (caseFlow.on ? caseTurn(text) : homeTurn(text)); return; }
    const r = quickUnderstand(text) || await understand(text);
    if (turn !== conv.turnId) return;            // the customer took over meanwhile
    if (r.language === 'en' || r.language === 'ur') conv.lang = r.language;
    await respond(r, text);
  } catch (e) {
    console.error('[ayesha]', e);
    await say(T().problem);
  } finally {
    await doneSpeaking();
    if (KIOSK) dispatchEvent(new CustomEvent('ay:said', { detail: { heard: text, said: conv.lastSaid } }));
    becomeFree();
  }
}

// She is free to listen again; answer anything typed while she was busy.
function becomeFree() {
  conv.busy = false;
  conv.hushed = false;                         // an interruption only silences the turn it happened in
  const t = conv.waiting;
  conv.waiting = null;
  if (t) handle(t);
}

// Synthesise all fixed sentences in the background so they play instantly.
// Standard sentences: safe to save on disk (no personal data).
const fixedTexts = lang => {
  const t = TEXT[lang];
  return [...t.holdOn, t.greeting, t.homeGreeting, t.kioskGreeting, t.voiceHello, t.openingForm, t.homeHelp, t.sideClosed, ...t.acks, t.great, t.sure, t.noProblem, t.sorryAbout, t.didntCatch, t.problem, t.helpHere, t.whichDetail,
    t.noProblemWhichDetail, t.noPhoto, t.tickTerms, t.checkField, t.final, t.submitted, t.standby, t.resume, t.standbyHint, t.askAgain,
    t.chooseFill, t.fillForYou, t.selfFill,
    ...Object.values(t.err), ...Object.values(t.q), ...caseFixed(lang)];
};
const FIXED = new Set([...fixedTexts('en'), ...fixedTexts('ur')]);

// The clips she says most, exactly as say() voices them: each question with
// its acknowledgement, the question alone (first on a screen), and the
// stand-alone sentences.
const commonClips = lang => {
  const t = TEXT[lang], qs = Object.values(t.q);
  return [...t.holdOn, spoken([t.greeting, t.chooseFill]), spoken([t.openingForm, t.chooseFill]), t.fillForYou, t.selfFill, ...qs.flatMap(q => [spoken([ackFor(q, t), q]), q]), t.standby, t.final, t.submitted, t.problem,
    t.noProblemWhichDetail, t.whichDetail, t.noPhoto, t.tickTerms, t.checkField, spoken([t.great, t.final])];
};

// Warm up the common clips one at a time, as background work: the server only
// spends spare quota on this, so it can never delay a reply. Once saved on
// disk this costs nothing.
async function prefetchVoice() {
  if (!voiced()) return;
  // The language she is speaking first, then the other one.
  for (const t of new Set([...commonClips(conv.lang), ...commonClips(conv.lang === 'en' ? 'ur' : 'en')])) {
    if (!conv.active) return;
    try { await voiceFor(t, true, true).done; } catch { /* busy: fetched live when needed */ }
  }
}

/* ========================= Microphone ========================= */
const mic = { on: false, stream: null, src: null, node: null, workletReady: false };

async function micOn() {
  if (mic.on) return;
  try {
    mic.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch {
    note('Microphone access was blocked. Allow it in the address bar, or type your messages.');
    return;
  }
  // Now that the mic is allowed, the echo-cancelled loop can connect (if it couldn't before).
  if (!echoLoop) await echoCancelledOutput().catch(e => console.warn('[ayesha] echo cancellation loop unavailable, playing directly:', e.message || e));
  if (!mic.workletReady) { await audio().audioWorklet.addModule('assets/agent/mic-worklet.js'); mic.workletReady = true; }
  mic.src = audio().createMediaStreamSource(mic.stream);
  mic.node = new AudioWorkletNode(audio(), 'mic-capture');
  // 16 kHz PCM chunks. While she talks, only an interruption is listened for
  // (her own echo is ignored); otherwise every word is heard — also while she
  // is thinking or using the form: it is answered as soon as she is free.
  mic.node.port.onmessage = ({ data }) => {
    if (!conv.active) return;
    const pcm = new Int16Array(data.pcm);
    // Her last words reach the mic a little after she "finishes" (audio output
    // delay + room echo — measured, see learnEcho), so the echo-aware
    // listening lasts that much longer.
    sampleHer();
    if (speaking()) barge.until = performance.now() + echoTailMs();
    const herTurn = speaking() || performance.now() < barge.until;
    if (herTurn && barge.state !== 'won') return bargeFeed(pcm);
    if (!herTurn && barge.state === 'maybe') {           // she finished while turned down: their words so far are kept
      barge.state = 'off'; setVoiceLevels(ducking);
      conv.overlap = { said: conv.lastSaid, stopped: false };
      barge.held = barge.pre; barge.pre = []; hand();
    }
    if (!herTurn && barge.state !== 'off') barge.state = 'off';
    stt.splitter.feed(pcm);
  };
  mic.src.connect(mic.node);
  mic.on = true;
  setMicUi();
}

function micOff() {
  if (!mic.on) return;
  mic.stream.getTracks().forEach(t => t.stop());
  try { mic.src.disconnect(); mic.node.disconnect(); } catch { }
  mic.on = false;
  setMicUi();
}

// The customer's mic choice, kept between visits (default on).
const micPref = {
  get() { try { return localStorage.getItem('ay-mic') !== 'off'; } catch { return true; } },
  set(on) { try { localStorage.setItem('ay-mic', on ? 'on' : 'off'); } catch { } }
};
// Both mic buttons (the big one always on screen, and the one by the text box)
// show the same state: the live mic during a conversation, the choice otherwise.
function setMicUi() {
  if (PANEL && !conv.voice) {                         // text chat: the mic button starts a voice call
    ui.mic.classList.remove('on');
    ui.mic.innerHTML = ICON.mic;
    ui.mic.setAttribute('aria-label', 'Speak with UBL Digital Buddy');
    return;
  }
  if (PANEL) ui.mic.setAttribute('aria-label', mic.on ? 'Microphone on: tap to turn it off' : 'Microphone off: tap to turn it on');
  const on = conv.active ? mic.on : micPref.get();
  ui.mic.classList.toggle('on', on);
  ui.mic.innerHTML = on ? ICON.mic : ICON.micOff;
  ui.fmic.classList.toggle('on', on);
  ui.fmic.classList.toggle('live', conv.active && mic.on);
  ui.fmic.innerHTML = (on ? ICON.mic : ICON.micOff) + `<span>${on ? 'Mic on' : 'Mic off'}</span>`;
  ui.fmic.setAttribute('aria-pressed', String(on));
  ui.fmic.setAttribute('aria-label', on ? 'Microphone on: tap to turn it off' : 'Microphone off: tap to turn it on');
  ui.fmic.title = on ? 'Tap to turn the microphone off' : 'Tap to turn the microphone on';
}
async function toggleMic() {
  if (conv.active) {
    if (mic.on) { micOff(); micPref.set(false); }
    else { micPref.set(true); await micOn(); }
    return;
  }
  // No conversation yet: turning the mic on starts one; turning it off is remembered.
  micPref.set(!micPref.get());
  setMicUi();
  if (micPref.get()) openPanel();
}

/* =================== Interrupting her (barge-in) =================== */
// The customer may talk while Ayesha is speaking. Her own voice also reaches
// the mic from the speakers, so while she talks the mic only counts as the
// customer when it is clearly louder than her expected echo:
//   expected echo = (how loud she is in the speakers right now) × (how much
//   of it this room/mic picks up — learnt while she talks and they don't).
// - ~0.12 s of such voice that is a human voice (periodic at a voice pitch,
//   which a cough, clap, tap or click is not): she stops talking at once and
//   listens; what they say is their next turn, exactly as if she had finished;
// - if no words follow after all (her echo, a sound), she asks her question again.
// In 40 ms mic chunks: START loud chunks in a row, VOICED of them at a voice pitch.
const BARGE = { START: 3, VOICED: 2 };
// While her echo is still being learnt, or Chrome isn't cancelling it (her voice
// plays straight to the speakers), her own voice can look like the customer's:
// then ~0.2 s of voice is needed instead of ~0.12 s.
const BARGE_STRICT = { START: 5, VOICED: 4 };
let ECHO_MARGIN = 1.6;
// A voice over hers first only turns her down (MAYBE_LEVEL): her own echo or a
// room sound often looks like the customer for a moment, and stopping dead
// then starting again sounds broken. She stops for real once CONFIRM chunks
// of loud sound, some of it voice, have come (~0.6 s), or once the transcriber finds words in it. If
// the sound ends first (MAYBE_QUIET chunks of quiet), she goes back up and
// carries on as if nothing happened; what was heard is still sent to the
// transcriber, so a short "haan" / "no" over her still counts.
const MAYBE_LEVEL = 0.3, CONFIRM = { LOUD: 15, VOICED: 5 }, MAYBE_QUIET = 10;                                   // the customer must be this much louder than her expected echo
const LAGS = 20;                                          // echo delays considered: up to 0.8 s
const barge = {
  state: 'off',       // 'off' (not listening for it), 'idle' (listening for it), 'maybe' (turned down), 'won' (she stopped)
  heard: 0, loudN: 0, quiet: 0,   // in 'maybe': voiced and loud chunks so far, quiet chunks in a row
  until: 0,           // her echo can still arrive until then (performance.now ms)
  coupling: 1,        // echo picked up per unit of her output level. Until it is measured (in her
                      // first seconds — the greeting), assume her echo is as loud as she is.
  lag: 3, learnt: 0,  // how many 40 ms chunks her echo lags behind her voice (learnt), and from how much speech
  her: [],            // her output level for each recent mic chunk, newest last
  stats: { m: 0, mm: 0, h: new Array(LAGS).fill(0), hh: new Array(LAGS).fill(0), mh: new Array(LAGS).fill(0) },
  run: 0, voiced: 0, pre: [],
  held: []            // their first words (the audio just before she stopped)
};
const levelOf = pcm => { let e = 0; for (const x of pcm) e += x * x; return Math.sqrt(e / pcm.length) / 32768; };
const meterBuf = new Float32Array(1024);
// Her loudness in the speakers, sampled once per mic chunk (kept in step with the mic).
function sampleHer() {
  let now = 0;
  if (outMeter && !muted) { outMeter.getFloatTimeDomainData(meterBuf); let e = 0; for (const x of meterBuf) e += x * x; now = Math.sqrt(e / meterBuf.length); }
  barge.her.push(now); if (barge.her.length > LAGS + 2) barge.her.shift();
}
// Her level `lag` chunks ago (±1). Until the delay is learnt, the loudest of
// the whole window is assumed: cautious, so her echo can't pass as the customer.
function herAt(lag) {
  const h = barge.her, at = i => h[h.length - 1 - i] || 0;
  if (barge.learnt < 50) return Math.max(0, ...h);
  return Math.max(at(lag - 1), at(lag), at(lag + 1));
}
// Learn the echo: its delay is the lag at which her voice and the mic rise
// and fall together (correlation of the two loudness curves); its strength
// is the slope of mic loudness against her loudness at that delay. The
// customer's voice has nothing to do with hers, so it can't bias either.
function learnEcho(micLevel) {
  const h = barge.her, st = barge.stats, k = 0.03, ema = (a, x) => a + k * (x - a);
  st.m = ema(st.m, micLevel); st.mm = ema(st.mm, micLevel * micLevel);
  let best = -2, bestL = barge.lag;
  for (let L = 0; L < LAGS; L++) {
    const x = h[h.length - 1 - L] || 0;
    st.h[L] = ema(st.h[L], x); st.hh[L] = ema(st.hh[L], x * x); st.mh[L] = ema(st.mh[L], micLevel * x);
    const corr = (st.mh[L] - st.m * st.h[L]) / Math.sqrt(Math.max(1e-12, (st.hh[L] - st.h[L] ** 2) * (st.mm - st.m ** 2)));
    if (corr > best) { best = corr; bestL = L; }
  }
  barge.lag = bestL;
  barge.learnt++;
  if (barge.learnt >= 50) {                               // strength = slope of mic level against her level
    const L = barge.lag, slope = (st.mh[L] - st.m * st.h[L]) / Math.max(1e-9, st.hh[L] - st.h[L] ** 2);
    barge.coupling = Math.min(2, Math.max(0.05, slope));
  }
}
// How long after she stops her echo may still arrive.
const echoTailMs = () => (barge.learnt < 50 ? LAGS * 40 : (barge.lag + 3) * 40) + 250;

// Is this mic chunk a voice: periodic at a human pitch (80-400 Hz)? Vowels are;
// a cough, clap, tap, click, fan or hum is not. Low rumble is filtered out first
// (pre-emphasis), or a hum would look periodic. Tested: all 55 test sentences
// and 30 real speakers trigger (median 0.12 s); noise, taps, claps, hum don't.
function voicedChunk(pcm) {
  const n = pcm.length;
  const x = new Float32Array(n); let energy = 0;
  for (let i = 1; i < n; i++) { x[i] = pcm[i] - 0.95 * pcm[i - 1]; energy += x[i] * x[i]; }
  if (energy <= 0) return false;
  for (let lag = 40; lag <= 200; lag += 2) {
    let c = 0; for (let i = 1; i + lag < n; i++) c += x[i] * x[i + lag];
    if (c / energy > 0.45) return true;
  }
  return false;
}

function bargeFeed(pcm) {
  const micLevel = levelOf(pcm), her = herAt(barge.lag);
  const loud = micLevel > Math.max(0.02, barge.coupling * her * ECHO_MARGIN + 0.005);
  if (barge.state === 'off') {
    Object.assign(barge, { state: 'idle', run: 0, voiced: 0, pre: [] });
    // A phrase still open as she starts (their last words, or stray room sound)
    // is closed and sent now — never left hanging, where later audio would be
    // stitched onto it. Noise in it is thrown out by the voicing check.
    if (stt.splitter.speaking) { console.debug('[barge] closing the open phrase as she starts'); stt.splitter.close(); }
  }
  if (!loud && Math.max(...barge.her) > 0.01) learnEcho(micLevel);   // only her echo now: learn its delay and strength
  barge.pre.push(pcm); if (barge.pre.length > (barge.state === 'maybe' ? 40 : 10)) barge.pre.shift();
  const voicedNow = loud && voicedChunk(pcm);
  if (loud) { barge.run++; if (voicedNow) barge.voiced++; }
  else { barge.run = 0; barge.voiced = 0; }
  if (barge.state === 'maybe') {
    if (loud) barge.loudN++;
    if (voicedNow) { barge.heard++; barge.quiet = 0; } else if (!loud) barge.quiet++;
    if (barge.loudN >= CONFIRM.LOUD && barge.heard >= CONFIRM.VOICED) return confirmBarge(micLevel, her);   // they really are talking: stop now
    if (barge.quiet >= MAYBE_QUIET) maybeOver(true);
    return;
  }
  const need = barge.learnt < 50 || !echoLoop ? BARGE_STRICT : BARGE;
  if (barge.run >= need.START && barge.voiced >= need.VOICED) {   // a voice over hers: turn her down, listen on
    console.debug('[barge] maybe ' + JSON.stringify({ mic: +micLevel.toFixed(3), her: +her.toFixed(3), coupling: +barge.coupling.toFixed(2) }));
    Object.assign(barge, { state: 'maybe', heard: barge.voiced, loudN: barge.run, quiet: 0 });
    setVoiceLevels(ducking);
  }
}

// The voice went on: she stops (as before), their words so far are kept.
function confirmBarge(micLevel, her) {
  console.debug('[barge] interrupted ' + JSON.stringify({ mic: +micLevel.toFixed(3), her: +her.toFixed(3), coupling: +barge.coupling.toFixed(2), lagMs: barge.lag * 40, learnt: barge.learnt }));
  conv.overlap = { said: conv.lastSaid, stopped: false };   // to recognise her own words if the mic caught them
  barge.held = barge.pre;                               // keep their first words
  barge.pre = [];
  interrupted();
}

// The voice stopped before it was surely the customer: she goes back to full
// volume. What was heard is sent to the transcriber all the same (send=true):
// no words or her own words → nothing happens; real words → commitUtterance
// stops her and answers them, as for any short reply over her voice.
function maybeOver(send) {
  if (barge.state !== 'maybe') return;
  barge.state = speaking() ? 'idle' : 'off';
  setVoiceLevels(ducking);
  console.debug('[barge] not an interruption: carrying on ' + JSON.stringify({ heard: barge.heard, loud: barge.loudN }));
  if (!send) return;
  conv.overlap = { said: conv.lastSaid, stopped: false };
  barge.held = barge.pre; barge.pre = [];
  hand();
  stt.splitter.close();
}

// Pass the held-back audio on to the phrase detector (it is the customer).
function hand() {
  stt.splitter.reset();                                   // a fresh phrase: never glued onto older audio
  barge.held.forEach(f => stt.splitter.feed(f));
  barge.held = [];
}

// The customer has the floor: she stops mid-sentence and says nothing more this turn.
function interrupted() {
  barge.state = 'won';
  if (speaking()) stopForCustomer();                      // first: silence her (and her lips) this instant
  hand();
}
function stopForCustomer() {
  conv.hushed = true;
  if (conv.overlap) conv.overlap.stopped = true;
  const c = clip && clip.gen === speechGen && clip.at != null
    ? { entry: clip.entry, text: clip.text, offset: Math.max(0, audioCtx.currentTime - clip.at) + clip.base } : null;
  stopAudio();
  cut = c;                                                // to carry on from here if it was a false alarm
  [...ui.chat.querySelectorAll('.ay-agent')].pop()?.classList.add('ay-cut');
}

// Did the mic just catch her own sentence (echo) rather than the customer?
// Echo is a stretch of her sentence, 3+ words in a row; answers often repeat
// one or two of her words ("UBL Gold", "Conventional banking"), which is fine.
function herOwnWords(text) {
  const mine = words(conv.overlap?.said || ''), w = words(text);
  let longest = 0;
  for (let i = 0; i < w.length; i++) for (let j = 0; j < mine.length; j++) {
    let k = 0;
    while (i + k < w.length && j + k < mine.length && w[i + k] === mine[j + k]) k++;
    longest = Math.max(longest, k);
  }
  return longest >= 3 && longest >= 0.7 * w.length;
}

/* ===================== Transcriber (hearing) ===================== */
// Gemini 3.5 Transcribe (transcriber/gemini, via /api/transcribe)
// writes each spoken phrase in English or Roman Urdu. The mic is cut into
// phrases at pauses here; once every phrase is back and the customer is
// still quiet, their words become one customer turn.
const PHRASE_FRAME = 640;                     // mic-worklet chunks: 40 ms at 16 kHz
const stt = { live: false, pending: 0, gen: 0, commitTimer: 0, chain: Promise.resolve(), warned: false };

// What is being answered: the form field asked, or on the home page the
// detail her complaint / callback / card questions ask for.
function answerKind() {
  if (!formOpen) return caseFlow.on && caseFlow.asked ? ({ mobile: 'tel', cnic4: 'cnic4', name: 'text', city: 'text', details: 'textarea' }[caseFlow.asked] || 'choice') : 'talk';
  const f = conv.mode === 'ask' ? nextField() : null;
  return f ? f.kind : 'talk';
}

// How long a pause ends a phrase when we can't tell from the words. Numbers,
// dates and emails are often said in groups with pauses, so wait longer
// there; names ("Zaryab … Amin") a little.
function endSilence(kind = answerKind()) {
  if (['cnic', 'cnic4', 'tel', 'date', 'email', 'textarea'].includes(kind)) return 1.2;
  if (kind === 'text') return 0.9;
  return kind === 'talk' && !formOpen ? 0.55 : 0.7;   // home page: questions, not numbers
}

// Hearing starts before the customer has surely finished: after SPEC_AFTER of
// quiet, what they said so far is sent to the transcriber at once, while we
// wait to see if they go on. If they speak again it is thrown away; if not,
// its words are ready the moment their turn ends, instead of only then being
// sent off (transcription takes ~1 s). The words also say whether they have
// finished: a complete answer ends the turn after EARLY_END of quiet, but
// one ending in "and…", "aur…", "ke…" or a comma, or a phone number still
// short of its digits, waits the full endSilence() for them to go on.
const SPEC_AFTER = 0.24, EARLY_END = { talk: 0.45, choice: 0.45, tel: 0.45, cnic: 0.45, cnic4: 0.45, text: 0.6 };
const TRAILING = /(?:^|\s)(and|or|but|so|because|the|a|an|to|of|my|your|with|for|then|also|like|is|are|um+|uh+|er+|aur|ya|yaa|lekin|magar|balke|toh?|ke|ki|ka|ko|se|mein|main|par|pe|keh|kyunke|kyun|matlab|yani|phir|bhi|jo|jab|agar|mera|meri|mere|apna|apni|apne|aap|hamara)\s*[.…]*$/i;
function looksComplete(text, kind) {
  const t = text.trim();
  if (!t || /(,|…|\.\.\.|-)$/.test(t) || TRAILING.test(t)) return false;
  const digits = t.replace(/\D/g, '').length;
  if (kind === 'tel') return digits >= 11;
  if (kind === 'cnic') return digits >= 13;
  if (kind === 'cnic4') return digits >= 4 || /\bskip\b/i.test(t);
  return kind in EARLY_END;                           // dates, emails, long answers: always the full pause
}

// Speech starts when the mic is clearly louder than the background (tracked
// while quiet) and ends after a pause (above), or at 25 s.
stt.splitter = (() => {
  let noise = 0.003, pre = [], buf = [], talking = false, quiet = 0, spec = null, kind = 'talk';
  const drop = () => { spec?.abort.abort(); spec = null; };
  const reset = () => { pre = []; buf = []; talking = false; quiet = 0; drop(); };
  return {
    get speaking() { return talking; },
    reset,
    close() { for (let i = 0; i < 40 && talking; i++) this.feed(new Int16Array(PHRASE_FRAME)); },   // end the phrase now
    feed(pcm) {
      let e = 0; for (const s of pcm) e += s * s;
      const rms = Math.sqrt(e / pcm.length) / 32768;
      const loud = rms > Math.max(0.012, noise * 3.5);
      if (!talking) {
        noise = 0.95 * noise + 0.05 * Math.min(rms, 0.05);
        pre.push(pcm); if (pre.length > 8) pre.shift();          // keep 0.3 s before speech began
        if (loud) { talking = true; buf = [...pre]; quiet = 0; kind = answerKind(); clearTimeout(stt.commitTimer); }
        return;
      }
      buf.push(pcm);
      if (loud) { quiet = 0; if (spec) drop(); } else quiet++;          // they went on: that guess is no use
      const secs = buf.length * PHRASE_FRAME / 16000, pause = quiet * PHRASE_FRAME / 16000, voiced = secs - pause;
      if (!spec && pause >= SPEC_AFTER && voiced >= 0.3 && !speaking() && secs < 25) {
        const abort = new AbortController();
        spec = { abort, text: undefined, req: transcribeFetch(joinPcm(buf), sttVocab(), abort.signal) };
        const s = spec;
        s.req.then(t => { s.text = t; }, () => { s.text = null; });
      }
      // Enough quiet? The full pause always ends it; a shorter one once the words look complete.
      const words = spec?.text;
      const enough = pause >= endSilence(kind) || (words && pause >= EARLY_END[kind] && looksComplete(said.text() + ' ' + words, kind));
      if (!enough && secs < 25) return;
      const phrase = buf, ready = spec?.req;
      spec = null;
      reset();
      if (voiced >= 0.3) sendPhrase(phrase, ready); else maybeCommit();   // a cough or click: ignore
    }
  };
})();
const joinPcm = chunks => {
  const pcm = new Int16Array(chunks.reduce((n, c) => n + c.length, 0));
  let o = 0;
  for (const c of chunks) { pcm.set(c, o); o += c.length; }
  return pcm;
};
// One phrase to the transcriber -> its words ('' if nothing was said).
async function transcribeFetch(pcm, vocab, signal) {
  const r = await fetch('/api/transcribe?vocab=' + encodeURIComponent(vocab), { method: 'POST', body: pcm.buffer, signal });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || 'transcribe ' + r.status);
  return /[a-z0-9]/i.test(j.text || '') ? j.text : '';   // "!" or "..." alone is not something said
}

// Words the transcriber should spell our way: the options on screen (e.g. branch
// names). Only these: Gemini writes "UBL" and "CNIC" right by itself, and a fixed
// word list pulls similar-sounding speech towards it ("shanakhti card" -> "CNIC").
function sttVocab() {
  const f = conv.mode === 'ask' ? nextField() : null;
  const opts = (f?.options || []).map(o => o.replace(/^UBL (Ameen )?| - \d+$/g, '').replace(/,/g, ''));
  return [...new Set(opts)].slice(0, 24).join(', ');
}

// Transcribe one phrase; results are taken in order. ready: its transcription,
// already started during the pause (see the splitter).
function sendPhrase(chunks, ready) {
  console.debug('[stt] phrase', { secs: +(chunks.length * 0.04).toFixed(2), early: !!ready, barge: barge.state, herSpeaking: speaking(), echoWindow: performance.now() < barge.until });
  const gen = stt.gen, vocab = sttVocab(), t0 = performance.now();
  const req = (ready || Promise.reject()).catch(() => transcribeFetch(joinPcm(chunks), vocab));   // the early one failed: send it now
  req.catch(() => { });
  stt.pending++;
  said.onInterim('…');
  stt.chain = stt.chain.then(async () => {
    let text = '';
    try {
      text = await req;
      console.debug(`[timing] words ${Math.round(performance.now() - t0)} ms after the pause ended${ready ? ' (sent early)' : ''}`);
    } catch (e) {
      console.warn('[ayesha] transcribe failed:', e.message);
      if (!stt.warned) { stt.warned = true; note("I couldn't hear that: speech recognition isn't responding. You can type your answer."); }
    }
    stt.pending--;
    if (gen !== stt.gen) return;                  // reset meanwhile (customer took over, panel closed)
    if (text) said.onFinal(text);
    said.onInterim(stt.pending ? '…' : '');
    maybeCommit();
  });
}

// End the customer's turn once nothing is being transcribed and they are quiet.
function maybeCommit() {
  clearTimeout(stt.commitTimer);
  if (stt.pending || stt.splitter.speaking) return;
  stt.commitTimer = setTimeout(commitUtterance, 60);
}

function commitUtterance() {
  const text = said.text();
  said.reset();
  const o = conv.overlap;
  conv.overlap = null;
  if (!text) { if (o?.stopped) askAgainAfterFalseStop(); return; }
  if (o && herOwnWords(text)) {                         // the mic caught her own voice, not the customer
    console.info('[ayesha] ignored her own echo:', text);
    [...ui.chat.querySelectorAll('.ay-user')].pop()?.remove();
    if (o.stopped && !conv.busy) {                      // she stopped for nothing: ask again
      conv.busy = true;
      carryOn().finally(async () => { await doneSpeaking(); becomeFree(); });
    }
    return;
  }
  if (speaking()) { console.debug('[barge] interrupted (by its words)'); stopForCustomer(); }   // a short reply over her voice
  handle(text);
}

// She stopped for a voice, but no words came of it (a sound, or her own echo
// slipped through): carry on by asking her question again, never leave silence.
function askAgainAfterFalseStop() {
  console.info('[ayesha] stopped, but no words followed: asking again');
  const turn = conv.turnId;
  const go = (tries = 0) => {
    if (!conv.active || turn !== conv.turnId || stt.pending || stt.splitter.speaking || said.text()) return;   // they are talking now
    if (conv.busy || speaking()) return tries < 30 ? setTimeout(() => go(tries + 1), 100) : undefined;
    conv.busy = true;
    carryOn().finally(async () => { await doneSpeaking(); becomeFree(); });
  };
  go();
}

// After a false stop she carries on with the same sentence from the start of
// the word she was on (the last short pause in her audio before that point),
// instead of starting the question again. If she can't, she asks again.
async function carryOn() {
  const c = cut;
  cut = null;
  if (!c || !c.entry.samples) return talk(reask());
  const SR = 24000, F = 480;                              // 20 ms frames
  const flat = new Int16Array(c.entry.chunks.reduce((n, p) => n + p.length, 0));
  c.entry.chunks.reduce((o, p) => (flat.set(p, o), o + p.length), 0);
  const heard = Math.floor(c.offset * SR);
  if (c.entry.finished && heard >= flat.length - 0.4 * SR) return;   // she had already said it all
  const target = Math.max(0, heard - Math.floor(0.15 * SR));         // what really reached their ears
  let start = Math.max(0, heard - Math.floor(0.6 * SR)), quiet = 0;
  for (let i = Math.floor(target / F) * F; i >= 0 && i >= target - 1.5 * SR; i -= F) {
    let e = 0;
    for (let j = i; j < i + F && j < flat.length; j++) e += flat[j] * flat[j];
    if (Math.sqrt(e / F) / 32768 < 0.015) { if (++quiet >= 3) { start = i + 2 * F; break; } } else quiet = 0;
    if (i === 0) start = 0;
  }
  const rest = flat.slice(start);
  for (let i = 0; i < 240 && i < rest.length; i++) rest[i] = Math.round(rest[i] * i / 240);   // fade in: no click
  console.info(`[ayesha] false stop: carrying on from ${(start / SR).toFixed(2)} s of ${(flat.length / SR).toFixed(2)} s`);
  [...ui.chat.querySelectorAll('.ay-agent')].pop()?.classList.remove('ay-cut');
  const gen = speechGen;
  clip = { text: c.text, entry: c.entry, gen, at: null, base: start / SR };
  if (rest.length) play(rest);
  if (!c.entry.finished) {                                // still arriving: play the rest as it comes
    const out = pcm => { if (pcm && gen === speechGen) play(pcm); };
    c.entry.listeners.add(out);
    try { await Promise.race([c.entry.done, speechCancelled]); } catch { } finally { c.entry.listeners.delete(out); }
  }
  if (gen === speechGen && typeof bey !== 'undefined' && bey.active) { beyFlush(); sentenceEnded(); }
}

// Is the transcriber up? (start.command starts it; loading takes ~10 s.)
async function sttStart() {
  stt.gen++;
  stt.warned = false;
  for (let told = false; conv.active;) {
    try { stt.live = (await (await fetch('/api/stt-status')).json()).up; } catch { stt.live = false; }
    if (stt.live) return;
    if (!told) { told = true; note('Speech recognition is still starting (or not running). You can type meanwhile.'); }
    await new Promise(r => setTimeout(r, 3000));
  }
}

// Forget anything heard that hasn't become a turn yet.
function sttReset() {
  stt.gen++;
  clearTimeout(stt.commitTimer);
  stt.splitter.reset();
  said.reset();
}

function sttStop() {
  sttReset();
  stt.live = false;
}

/* ========================= Status chip ========================= */
setInterval(() => {
  if (!conv.active || !voiced()) return;
  const talking = speaking();
  ui.stage.classList.toggle('speaking', talking);
  if (talking) setStatus('speaking', 'Speaking…');
  else if (conv.busy) setStatus('connecting', 'Thinking…');
  else if (stt.pending) setStatus('connecting', 'Transcribing…');
  else if (!stt.live) setStatus('connecting', 'Starting speech recognition…');
  else if (conv.mode === 'standby') setStatus('idle', 'Standing by — say "help me"');
  else setStatus(mic.on ? 'listening' : 'idle', mic.on ? 'Listening…' : 'Mic off — tap the mic or type');
}, 150);

/* ======================= Panel controls ======================= */
async function openPanel() {
  document.body.classList.add('ay-open');
  ui.launcher.classList.add('hidden');
  if (conv.active) return;
  conv.active = true;
  clearTimeout(prewarmTimer);
  bey.prewarm = false;
  liveOpen();                             // Live session ready by the first question (~0.85 s to open)
  conv.busy = true;                       // don't listen during the greeting
  setStatus('connecting', 'Connecting…');
  const ctx = audio();                    // create/resume audio inside the click (browser rule)
  if (ctx.state !== 'running') ctx.resume().catch(() => { });
  if (formOpen) Web.show();                // her cursor appears and presses "Let's Begin"
  const begun = formOpen && Web.read().kind === 'intro' ? Web.next() : null;
  // Wait for the video (up to 20 s) so she greets you on camera; if it is slower,
  // she starts by voice and the video takes over once it has joined.
  await Promise.race([connectFace(), new Promise(r => setTimeout(r, 20000))]);   // LemonSlice can take longer to join
  bey.waveDue = bey.ready;                 // wave only if she greets on camera
  prefetchVoice();
  sttStart();
  if (micPref.get()) await micOn(); else setMicUi();
  await begun;
  try { await (formOpen ? askChoice(T().greeting) : talk(KIOSK ? T().kioskGreeting : T().homeGreeting)); } finally { await doneSpeaking(); becomeFree(); }
}

function closePanel() {
  conv.active = false;
  liveEnd();
  conv.busy = false;
  conv.waiting = null;
  sttStop();
  stopAudio();
  stopBey();                              // end the realistic-face session right away (saves minutes)
  micOff();
  setMicUi();
  Web.hide();
  Object.assign(caseFlow, { on: false, stage: '', asked: null }); caseCard();   // an unfinished complaint is dropped
  if (side.win) { closeSide(); if (formSide) { formOpen = false; formSide = false; } }
  setStatus('idle', 'Offline');
  document.body.classList.remove('ay-open');
  ui.launcher.classList.remove('hidden');
  note('Conversation ended.');
}

function sendText(text) {
  bubble('ay-user', text);
  handle(text);
}

if (!PANEL && !KIOSK) prewarmFace();                // the panel connects the video only when asked for voice; the kiosk on a tap
// An unused or closed session is gone: connect again as the pointer nears her card.
ui.launcher.addEventListener('pointerenter', prewarmFace);
$('ayOpen').onclick = openPanel;
$('ayQuickMic').onclick = openPanel;
$('ayEnd').onclick = PANEL ? stopVoice : closePanel;
ui.mic.onclick = () => (PANEL && !conv.voice ? startVoice() : toggleMic());
ui.fmic.onclick = toggleMic;
setMicUi();

// Tap-to-answer buttons, for touch screens: what she is asking right now.
const CHIPS = {
  home: [['Open an account', 'I want to open an account', 1], ['Apply for a card', 'I want to apply for a card'], ['Register a complaint', 'I want to register a complaint'], ['Request a callback', 'Please call me back']],
  choose: [['Fill it for me', 'Fill it for me', 1], ["I'll fill it myself", "I'll fill it myself"]],
  standby: [['Help me fill', 'Help me fill', 1]]
};
const chipsNow = () => !conv.active ? '' : formOpen ? (conv.mode === 'choose' ? 'choose' : conv.mode === 'standby' ? 'standby' : '')
  : (caseFlow.on ? (caseFlow.stage === 'choose' ? 'choose' : caseFlow.stage === 'self' ? 'standby' : '') : 'home');
setInterval(() => {
  const kind = chipsNow();
  if (ui.chips.dataset.kind === kind) return;
  ui.chips.dataset.kind = kind;
  const buttons = (CHIPS[kind] || []).map(([label, text, main]) =>
    `<button type="button" class="${main ? 'main' : ''}" data-say="${text.replace(/"/g, '&quot;')}">${label}</button>`).join('');
  // What she can help with (home page): tucked into a menu behind the button left of
  // the message box, so it doesn't take up the panel. Quick answers to the question
  // she has just asked (inside the form) stay as buttons above the box.
  const inMenu = kind === 'home' && !PANEL;
  if (PANEL) panelUi.actions.hidden = kind !== 'home';   // the panel's own action buttons stand in for the menu
  ui.chips.hidden = !kind || inMenu || (PANEL && kind === 'home');
  ui.chips.innerHTML = inMenu ? '' : buttons;
  menuBtn.hidden = !inMenu;
  menu.innerHTML = inMenu ? buttons.replaceAll('<button type="button"', '<button type="button" role="menuitem"') : '';
  if (!inMenu) showMenu(false);
}, 150);
const menu = $('ayMenu'), menuBtn = $('ayMenuBtn');
function showMenu(on) {
  menu.hidden = !on;
  menuBtn.classList.toggle('on', on);
  menuBtn.setAttribute('aria-expanded', on);
}
menuBtn.onclick = () => showMenu(menu.hidden);
document.addEventListener('click', e => { if (!menu.hidden && !e.target.closest('#ayMenu, #ayMenuBtn')) showMenu(false); }, true);
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !menu.hidden) { showMenu(false); menuBtn.focus(); } });
ui.chips.onclick = menu.onclick = e => {
  const b = e.target.closest('button[data-say]');
  if (!b || !conv.active) return;
  showMenu(false);
  if (conv.busy && speaking()) { conv.hushed = true; stopAudio(); }   // a tap answers now: she stops talking
  sendText(b.dataset.say);
};
$('ayForm').onsubmit = async e => {
  e.preventDefault();
  const t = ui.text.value.trim();
  ui.text.value = '';
  if (t && PANEL && !conv.voice) { toBot(t); return; }   // side panel: typing is for the bot, speaking is for her
  if (t && !conv.active) await openPanel();      // in the widget the box shows before she has started
  if (t) sendText(t);
};
if (EMBED && !PANEL) {
  $('ayStart').onclick = openPanel;
  ui.stage.appendChild(ui.fmic);                  // the mic switch rides on her video inside the widget
}

// Typing in the launcher card opens the panel and sends the message.
const quick = $('ayQuickText');
$('ayQuick').onsubmit = async e => {
  e.preventDefault();
  const t = quick.value.trim();
  quick.value = '';
  await openPanel();
  if (t) sendText(t);
};
quick.addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('ayQuick').requestSubmit(); }
});




/* ============ Side panel (panel.html): text first, voice on request ============ */
const voiced = () => !PANEL || conv.voice;
const panelUi = {};
const SUGGEST = [
  'Urooj account kis ke liye hai?',
  'Can I open an account without visiting a branch?',
  'Roshan Digital Account ke kya fayde hain?'
];
const ACTIONS = [
  ['Open an account', 'I want to open an account'], ['Apply for a card', 'I want to apply for a card'],
  ['Register a complaint', 'I want to register a complaint'], ['Request a callback', 'Please call me back']
];
const TEXT_HELLO = "Assalam o Alaikum! Tap \"Speak with UBL Digital Buddy\" to talk to me, or type your question below to chat with UBL Bot.";

function toWidget(what) { if (parent !== window) parent.postMessage({ ayesha: what }, '*'); }
// Typed text in the side panel goes to the bot: the widget switches to its chat window and sends it there.
function toBot(text) { if (parent !== window) parent.postMessage({ ayesha: 'to-bot', text }, '*'); }

async function startVoice() {
  if (!PANEL || conv.voice) return;
  conv.voice = true;
  document.body.classList.add('ay-voice');
  liveOpen();
  setMicUi();
  setStatus('connecting', 'Connecting…');
  const ctx = audio();                    // create/resume audio inside the click (browser rule)
  if (ctx.state !== 'running') ctx.resume().catch(() => { });
  await Promise.race([connectFace(), new Promise(r => setTimeout(r, 12000))]);
  if (!conv.voice) return;                 // ended while connecting
  bey.waveDue = bey.ready;
  prefetchVoice();
  sttStart();
  await micOn();
  if (conv.busy || !conv.voice) return;     // she is answering something typed: that answer is voiced instead
  conv.busy = true;
  try { await talk(T().voiceHello); } finally { await doneSpeaking(); becomeFree(); }
}

function stopVoice() {
  if (!PANEL || !conv.voice) return;
  conv.voice = false;
  document.body.classList.remove('ay-voice');
  liveEnd();
  sttStop();
  stopAudio();
  stopBey();                              // ends the video session at once (saves avatar minutes)
  micOff();
  setMicUi();
  setStatus('online', 'Online');
}

if (PANEL) {
  const panel = $('ayPanel');
  panel.insertAdjacentHTML('afterbegin', `
<div class="ay-sp-head">
  <div><b>Ayesha</b><small>UBL digital assistant</small></div>
  <button type="button" class="ay-sp-agent" id="ayAgent">Chat with UBL Bot</button>
  <button type="button" class="ay-sp-close" id="ayClose" aria-label="Close">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
</div>`);
  $('ayForm').insertAdjacentHTML('beforebegin', `
<div class="ay-sp-suggest" id="aySuggest">
  <div class="t"><span>Ask me things like:</span><button type="button" id="aySuggestX" aria-label="Hide suggestions">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>
  ${SUGGEST.map(q => `<button type="button" class="q">${q}</button>`).join('')}
</div>
<div class="ay-sp-actions" id="ayActions" hidden>
  ${ACTIONS.map(([label, text]) => `<button type="button" data-say="${text}">${label}</button>`).join('')}
</div>`);
  $('ayForm').insertAdjacentHTML('afterend',
    '<div class="ay-sp-privacy">Ayesha is an AI assistant and can make mistakes. Please don\'t share passwords, PINs or OTPs.</div>');
  panelUi.actions = $('ayActions');
  panelUi.suggest = $('aySuggest');
  ui.text.placeholder = 'Type a message for UBL Bot';
  // In a voice call the box is for her again; out of it, for the bot.
  const setBox = () => { ui.text.placeholder = conv.voice ? 'Type a message for Ayesha' : 'Type a message for UBL Bot'; };
  new MutationObserver(setBox).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  const hideSuggest = () => { panelUi.suggest.hidden = true; };
  $('aySuggestX').onclick = hideSuggest;
  panelUi.suggest.addEventListener('click', e => {
    const q = e.target.closest('button.q');
    if (q) { hideSuggest(); if (conv.voice) sendText(q.textContent); else toBot(q.textContent); }
  });
  panelUi.actions.addEventListener('click', e => {
    const b = e.target.closest('button[data-say]');
    if (!b || !conv.active) return;
    hideSuggest();
    if (conv.busy && speaking()) { conv.hushed = true; stopAudio(); }
    sendText(b.dataset.say);
  });
  $('ayForm').addEventListener('submit', hideSuggest);
  $('aySpeak').onclick = startVoice;
  $('ayEndVoice').onclick = stopVoice;
  $('ayAgent').onclick = () => { stopVoice(); toWidget('handover'); };
  $('ayClose').onclick = () => { stopVoice(); toWidget('panel-close'); };
  // The widget hides the panel (its launcher or close): she stops listening and talking.
  addEventListener('message', e => { if (e.source === parent && e.data?.ayesha === 'panel-hidden') stopVoice(); });
  // The conversation is open from the start, as a text chat.
  conv.active = true;
  document.body.classList.add('ay-open');
  setMicUi();
  setStatus('online', 'Online');
  bubble('ay-agent', TEXT_HELLO);
  conv.lastSaid = TEXT_HELLO;
}


/* ============ Branch screen (kiosk.html): controls for the kiosk page ============ */
if (KIOSK) {
  micPref.set(true);                                  // a kiosk has no one to switch the mic back on
  window.ayesha = {
    async start(lang) {
      if (lang === 'en' || lang === 'ur') conv.lang = lang;
      micPref.set(true);
      await openPanel();
    },
    // The customer walked away (or tapped End): end the call and wipe what was said, so the
    // next person at the screen starts clean.
    end() {
      if (conv.active) closePanel();
      ui.chat.innerHTML = '';
      conv.lang = 'en'; conv.lastSaid = conv.lastQuestion = '';
      LIVE.id = crypto.randomUUID?.() || String(Math.random()).slice(2) + Date.now();
    },
    ask(text) {
      if (!conv.active) return;
      if (conv.busy && speaking()) { conv.hushed = true; stopAudio(); }   // a tap answers now
      sendText(text);
    },
    sideClosed: () => { if (side.win) sideClosedByCustomer(); },
    busy: () => conv.active && (conv.busy || speaking() || !!stt.pending),
    lang: () => conv.lang
  };
}
