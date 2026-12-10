/* ===========================================================
   Ayesha's eyes and hands on the web page — the same authority as a
   person using the site, nothing more:

   - Eyes: reads what the page shows (headings, field labels, options,
     buttons, the "Question 2 / 4" counter, error messages), the way a
     screen reader does.
   - Hands: her own cursor glides to an element and clicks it, and types
     into fields one key at a time, using ordinary browser input events.

   It never calls the site's JavaScript or reads its variables — the form's
   script is a sealed module with nothing exposed. If a person couldn't do
   it on screen, neither can she.
   =========================================================== */

// How this site's widgets look (what a person learns by using the page once).
const SITE = {
  screen: 'main',
  section: '.stepper .step-item.active .lbl', sections: '.stepper .step-item .lbl',
  counter: '.qcount',
  title: 'h1, h2',
  field: '.field',
  dropdown: '.select', dropdownButton: '.select-display', option: '.opt',
  cards: '.pcards', card: '.pcard', cardName: 'h4',
  choices: '.choices', choice: '.choice',
  upload: '.upload',
  terms: '.terms',
  errors: '.field.invalid .err, #toast'
};

// Labels a person reads -> the question Ayesha asks for it. Anything not
// listed still works: she asks for it by its label.
const PLAYBOOK = [
  ['banking', /banking preference/i], ['debitcard', /debit card/i], ['chequebook', /cheque book/i],
  ['branchCity', /^city$/i, /branch/i], ['branchName', /^branch name$/i],
  ['fullName', /^full name$/i], ['cnic', /identity card number/i], ['cnicIssue', /date of issuance/i],
  ['cnicExpiry', /date of expiry/i], ['dob', /date of birth/i],
  ['fatherName', /father/i], ['motherName', /mother/i], ['gender', /^gender$/i], ['marital', /marital/i],
  ['placeOfBirth', /place of birth/i], ['nationality', /nationality/i], ['mobile', /mobile/i],
  ['email', /^email address$/i], ['address', /residential address/i], ['city', /^city$/i],
  ['idFront', /front of your identity/i], ['idBack', /back of your identity/i], ['selfie', /selfie/i],
  ['occupation', /^occupation$/i], ['employer', /employer/i], ['purpose', /purpose/i], ['income', /monthly credit/i],
  ['kinName', /next of kin name/i], ['kinRelation', /^relationship$/i],
  ['currency', /currency/i], ['smsAlerts', /sms/i], ['estatement', /e-statement/i], ['source', /^source$/i]
];

// The page she works on: this one, or (inside the UBL chat widget) the form page
// shown beside the widget, a same-site frame she reaches with attach().
let W = window;
const D = () => W.document;

