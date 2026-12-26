/* ===========================================================
   Branch screen (kiosk.html): attract screen, what Ayesha is talking
   about shown below her (cards, cheque book: benefits and charges),
   forms in the same space, and back to the attract screen when the
   customer walks away. Ayesha herself is agent.js (window.ayesha).
   =========================================================== */
import { DEBIT, CREDIT, ALL_CARDS, CHEQUE, SOURCE, pkr, match, facts } from './catalog.js';

const $ = id => document.getElementById(id);
const IDLE_MS = 60000, STILL_S = 10, RELOAD_AFTER_MS = 30 * 60e3;
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const ur = () => window.ayesha?.lang() === 'ur';

/* ---------------- visuals ---------------- */
const CHIP = '<svg class="kc-chip" viewBox="0 0 40 30" aria-hidden="true"><rect x=".5" y=".5" width="39" height="29" rx="5" fill="url(#kcg)" stroke="#a8873a"/><path d="M0 10h13M0 20h13M27 10h13M27 20h13M13 0v30M27 0v30M13 15h14" stroke="#8a6d2b" stroke-width="1" fill="none"/><defs><linearGradient id="kcg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f6dc8b"/><stop offset=".5" stop-color="#d8b25a"/><stop offset="1" stop-color="#f3d27c"/></linearGradient></defs></svg>';
const WAVES = '<svg class="kc-nfc" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M8.5 7.5a6 6 0 0 1 0 9M12 5a9.5 9.5 0 0 1 0 14M15.5 2.8a13 13 0 0 1 0 18.4"/></svg>';
const net = n => n === 'Mastercard'
  ? '<span class="kc-net mc"><i></i><i></i><b>mastercard</b></span>'
  : `<span class="kc-net n-${n.toLowerCase()}">${n === 'VISA' ? 'VISA' : n}</span>`;
export function cardFace(c, extra = '') {
  return `<div class="kc t-${c.theme} ${extra}" role="img" aria-label="${esc(c.name)}">
    <div class="kc-shine"></div>
    <div class="kc-top"><span class="kc-logo">UBL</span><span class="kc-tier">${esc(c.tier === 'Classic' && !c.credit ? '' : c.tier)}</span></div>
    <div class="kc-mid">${CHIP}${WAVES}</div>
    <div class="kc-num">•••• •••• •••• 2027</div>
    <div class="kc-bot"><span class="kc-kind">${c.credit ? 'CREDIT' : 'DEBIT'}<small>${esc(c.short)}</small></span>${net(c.network)}</div>
  </div>`;
}
function chequeBook() {
  return `<div class="kq" role="img" aria-label="UBL cheque book">
    <div class="kq-cover"><span class="kc-logo">UBL</span><b>Cheque Book</b><small class="ur">چیک بک</small></div>
    <div class="kq-leaf l3"></div><div class="kq-leaf l2"></div>
    <div class="kq-leaf l1">
      <div class="kq-row"><span class="kc-logo sm">UBL</span><small>United Bank Limited</small><span class="kq-date">Date <i></i></span></div>
      <div class="kq-line">Pay <i></i> or bearer</div>
      <div class="kq-line">Rupees <i></i><span class="kq-amt">Rs.</span></div>
      <div class="kq-sign"><i></i><small>Signature</small></div>
      <div class="kq-micr">⑈001234⑈ 0211⑆ 0123456789⑈</div>
    </div>
  </div>`;
}

/* ---------------- views ---------------- */
const show = $('kShow');
let current = { key: 'home', m: null };
const benefitsList = items => `<ul class="k-benefits">${items.map(b => `<li>${esc(b)}</li>`).join('')}</ul>`;
const limitsList = c => !c.limits ? '' : `<div class="k-limits">
  <div><small>ATM / day</small><b>${pkr(c.limits.atm)}</b></div>
  <div><small>Shopping &amp; online / day</small><b>${pkr(c.limits.pos)}</b></div>
  ${c.limits.ift ? `<div><small>Fund transfer / day</small><b>${pkr(c.limits.ift)}</b></div>` : ''}</div>`;
const chargesTable = rows => `<table class="k-charges"><tbody>${rows.map(([a, b]) => `<tr><th>${esc(a)}</th><td>${esc(b)}</td></tr>`).join('')}</tbody></table>`;
const cardRows = c => c.credit
  ? [['Annual fee (primary card)', pkr(c.annual)], ['Supplementary card', pkr(c.supp)], ['Annual fee reversed if you spend', `${pkr(c.waive)} in 2 months`]]
  : [['Issuance fee', pkr(c.fees[0])], ['Annual fee', pkr(c.fees[1])], ['Card replacement', pkr(c.fees[2])], ['Supplementary card', pkr(c.fees[3])]];

