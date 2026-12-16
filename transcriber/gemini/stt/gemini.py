"""Minimal Gemini client (standard library only). The key comes from GEMINI_API_KEY or the
project's .env (looked for in this folder and up to three folders above it).

Connections to Google are kept open and reused: opening a new secure connection
for every phrase cost ~0.2-0.4 s per transcription. keep_warm() pings Google
(reading the model's details, which is free) so idle connections stay open."""
import base64, http.client, json, os, pathlib, threading, time, urllib.parse

ROOT = pathlib.Path(__file__).resolve().parent.parent
API = 'https://generativelanguage.googleapis.com/v1beta/models/'
_URL = urllib.parse.urlparse(API)


def api_key():
    if os.environ.get('GEMINI_API_KEY'):
        return os.environ['GEMINI_API_KEY'].strip()
    for folder in [ROOT, *ROOT.parents][:4]:          # this folder, or the project's .env above it
        env = folder / '.env'
        if env.is_file():
            for line in env.read_text().splitlines():
                if line.startswith('GEMINI_API_KEY='):
                    return line.split('=', 1)[1].strip().strip('"\'')
    raise RuntimeError('GEMINI_API_KEY missing (put it in the project\'s .env)')


class QuotaError(Exception):
    pass


# A small pool of open connections, shared by all request threads.
_idle, _lock = [], threading.Lock()
last_use = 0.0


def _request(method, path, body=None, timeout=60, ping=False):
    """-> (status, bytes). Uses an open connection when there is one; if Google
    closed it meanwhile, tries once more on a new one."""
    global last_use
    if not ping:
        last_use = time.time()
    headers = {'x-goog-api-key': api_key(), 'content-type': 'application/json'}
    for attempt in range(2):
        with _lock:
            conn = _idle.pop() if _idle else None
        reused = conn is not None
        if conn is None:
            conn = http.client.HTTPSConnection(_URL.hostname, timeout=timeout)
        else:
            conn.timeout = timeout
            if conn.sock:
                conn.sock.settimeout(timeout)
        try:
            conn.request(method, path, body=body, headers=headers)
            r = conn.getresponse()
            data = r.read()
        except (http.client.HTTPException, ConnectionError) as e:
            conn.close()
            if reused and attempt == 0:                     # a stale connection: not a real failure
                continue
            raise RuntimeError(f'connection error: {e}')
        except Exception:
            conn.close()
            raise
        with _lock:
            if len(_idle) < 8:
                _idle.append(conn)
            else:
                conn.close()
        return r.status, data


def generate(model, parts, system=None, schema=None, temperature=0.0, timeout=60, extra=None):
    body = {'contents': [{'role': 'user', 'parts': parts}],
            'generationConfig': {'temperature': temperature, **(extra or {})}}
    if system:
        body['systemInstruction'] = {'parts': [{'text': system}]}
    if schema:
        body['generationConfig'].update(responseMimeType='application/json', responseSchema=schema)
    t = time.time()
    status, data = _request('POST', _URL.path + model + ':generateContent', json.dumps(body).encode(), timeout)
    if status != 200:
        msg = data.decode(errors='replace')[:500]
        if status == 429:
            raise QuotaError(msg)
        raise RuntimeError(f'Gemini {model} HTTP {status}: {msg}')
    j = json.loads(data)
    text = ''.join(p.get('text', '') for p in (j.get('candidates') or [{}])[0].get('content', {}).get('parts', []))
    return text, time.time() - t, j


def keep_warm(model, every=45, connections=2):
    """Background thread: at start, and while the transcriber was used in the
    last 10 minutes, keep `connections` connections to Google open."""
    def ping():
        try:
            _request('GET', _URL.path + model, timeout=10, ping=True)
        except Exception:
            pass

    def loop():
        first = True
        while True:
            if first or time.time() - last_use < 600:
                ts = [threading.Thread(target=ping, daemon=True) for _ in range(connections)]
                for t in ts:
                    t.start()
                for t in ts:
                    t.join()
                first = False
            time.sleep(every)
    threading.Thread(target=loop, daemon=True).start()


def audio_part(wav_bytes, mime='audio/wav'):
    return {'inlineData': {'mimeType': mime, 'data': base64.b64encode(wav_bytes).decode()}}