const text = el => (el?.innerText ?? el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const visible = el => !!el && el.getClientRects().length > 0 && W.getComputedStyle(el).visibility !== 'hidden';
const $$ = (sel, root = D()) => [...root.querySelectorAll(sel)];
const sleep = ms => new Promise(r => setTimeout(r, ms));
// Pauses that are only for show. When the page isn't visible (another tab,
// window covered) the browser freezes animation and slows timers, so she
// skips the show and acts at once — otherwise she would stall until it is seen.
const pause = ms => (D().hidden ? Promise.resolve() : sleep(ms));
const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function keyFor(label, title) {
  const hit = PLAYBOOK.find(([, l, t]) => l.test(label) && (!t || t.test(title)));
  return hit ? hit[0] : slug(label);
}

// What kind of text a box wants, from what it shows (label, placeholder).
function typedKind(label, input) {
  if (input.tagName === 'TEXTAREA') return 'textarea';
  const hint = `${label} ${input.placeholder || ''}`;
  if (/identity card number|cnic/i.test(hint)) return 'cnic';
  if (/date|dd\/mm\/yyyy/i.test(hint)) return 'date';
  if (/mobile|phone|03xx/i.test(hint)) return 'tel';
  if (/email/i.test(hint)) return 'email';
  return 'text';
}

/* ============================== Eyes ============================== */
// Everything a person sees on the current screen.
function read() {
  const main = D().querySelector(SITE.screen);
  const title = text($$(SITE.title, main).find(visible));
  const section = text(D().querySelector(SITE.section));
  const counter = text(main?.querySelector(SITE.counter)).match(/(\d+)\s*\/\s*(\d+)/);
  const buttons = $$('button, a.btn, a[href="#"]', main).filter(visible);
  const s = {
    section, si: $$(SITE.sections).map(text).indexOf(section),        // position in the stepper
    title, n: counter ? +counter[1] : 0, total: counter ? +counter[2] : 0,
    fields: [], kind: 'question', terms: null, errors: []
  };
  s.id = `${section}|${s.n}/${s.total}|${title}`;

  if (/application submitted/i.test(title)) { s.kind = 'submitted'; return s; }
  if (!counter) { s.kind = buttons.length ? 'intro' : 'unknown'; return s; }
  const terms = main.querySelector(SITE.terms);
  if (terms && visible(terms)) { s.kind = 'review'; s.terms = terms; return s; }

  for (const box of $$(SITE.cards, main)) {
    const cards = $$(SITE.card, box);
    s.fields.push({ key: keyFor(title, title), label: title, kind: 'card', required: true,
      options: cards.map(c => text(c.querySelector(SITE.cardName))),
      value: text(cards.find(c => c.classList.contains('sel'))?.querySelector(SITE.cardName)) });
  }
  for (const box of $$(SITE.choices, main)) {
    const opts = $$(SITE.choice, box);
    s.fields.push({ key: keyFor(title, title), label: title, kind: 'choice', required: true,
      options: opts.map(text), value: text(opts.find(o => o.classList.contains('sel'))) });
  }
  for (const box of $$(SITE.field, main).filter(visible)) {
    const label = text(box.querySelector('label'));
    const base = { key: keyFor(label, title), label, required: box.dataset.required !== 'false' };
    const dd = box.querySelector(SITE.dropdown);
    if (dd) {
      const btn = dd.querySelector(SITE.dropdownButton);
      s.fields.push({ ...base, kind: 'select', options: $$(SITE.option, dd).map(o => o.textContent.trim()),
        value: btn.classList.contains('placeholder') ? '' : text(btn) });
      continue;
    }
    const input = box.querySelector('input[type=text], input:not([type]), textarea');
    if (!input) continue;
    const none = box.querySelector('input[type=checkbox]');
    s.fields.push({ ...base, kind: typedKind(label, input), format: input.placeholder || '',
      value: none?.checked ? 'No expiry' : input.value.trim(),
      ...(none ? { noneOption: text(none.closest('label')) || 'None' } : {}) });
  }
  for (const up of $$(SITE.upload, main)) {
    s.fields.push({ key: keyFor(title, title), label: title, kind: 'upload', required: true,
      value: up.classList.contains('filled') ? 'uploaded' : '' });
  }
  s.errors = $$(SITE.errors).filter(e => visible(e) && W.getComputedStyle(e).opacity !== '0').map(text).filter(Boolean);
  return s;
}

// The element a field lives in (looked up fresh: the page re-draws often).
function elementOf(key) {
  const main = D().querySelector(SITE.screen), title = text($$(SITE.title, main).find(visible));
  const group = main.querySelector(SITE.cards) || main.querySelector(SITE.choices) || main.querySelector(SITE.upload);
  if (group && keyFor(title, title) === key) return group;
  return $$(SITE.field, main).filter(visible).find(f => keyFor(text(f.querySelector('label')), title) === key) || null;
}

/* ============================ Cursor ============================ */
let cursor, ring;
function makeCursor() {
  cursor?.remove(); ring?.remove();
  cursor = D().createElement('div');
  cursor.className = 'ay-cursor';
  cursor.innerHTML = `<svg viewBox="0 0 24 24" width="26" height="26"><path d="M4 2.5 20 11l-7 1.8L9.6 20z" fill="#0b73b8" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg><span>Ayesha</span>`;
  ring = D().createElement('div');
  ring.className = 'ay-ring';
  D().body.append(ring, cursor);
}
makeCursor();

let at = { x: W.innerWidth - 120, y: W.innerHeight - 160 }, ringEl = null;
const place = () => { cursor.style.transform = `translate(${at.x}px, ${at.y}px)`; };
place();

function show() { cursor.classList.add('on'); }
function hide() { cursor.classList.remove('on'); pointAt(null); }

// Glide along a gentle arc, quick in the middle and slow at both ends.
function glide(x, y) {
  const from = { ...at }, dx = x - from.x, dy = y - from.y, dist = Math.hypot(dx, dy);
  if (dist < 2 || D().hidden) { at = { x, y }; place(); return Promise.resolve(); }
  const ms = Math.min(900, Math.max(280, 220 + dist * 0.55));
  const bend = Math.min(60, dist * 0.12), nx = -dy / dist * bend, ny = dx / dist * bend;
  const t0 = performance.now();
  return new Promise(done => {
    setTimeout(() => { at = { x, y }; place(); done(); }, ms + 150);   // never wait on paused frames
    const step = now => {
      const t = Math.min(1, (now - t0) / ms), e = t < .5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
      const arc = Math.sin(Math.PI * e);
      at = { x: from.x + dx * e + nx * arc, y: from.y + dy * e + ny * arc };
      place();
      t < 1 ? requestAnimationFrame(step) : done();
    };
    requestAnimationFrame(step);
  });
}

// Bring an element on screen like a person scrolling to it.
async function reveal(el) {
  const r = el.getBoundingClientRect();
  if (r.top >= 70 && r.bottom <= W.innerHeight - 30) return;
  if (D().hidden) { el.scrollIntoView({ block: 'center' }); return; }
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  let last = -1;
  for (let i = 0; i < 25; i++) {                     // until the page stops moving
    await sleep(60);
    if (D().hidden) break;
    const top = el.getBoundingClientRect().top;
    if (Math.abs(top - last) < 0.5) break;
    last = top;
  }
}

// Point the cursor at a field and draw a ring around it (no change to the page).
async function pointAt(target) {
  ringEl = typeof target === 'string' ? elementOf(target) : target;
  ring.classList.toggle('on', !!ringEl);
  if (!ringEl) return;
  await reveal(ringEl);
  const r = ringEl.getBoundingClientRect();
  await glide(r.left + Math.min(r.width - 12, 40), r.top + Math.min(r.height / 2, 30));
}
(function follow() {                                 // keep the ring on its element while the page moves
  if (ringEl) {
    if (!ringEl.isConnected) ringEl = null;
    const r = ringEl?.getBoundingClientRect();
    if (r) Object.assign(ring.style, { left: r.left - 8 + 'px', top: r.top - 8 + 'px', width: r.width + 16 + 'px', height: r.height + 16 + 'px' });
    ring.classList.toggle('on', !!ringEl);
  }
  requestAnimationFrame(follow);
})();

// While her hands are busy (and a moment after), page events are hers: a
// checkbox she ticks makes the browser itself send "input"/"change" events,
// which must not be mistaken for the customer.
let acting = 0, actingUntil = 0;
const isActing = () => acting > 0 || performance.now() < actingUntil;
const hands = fn => async (...args) => {
  acting++;
  try { return await fn(...args); } finally { acting--; actingUntil = performance.now() + 400; }
};

// A real-looking click: move there, press, release — the browser's own events.
async function click(el) {
  await reveal(el);
  const r = el.getBoundingClientRect();
  const x = r.left + r.width / 2, y = r.top + Math.min(r.height / 2, 28);
  await glide(x, y);
  cursor.classList.add('press');
  const opts = { bubbles: true, cancelable: true, composed: true, view: W, clientX: x, clientY: y, button: 0 };
  el.dispatchEvent(new W.PointerEvent('pointerdown', { ...opts, pointerType: 'mouse' }));
  el.dispatchEvent(new W.MouseEvent('mousedown', opts));
  await pause(90);
  el.dispatchEvent(new W.PointerEvent('pointerup', { ...opts, pointerType: 'mouse' }));
  el.dispatchEvent(new W.MouseEvent('mouseup', opts));
  if (el.matches('input, textarea')) el.focus();
  el.dispatchEvent(new W.MouseEvent('click', opts));
  cursor.classList.remove('press');
  await pause(160);                                  // let the page react, like a person would wait
}

// Typing: one key at a time, through the browser's normal input events.
const setValue = (el, v) => Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, v);
async function typeInto(el, value) {
  await click(el);
  if (el.value) {                                    // select what's there and delete it
    el.select();
    el.dispatchEvent(new W.KeyboardEvent('keydown', { key: 'Backspace', bubbles: true }));
    setValue(el, '');
    el.dispatchEvent(new W.InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }));
    await pause(120);
  }
  for (const ch of value) {
    el.dispatchEvent(new W.KeyboardEvent('keydown', { key: ch, bubbles: true }));
    setValue(el, el.value + ch);
    el.dispatchEvent(new W.InputEvent('input', { bubbles: true, inputType: 'insertText', data: ch }));
    el.dispatchEvent(new W.KeyboardEvent('keyup', { key: ch, bubbles: true }));
    await pause(45 + Math.random() * 55 + (ch === ' ' ? 40 : 0));
  }
}

