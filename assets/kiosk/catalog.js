/* ===========================================================
   What the branch screen can show: UBL cards and cheque books.
   Figures: UBL Schedule of Bank Charges, January to June 2027
   (debit cards page 34, credit cards pages 38-39, cheque books
   page 4 / Ameen page 66); limits and benefits: the UBL product
   pages in Ayesha's bank knowledge base. Update here when the
   SOC changes; Ayesha is given the same lines (screenFacts) so
   she says what the screen shows.
   =========================================================== */
export const SOURCE = 'UBL Schedule of Bank Charges, Jan–Jun 2027. Fee waivers may apply on your account. Charges may change; please confirm at the counter.';

// fees: [issuance, annual, replacement, supplementary] in PKR (null = not applicable)
const DEBIT = [
  { id: 'paypak', name: 'UBL PayPak Debit Card', short: 'PayPak', tier: 'Classic', theme: 'paypak', network: 'PayPak',
    ur: 'یو بی ایل پے پاک ڈیبٹ کارڈ',
    fees: [2000, 2000, 2000, 1200],
    limits: { atm: 100000, pos: 150000, ift: 250000 },
    benefits: ['Pakistan’s local card scheme, powered by PayPak-1Link', 'Cash and shopping anywhere in Pakistan, 24/7', 'Lowest annual fee of our debit cards'],
    words: /pay ?pak|پے ?پاک/i },
  { id: 'unionpay', name: 'UBL UnionPay Debit Card', short: 'UnionPay', tier: 'Classic', theme: 'unionpay', network: 'UnionPay',
    ur: 'یو بی ایل یونین پے ڈیبٹ کارڈ',
    fees: [2500, 2500, 2000, 1500],
    limits: { atm: 200000, pos: 300000, ift: 300000 },
    benefits: ['Local and international use', 'ATM withdrawal up to PKR 200,000 a day', 'Shopping and e-commerce up to PKR 300,000 a day'],
    words: /union ?pay|یونین/i },
  { id: 'premium', name: 'UBL VISA Premium Debit Card', short: 'VISA Premium', tier: 'Premium', theme: 'premium', network: 'VISA',
    ur: 'یو بی ایل ویزا پریمیم ڈیبٹ کارڈ',
    fees: [3000, 3000, 2000, 1500],
    limits: { atm: 200000, pos: 300000 },
    benefits: ['Cash from 10,000+ ATMs in Pakistan and 1.5 million+ worldwide', 'ATM up to PKR 200,000 and shopping up to PKR 300,000 a day', 'Alliance discounts at partner outlets'],
    words: /\b(visa )?premium(?! plus)( visa)?( debit)?\b|پریمیم(?! پلس)/i },
  { id: 'mastercard', name: 'UBL Mastercard Premium Debit Card', short: 'Mastercard Premium', tier: 'Premium', theme: 'mastercard', network: 'Mastercard',
    ur: 'یو بی ایل ماسٹر کارڈ پریمیم ڈیبٹ کارڈ',
    fees: [3000, 3000, 2000, 1500],
    benefits: ['Premium category debit card on the Mastercard network', 'Use at ATMs and shops in Pakistan and abroad'],
    words: /master ?card|ماسٹر/i },
  { id: 'urooj', name: 'UBL VISA Urooj Debit Card', short: 'Urooj', tier: 'Premium', theme: 'urooj', network: 'VISA',
    ur: 'یو بی ایل ویزا عروج ڈیبٹ کارڈ',
    fees: [3000, 3000, 2000, 1500],
    benefits: ['The debit card of the UBL Urooj account', 'Built around the banking and lifestyle needs of women'],
    words: /urooj|عروج/i, needsCard: true },
  { id: 'freelancer', name: 'UBL VISA Freelancer Debit Card', short: 'Freelancer', tier: 'Premium', theme: 'freelancer', network: 'VISA',
    ur: 'یو بی ایل ویزا فری لانسر ڈیبٹ کارڈ',
    fees: [3000, 3000, 2000, 1500],
    benefits: ['The debit card of the UBL Freelancer account', 'For freelancers’ financial and lifestyle needs'],
    words: /free ?lancer|فری ?لانسر/i, needsCard: true },
  { id: 'premiumplus', name: 'UBL VISA Premium Plus Debit Card', short: 'VISA Premium Plus', tier: 'Gold', theme: 'gold', network: 'VISA',
    ur: 'یو بی ایل ویزا پریمیم پلس ڈیبٹ کارڈ',
    fees: [4000, 4000, 2000, 2500],
    limits: { atm: 400000, pos: 500000, ift: 500000 },
    benefits: ['Higher daily limits: ATM PKR 400,000', 'Shopping and e-commerce up to PKR 500,000 a day', 'Fund transfers up to PKR 500,000 a day', 'On conventional and UBL Ameen accounts'],
    words: /premium ?plus|پریمیم پلس|gold (debit|category)/i },
  { id: 'infinite', name: 'UBL VISA Infinite Debit Card', short: 'VISA Infinite', tier: 'Priority', theme: 'infinite', network: 'VISA',
    ur: 'یو بی ایل ویزا انفینٹ ڈیبٹ کارڈ',
    fees: [45000, 45000, 2000, 45000],
    limits: { atm: 1000000, pos: 5000000, ift: 5000000 },
    benefits: ['Free with Signature Priority Banking', '1,200+ airport lounges worldwide (Visa Airport Companion app, after spending USD 5 abroad)', 'Up to 40% discounts at top outlets', 'Global concierge, travel insurance, buyer’s protection'],
    words: /infinite|انفینٹ|priority/i }
];