const VIEWS = {
  home() {
    const fan = [DEBIT[0], DEBIT[6], CREDIT[2], DEBIT[7]];
    return `<div class="k-home">
      <div class="k-fan">${fan.map((c, i) => cardFace(c, 'f' + i)).join('')}</div>
      <h2>What would you like to know?<span class="ur">آپ کیا جاننا چاہیں گے؟</span></h2>
      <div class="k-try">${[
        ['PayPak card ki annual fee kya hai?', 'paypak'], ['Which credit card gives airport lounges?', 'cc-platinum'],
        ['Cheque book kaise milegi?', 'cheque'], ['Premium Plus card ki daily limit?', 'premiumplus']
      ].map(([q]) => `<button type="button" data-ask="${esc(q)}">“${esc(q)}”</button>`).join('')}</div>
    </div>`;
  },
  grid(title, urTitle, cards) {
    return `<div class="k-gridview">
      <h2>${title}<span class="ur">${urTitle}</span></h2>
      <div class="k-grid">${cards.map(c => `<button type="button" class="k-gcard" data-card="${c.id}">
        ${cardFace(c)}
        <b>${esc(c.short)}</b>
        <span>${c.credit ? 'Annual fee ' + pkr(c.annual) : 'Annual fee ' + pkr(c.fees[1])}</span>
        ${c.limits ? `<small>ATM ${pkr(c.limits.atm)} / day</small>` : c.credit ? `<small>Reversed on ${pkr(c.waive)} spend</small>` : '<small>&nbsp;</small>'}
      </button>`).join('')}</div>
      <p class="k-source">${esc(SOURCE)} Tap a card for details.</p>
    </div>`;
  },
  card(c) {
    return `<div class="k-detail">
      <div class="k-top"><div class="k-hero">${cardFace(c, 'big')}</div>
        <div><h2>${esc(c.name)}<span class="ur">${esc(c.ur)}</span></h2>
        <div class="k-tags"><span>${c.credit ? 'Credit card' : 'Debit card'}</span><span>${esc(c.tier)} category</span><span>${esc(c.network)}</span></div></div></div>
      ${limitsList(c)}
      <div class="k-cols">
        <section><h3>Benefits <span class="ur">فوائد</span></h3>${benefitsList(c.benefits)}</section>
        <section><h3>Charges <span class="ur">چارجز</span></h3>${chargesTable(cardRows(c))}</section>
      </div>
      <p class="k-source">${esc(SOURCE)}</p>
      <div class="k-actions"><button type="button" data-ask-apply="1">Apply for this card · <span class="ur">اپلائی کریں</span></button>
        <button type="button" class="ghost" data-view="${c.credit ? 'credit' : 'debit'}">All ${c.credit ? 'credit' : 'debit'} cards</button></div>
    </div>`;
  },
  cheque() {
    return `<div class="k-detail">
      <div class="k-top cheque"><div class="k-hero">${chequeBook()}</div>
        <div><h2>${esc(CHEQUE.name)}<span class="ur">${esc(CHEQUE.ur)}</span></h2></div></div>
      <div class="k-cols one">
        <section><h3>Good to know <span class="ur">اہم معلومات</span></h3>${benefitsList(CHEQUE.benefits)}</section>
        <section><h3>Charges <span class="ur">چارجز</span></h3>${chargesTable(CHEQUE.rows)}</section>
      </div>
      <p class="k-source">${esc(SOURCE)}</p>
    </div>`;
  }
};
const keyOf = m => !m ? 'home' : m.view === 'card' ? 'card:' + m.item.id : m.view;
function render(m, force = false) {
  const key = keyOf(m);
  if (key === current.key && !force) return;
  current = { key, m };
  const html = !m ? VIEWS.home()
    : m.view === 'card' ? VIEWS.card(m.item)
    : m.view === 'cheque' ? VIEWS.cheque()
    : m.view === 'debit' ? VIEWS.grid('UBL Debit Cards', 'یو بی ایل ڈیبٹ کارڈز', DEBIT)
    : m.view === 'credit' ? VIEWS.grid('UBL Credit Cards', 'یو بی ایل کریڈٹ کارڈز', CREDIT)
    : VIEWS.grid('UBL Cards', 'یو بی ایل کارڈز', ALL_CARDS);
  show.classList.remove('in');
  show.innerHTML = html;
  show.scrollTop = 0;
  void show.offsetWidth;                                   // restart the entrance animation
  show.classList.add('in');
}