/* ============================= Hands ============================= */
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// Pick an option: a card, a button-like choice, or an entry in a dropdown.
async function choose(key, option) {
  const box = elementOf(key);
  if (!box) return { error: `"${key}" is not on screen` };
  const pick = list => list.find(el => norm(text(el.querySelector?.(SITE.cardName) || el) || el.textContent) === norm(option));
  const dd = box.querySelector?.(SITE.dropdown) || (box.matches(SITE.dropdown) ? box : null);
  if (dd) {
    await click(dd.querySelector(SITE.dropdownButton));          // open the list
    await pause(150);
    const opt = $$(SITE.option, elementOf(key) || dd).find(o => norm(o.textContent) === norm(option));
    if (!opt) return { error: `no option "${option}"` };
    opt.scrollIntoView({ block: 'nearest', behavior: D().hidden ? 'auto' : 'smooth' });   // scroll inside the list
    await pause(250);
    await click(opt);
  } else {
    const el = pick($$(`${SITE.card}, ${SITE.choice}`, box));
    if (!el) return { error: `no option "${option}"` };
    await click(el);
  }
  return check(key);
}

// Type a value into a text box.
async function type(key, value) {
  const box = elementOf(key), input = box?.querySelector('input[type=text], input:not([type]), textarea');
  if (!input) return { error: `"${key}" is not a text box on screen` };
  await typeInto(input, value);
  return check(key);
}