const CREDIT = [
  { id: 'cc-classic', name: 'UBL Visa Classic Credit Card', short: 'Visa Classic', tier: 'Classic', theme: 'cc-classic', network: 'VISA', credit: true,
    ur: 'یو بی ایل ویزا کلاسک کریڈٹ کارڈ',
    annual: 6000, supp: 3000, waive: 50000,
    benefits: ['Our starter credit card', 'Annual fee reversed when you spend PKR 50,000 in 2 months', 'Supplementary cards for your family'],
    words: /classic|کلاسک/i },
  { id: 'cc-gold', name: 'UBL Visa Gold Credit Card', short: 'Visa Gold', tier: 'Gold', theme: 'cc-gold', network: 'VISA', credit: true,
    ur: 'یو بی ایل ویزا گولڈ کریڈٹ کارڈ',
    annual: 12000, supp: 6000, waive: 100000,
    benefits: ['A higher-tier Visa credit card', 'Annual fee reversed when you spend PKR 100,000 in 2 months', 'Supplementary cards for your family'],
    words: /\bgold\b|گولڈ/i },
  { id: 'cc-platinum', name: 'UBL Visa Platinum Credit Card', short: 'Visa Platinum', tier: 'Platinum', theme: 'cc-platinum', network: 'VISA', credit: true,
    ur: 'یو بی ایل ویزا پلاٹینم کریڈٹ کارڈ',
    annual: 22000, supp: 11000, waive: 300000,
    benefits: ['Free CIP lounges with a guest at Karachi, Lahore, Islamabad and Multan airports (international travel)', 'Optional Priority Pass: 1,000+ airport lounges worldwide', 'Privileged pricing at leading merchants and Visa discounts worldwide', 'Annual fee reversed when you spend PKR 300,000 in 2 months'],
    words: /platinum|پلاٹینم|lounge/i }
];