// Ayesha asks this before each answer: show what the customer asked about, and give
// her the same figures. A follow-up with no product in it ("aur iski fees?") keeps
// what is on the screen.
let lastHeard = '';
window.ayKiosk = {
  screenFacts(text) {
    const m = match(text);
    if (m) render(m);
    lastHeard = text;
    return facts(current.m);
  },
  openSide(url) {
    side.innerHTML = '';
    const f = document.createElement('iframe');
    f.name = 'ayesha-side'; f.title = 'Form'; f.src = url;
    side.appendChild(f);
    side.hidden = false;
    document.body.classList.add('k-form');
    return true;
  },
  sideWindow: () => side.querySelector('iframe')?.contentWindow || null,
  closeSide() { side.hidden = true; side.innerHTML = ''; document.body.classList.remove('k-form'); }
};
const side = $('kSide');
// The customer closed the form (its X): close it and tell her.
addEventListener('message', e => {
  if (e.data?.ayesha === 'side-close' && e.source === window.ayKiosk.sideWindow()) { window.ayKiosk.closeSide(); window.ayesha?.sideClosed(); }
});

addEventListener('ay:heard', e => { activity(); const m = match(e.detail.text); if (m) render(m); });
addEventListener('ay:said', e => {
  activity();
  if (!match(e.detail.heard) && current.key === 'home') { const m = match(e.detail.said); if (m) render(m); }   // she named it
});

/* ---------------- tiles ---------------- */
const TILES = [
  ['debit', 'Debit cards', 'ڈیبٹ کارڈز', 'Tell me about UBL debit cards', 'UBL ke debit cards ke baare mein batayein', 'card'],
  ['credit', 'Credit cards', 'کریڈٹ کارڈز', 'Tell me about UBL credit cards', 'UBL ke credit cards ke baare mein batayein', 'credit'],
  ['cheque', 'Cheque book', 'چیک بک', 'How can I get a cheque book, and what are the charges?', 'Cheque book kaise milegi aur is ke charges kya hain?', 'cheque'],
  ['', 'Open account', 'اکاؤنٹ کھولیں', 'I want to open an account', 'Mujhe account kholna hai', 'account'],
  ['', 'Complaint', 'شکایت', 'I want to register a complaint', 'Mujhe complaint darj karwani hai', 'complaint'],
  ['', 'Call me back', 'کال بیک', 'Please call me back', 'Mujhe call back chahiye', 'phone']
];
const ICONS = {
  card: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M2.5 9.5h19M6 15h4"/></svg>',
  credit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="4.5" y="3" width="17" height="12" rx="2.2"/><rect x="2.5" y="8" width="17" height="12" rx="2.2" fill="#fff"/><path d="M2.5 12h17M6 17h4"/></svg>',
  cheque: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="2.5" y="6" width="19" height="12" rx="1.5"/><path d="M6 10h7M6 14h4M15 14h3"/></svg>',
  account: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="8" r="4"/><path d="M4 21c1-4.5 4.5-6.5 8-6.5s7 2 8 6.5"/></svg>',
  complaint: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 5h16v11H9l-5 4z"/><path d="M12 8v3.5M12 13.6v.1"/></svg>',
  phone: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M5 3h3.5l1.8 4.6-2.3 1.4a11 11 0 0 0 7 7l1.4-2.3L21 15.5V19a2 2 0 0 1-2 2A17 17 0 0 1 3 5a2 2 0 0 1 2-2z"/></svg>',
  end: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>'
};
const tiles = $('kTiles');
tiles.innerHTML = TILES.map(([view, en, u, , , icon], i) =>
  `<button type="button" data-tile="${i}">${ICONS[icon]}<b>${en}</b><span class="ur">${u}</span></button>`).join('')
  + `<button type="button" class="end" id="kEnd">${ICONS.end}<b>End</b><span class="ur">ختم کریں</span></button>`;
tiles.addEventListener('click', e => {
  const b = e.target.closest('button[data-tile]');
  if (!b) return;
  const [view, , , qEn, qUr] = TILES[+b.dataset.tile];
  if (view) render({ view });
  ask(ur() ? qUr : qEn);
});
$('kEnd').onclick = () => endSession();