// Tick a box next to a field (e.g. "No Expiry Date.").
async function tick(key) {
  const cb = elementOf(key)?.querySelector('input[type=checkbox]');
  if (!cb) return { error: 'no checkbox' };
  if (!cb.checked) await click(cb);
  return check(key);
}

// What the screen now shows for that field.
function check(key) {
  const f = read().fields.find(x => x.key === key);
  return f?.value ? { ok: true, value: f.value } : { error: 'the field still looks empty' };
}

const button = re => $$('button, a.btn', D().querySelector(SITE.screen)).filter(visible).find(b => re.test(text(b)));

// Press the page's forward button, then see whether the page moved on.
async function next() {
  const before = read().id, b = button(/^(next|continue|let'?s begin|review)\b/i);
  if (!b) return { moved: false, errors: ['no Next button'] };
  await click(b);
  await pause(120);
  const now = read();
  return now.id !== before ? { moved: true, screen: now } : { moved: false, errors: now.errors };
}

// On the final review page: press "Submit Application" (only after the customer ticked the terms).
async function submit() {
  const b = button(/^submit application/i);
  if (!b) return { submitted: false };
  await click(b);
  await pause(300);
  return { submitted: read().kind === 'submitted' };
}

async function back() {
  const b = button(/^back$/i);
  if (!b) return { moved: false };
  await click(b);
  return { moved: true, screen: read() };
}

// On the final review page: the section's "Edit" link.
async function edit(section) {
  const h = $$('h4', D().querySelector(SITE.screen)).find(h => norm(text(h)).startsWith(norm(section)));
  const a = h && $$('a', h).find(a => /edit/i.test(text(a)));
  if (!a) return false;
  await click(a);
  return true;
}

// Work on another page from now on (the form beside the widget), or back on this one.
function attach(win = window) {
  W = win;
  makeCursor();
  at = { x: W.innerWidth - 60, y: W.innerHeight / 2 };
  place();
  ringEl = null;
}

// Fill one box of a simple form (the complaint / callback / card forms) by hand:
// type into a text box, or pick an entry of a list.
async function fillBox(el, value) {
  if (!el) return;
  if (el.tagName === 'SELECT') {
    await click(el);
    Object.getOwnPropertyDescriptor(W.HTMLSelectElement.prototype, 'value').set.call(el, value);
    el.dispatchEvent(new W.Event('input', { bubbles: true }));
    el.dispatchEvent(new W.Event('change', { bubbles: true }));
    await pause(200);
    return;
  }
  await typeInto(el, value);
  el.dispatchEvent(new W.Event('change', { bubbles: true }));
}

export const Web = {
  attach, fillBox: hands(fillBox), pressBox: hands(click),
  read, pointAt, show, hide, isActing,
  choose: hands(choose), type: hands(type), tick: hands(tick), next: hands(next), back: hands(back), edit: hands(edit), submit: hands(submit)
};