export const CHEQUE = {
  id: 'cheque', name: 'UBL Cheque Book', ur: 'یو بی ایل چیک بک',
  rows: [
    ['Cheque book issuance', 'Free on many accounts (for example UBL Ameen Asaan Current, Mukammal Saving, Zindagi); depends on your account'],
    ['Customised cheque book, 9.5″ × 3.75″', 'Rs 11.00 per cheque'],
    ['Customised cheque book, A4 (9″ × 12″)', 'Rs 14.30 per cheque'],
    ['Customised cheque book, 2.85″ × 8.5″', 'Rs 8.25 per cheque'],
    ['Stop payment (UBL Ameen, PKR account)', 'Rs 600 per instruction'],
    ['Cheque returned unpaid (customer’s fault)', 'PKR 1,000']
  ],
  benefits: ['Ask for it when you open your account, or at any UBL branch', 'Customised sizes are charged at actual cost, taxes included'],
  words: /cheque|check ?book|chequebook|chek ?book|چیک/i
};

export const ALL_CARDS = [...DEBIT, ...CREDIT];
export { DEBIT, CREDIT };

export const pkr = n => n == null ? '—' : n === 0 ? 'Free' : 'PKR ' + n.toLocaleString('en-PK');
const lakh = n => n >= 1e6 ? (n / 1e6) + ' million' : n.toLocaleString('en-PK');

/* What the customer (or Ayesha) talked about → what the screen shows.
   Returns { view: 'card', item } | { view: 'debit' | 'credit' | 'cards' | 'cheque' } | null. */
export function match(text) {
  const t = String(text || '');
  if (CHEQUE.words.test(t)) return { view: 'cheque' };
  const credit = /credit|کریڈٹ/i.test(t), debit = /debit|atm card|ڈیبٹ/i.test(t);
  // A named card (the credit-card names only when the customer isn't clearly on debit cards).
  // "Premium" last: "Mastercard Premium" and "Premium Plus" are other cards.
  const order = [...DEBIT.filter(c => c.id !== 'premium'), DEBIT.find(c => c.id === 'premium')];
  const saysCard = /\bcards?\b|کارڈ/i.test(t);
  for (const c of order) if (c.words.test(t) && (!c.needsCard || saysCard) && !(credit && !debit && c.id !== 'infinite')) return { view: 'card', item: c };
  if (!debit) for (const c of CREDIT) if (c.words.test(t)) return { view: 'card', item: c };
  if (credit) return { view: 'credit' };
  if (debit) return { view: 'debit' };
  if (/\bcards?\b|کارڈ/i.test(t)) return { view: 'cards' };
  return null;
}

// The same facts as text, for Ayesha's prompt.
export function facts(m) {
  if (!m) return '';
  const card = c => c.credit
    ? `${c.name}: primary card annual fee ${pkr(c.annual)}; supplementary card ${pkr(c.supp)}; annual fee reversed if you spend PKR ${lakh(c.waive)} in 2 months. ${c.benefits.join('. ')}.`
    : `${c.name} (${c.tier} category): issuance ${pkr(c.fees[0])}, annual fee ${pkr(c.fees[1])}, replacement ${pkr(c.fees[2])}, supplementary card ${pkr(c.fees[3])}`
      + (c.limits ? `; daily limits: ATM PKR ${lakh(c.limits.atm)}, shopping/e-commerce PKR ${lakh(c.limits.pos)}${c.limits.ift ? ', fund transfer PKR ' + lakh(c.limits.ift) : ''}` : '')
      + `. ${c.benefits.join('. ')}.`;
  const note = '\n(Source: UBL Schedule of Bank Charges Jan-Jun 2027; fee waivers may apply depending on the account.)';
  if (m.view === 'card') return card(m.item) + note;
  if (m.view === 'debit') return 'UBL debit cards on the screen:\n' + DEBIT.map(card).join('\n') + note;
  if (m.view === 'credit') return 'UBL credit cards on the screen:\n' + CREDIT.map(card).join('\n') + note;
  if (m.view === 'cards') return 'UBL debit and credit cards on the screen:\n' + ALL_CARDS.map(card).join('\n') + note;
  if (m.view === 'cheque') return 'UBL cheque book:\n' + CHEQUE.rows.map(([a, b]) => `${a}: ${b}`).join('\n') + note;
  return '';
}