// Taps inside the showcase: a card in a grid, a suggested question, "apply".
show.addEventListener('click', e => {
  const g = e.target.closest('[data-card]'), q = e.target.closest('[data-ask]'), v = e.target.closest('[data-view]');
  if (g) {
    const c = ALL_CARDS.find(x => x.id === g.dataset.card);
    render({ view: 'card', item: c });
    ask(ur() ? `${c.name} ke baare mein batayein` : `Tell me about the ${c.name}`);
  } else if (q) ask(q.dataset.ask);
  else if (v) render({ view: v.dataset.view });
  else if (e.target.closest('[data-ask-apply]')) ask(ur() ? 'Mujhe yeh card apply karna hai' : 'I want to apply for this card');
});
function ask(text) { activity(); window.ayesha?.ask(text); }

/* ---------------- attract screen, start, idle, end ---------------- */
const attract = $('kAttract'), still = $('kStill');
$('kAttractCards').innerHTML = [DEBIT[0], DEBIT[6], CREDIT[2], DEBIT[7], CREDIT[1]].map((c, i) => cardFace(c, 'a' + i)).join('');
const BUBBLES = ['Assalam o Alaikum! 👋', 'السلام علیکم! میں عائشہ ہوں', 'Ask me about debit &amp; credit cards', 'کارڈ کی فیس جاننی ہے؟ مجھ سے پوچھیں', 'Need a cheque book?', 'Tap below to talk to me'];
let bi = 0;
const bubble = $('kBubble');
const nextBubble = () => { bubble.classList.remove('in'); setTimeout(() => { bubble.innerHTML = BUBBLES[bi++ % BUBBLES.length]; bubble.classList.toggle('ur', /[\u0600-\u06ff]/.test(bubble.textContent)); bubble.classList.add('in'); }, 250); };
nextBubble(); setInterval(() => { if (!attract.hidden) nextBubble(); }, 3500);

let last = Date.now(), attractSince = Date.now(), stillTimer = 0, starting = false;
function activity() { last = Date.now(); if (!still.hidden) hideStill(); }
['pointerdown', 'keydown'].forEach(t => addEventListener(t, activity, true));

attract.addEventListener('click', async e => {
  const b = e.target.closest('button[data-lang]');
  if (starting) return;
  starting = true;
  attract.classList.add('leaving');
  render(null, true);
  activity();
  setTimeout(() => { attract.hidden = true; attract.classList.remove('leaving'); }, 450);
  try { await window.ayesha.start(b ? b.dataset.lang : 'ur'); } finally { starting = false; activity(); }
});

function endSession() {
  hideStill();
  window.ayKiosk.closeSide();
  window.ayesha?.end();
  render(null, true);
  attract.hidden = false;
  attractSince = Date.now();
}
function hideStill() { still.hidden = true; clearInterval(stillTimer); stillTimer = 0; }
$('kStillYes').onclick = () => { hideStill(); activity(); };

setInterval(() => {
  if (attract.hidden) {
    if (window.ayesha?.busy() || starting) { last = Math.max(last, Date.now() - 5000); return; }   // she is talking or listening to an answer
    if (still.hidden && Date.now() - last > IDLE_MS) {
      let n = STILL_S;
      $('kStillN').textContent = n;
      still.hidden = false;
      stillTimer = setInterval(() => { n--; $('kStillN').textContent = n; if (n <= 0) endSession(); }, 1000);
    }
  } else if (Date.now() - attractSince > RELOAD_AFTER_MS && navigator.onLine) location.reload();   // a fresh page every half hour of waiting
}, 1000);

/* ---------------- clock ---------------- */
const clock = $('kClock');
const tick = () => { clock.textContent = new Date().toLocaleString('en-PK', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }); };
tick(); setInterval(tick, 15000);

render(null, true);
// Keep the screen awake while the kiosk page is open (where the browser allows it).
const wake = () => navigator.wakeLock?.request('screen').catch(() => { });
wake(); document.addEventListener('visibilitychange', () => { if (!document.hidden) wake(); });

// The message box under her: bilingual hint.
const box = $('ayText');
if (box) box.placeholder = 'Type your message · اپنا پیغام لکھیں';
// A typed question shows its card at once, even if she is still finishing a sentence.
$('ayForm')?.addEventListener('submit', () => { const m = match(box?.value); if (m) render(m); activity(); }, true);
