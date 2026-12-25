/* Password page for the online demo. Set SITE_PASSWORD to switch it on.
   On Render it is required: without it nothing is served. */
const crypto = require('node:crypto');

const PASSWORD = process.env.SITE_PASSWORD || '';
const HOSTED = !!process.env.RENDER;
const DAYS = 7;
const hash = s => crypto.createHash('sha256').update(s).digest();
const sign = expires => crypto.createHmac('sha256', hash('ubl-demo-session|' + PASSWORD)).update(String(expires)).digest('hex');
const same = (a, b) => crypto.timingSafeEqual(hash(a), hash(b));

// Ayesha inside the UBL chat widget: the widget loads /embed.html?k=EMBED_KEY (or its side
// panel, /panel.html?k=EMBED_KEY) in an iframe
// on another site, where the password cookie is never sent. The key gives that iframe its own
// cookie (Partitioned: it lives only inside that site's frame) for Ayesha's page and APIs,
// never for the staff complaints list.
const EMBED_KEY = process.env.EMBED_KEY || '';
const EMBED_HOURS = 12;
const signEmbed = expires => crypto.createHmac('sha256', hash('ubl-demo-embed|' + EMBED_KEY + '|' + PASSWORD)).update(String(expires)).digest('hex');
function embedIn(req) {
  const m = /(?:^|;\s*)demo_embed=(\d+)\.([a-f0-9]{64})/.exec(req.headers.cookie || '');
  return !!EMBED_KEY && !!m && +m[1] > Date.now() && same(m[2], signEmbed(m[1]));
}
const STAFF_ONLY = /^\/complaints/;

function signedIn(req) {
  const m = /(?:^|;\s*)demo_session=(\d+)\.([a-f0-9]{64})/.exec(req.headers.cookie || '');
  return !!m && +m[1] > Date.now() && same(m[2], sign(m[1]));
}

// At most 30 wrong passwords per 10 minutes, for everyone together (an address can be faked).
let wrong = [];
const tooMany = () => (wrong = wrong.filter(t => Date.now() - t < 600000)).length >= 30;

const page = message => `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow">
<title>Private demo</title><style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#eef3f9;font:16px system-ui,sans-serif;color:#14233b}
form{width:min(340px,88vw);background:#fff;padding:32px;border-radius:14px;box-shadow:0 10px 30px #0001}
h1{font-size:20px;margin:0 0 6px}p{margin:0 0 18px;color:#5a6b85;font-size:14px}
input,button{box-sizing:border-box;width:100%;font:inherit;padding:11px 12px;border-radius:8px}
input{border:1px solid #c5d0e0;margin-bottom:12px}button{border:0;background:#0d6fc4;color:#fff;cursor:pointer}
.err{color:#b3261e;margin:0 0 12px}</style></head><body>
<form method="post" action="/login"><h1>Private demo</h1><p>Internal test build, not a live banking site. Use made-up details only.</p>
${message ? `<p class="err">${message}</p>` : ''}
<input type="password" name="password" placeholder="Password" autocomplete="current-password" required autofocus>
<button type="submit">Enter</button></form></body></html>`;

function show(res, code, message) {
  res.writeHead(code, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(page(message));
}

// true: the request has been answered here and must go no further.
function gate(req, res, url) {
  res.setHeader('x-robots-tag', 'noindex, nofollow');
  if (url.pathname === '/healthz') { res.writeHead(200); res.end('ok'); return true; }
  if (!PASSWORD) {
    if (!HOSTED) return false;                          // on your own computer: no password
    res.writeHead(503); res.end('Set SITE_PASSWORD in the Render settings.'); return true;
  }
  if (url.pathname === '/login' && req.method === 'POST') {
    let body = '';
    req.on('data', c => { body += c; if (body.length > 2000) req.destroy(); });
    req.on('end', () => {
      if (tooMany()) return show(res, 429, 'Too many attempts. Try again in 10 minutes.');
      if (!same(new URLSearchParams(body).get('password') || '', PASSWORD)) { wrong.push(Date.now()); return show(res, 401, 'Wrong password.'); }
      const expires = Date.now() + DAYS * 864e5;
      const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
      res.writeHead(303, { location: '/', 'set-cookie': `demo_session=${expires}.${sign(expires)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${DAYS * 86400}${secure}` });
      res.end();
    });
    return true;
  }
  if (EMBED_KEY && (url.pathname === '/embed.html' || url.pathname === '/panel.html' || url.pathname === '/kiosk.html') && same(url.searchParams.get('k') || '', EMBED_KEY)) {
    const expires = Date.now() + EMBED_HOURS * 36e5;
    res.setHeader('set-cookie', `demo_embed=${expires}.${signEmbed(expires)}; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=${EMBED_HOURS * 3600}`);
    return false;
  }
  if (signedIn(req)) return false;
  if (embedIn(req) && !STAFF_ONLY.test(url.pathname)) return false;
  if (req.method === 'GET' && !url.pathname.startsWith('/api/')) show(res, 200, '');
  else { res.writeHead(401); res.end('Sign in first'); }
  return true;
}

module.exports = { gate };
