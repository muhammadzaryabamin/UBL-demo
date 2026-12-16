"""Urdu + English transcriber: a page with a record button, and an API.

    python3 web/server.py        ->  http://localhost:8766

POST /api/transcribe?script=roman|urdu&vocab=a,b   body: 16 kHz 16-bit mono PCM
  -> {"text", "seconds", "took", "engine"}
  script=roman (default): Urdu in Roman letters, English as English.
  script=urdu: Urdu in Urdu script.
  gate=voice: only send phrases holding voiced speech at a speaking level (the
  UBL voice agent's check against faint echo, blips and sighs; needs numpy).
GET /health -> {"ok": true}

Engine: Google Gemini 3.5 Transcribe (audio is sent to Google). If Gemini is
unavailable (daily limit, no internet), the phrase goes to the local Whisper
transcriber (../whisper, http://127.0.0.1:8765) when it is
running, so transcription keeps working.
"""
import io
import json
import sys
import threading
import time
import urllib.request
import wave
from array import array
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, quote, urlparse

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from stt.gemini import QuotaError  # noqa: E402
from stt.transcribe import transcribe  # noqa: E402


def has_speech(pcm):
    from stt.gate import has_speech as check              # numpy, only when a client asks for it
    return check(pcm)

PORT = 8766
RATE = 16000
MAX_BYTES = 120 * RATE * 2                     # one request: at most 2 minutes of audio
LOCAL_WHISPER = 'http://127.0.0.1:8765/api/transcribe'
PAGE = Path(__file__).parent / 'index.html'
quiet_until = 0.0                              # after a daily-limit answer, skip Gemini for a while
state_lock = threading.Lock()


def loudness(pcm):
    """Loudest 30 ms of the phrase (RMS, 0..1)."""
    a = array('h'); a.frombytes(pcm)
    best, n = 0.0, 480
    for i in range(0, len(a) - n + 1, n):
        s = sum(x * x for x in a[i:i + n]) / n
        best = max(best, s)
    return (best ** 0.5) / 32768


def to_wav(pcm):
    b = io.BytesIO()
    with wave.open(b, 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(RATE); w.writeframes(pcm)
    return b.getvalue()


def local_whisper(pcm, vocab):
    req = urllib.request.Request(LOCAL_WHISPER + ('?vocab=' + quote(','.join(vocab)) if vocab else ''), data=pcm, method='POST')
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r).get('text', '')


def run(pcm, script, vocab):
    """-> (text, engine). Gemini first (one retry on a passing error), then local Whisper."""
    global quiet_until
    problem = None
    if time.time() >= quiet_until:
        for attempt in range(2):
            try:
                text, _, info = transcribe(to_wav(pcm), script=script, vocabulary=vocab)
                return text, 'gemini-3.5-transcribe' + (' + romanized' if 'romanized_from' in info else '')
            except QuotaError as e:
                problem = 'Gemini limit reached'
                if 'PerDay' in str(e) or 'per day' in str(e).lower():
                    with state_lock:
                        quiet_until = time.time() + 600      # look again in 10 minutes
                break
            except Exception as e:                           # network hiccup or server error: try once more
                problem = f'Gemini error: {str(e)[:120]}'
                time.sleep(0.4)
    else:
        problem = 'Gemini daily limit reached'
    try:
        if script == 'urdu':
            raise RuntimeError('the local model only writes Roman Urdu')
        return local_whisper(pcm, vocab), 'local Whisper (' + ('Gemini limit reached' if 'limit' in problem else 'Gemini unavailable') + ')'
    except Exception as e:
        raise RuntimeError(f'{problem}; local fallback unavailable ({str(e)[:80]})')


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def _send(self, code, body, ctype='application/json'):
        self.send_response(code)
        self.send_header('content-type', ctype)
        self.send_header('cache-control', 'no-store')
        self.send_header('access-control-allow-origin', '*')
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header('access-control-allow-origin', '*')
        self.send_header('access-control-allow-methods', 'POST, GET')
        self.send_header('access-control-allow-headers', 'content-type')
        self.end_headers()

    def do_GET(self):
        p = urlparse(self.path).path
        if p in ('/', '/index.html'):
            return self._send(200, PAGE.read_bytes(), 'text/html; charset=utf-8')
        if p == '/health':
            return self._send(200, b'{"ok":true}')
        self._send(404, b'{"error":"not found"}')

    def do_POST(self):
        url = urlparse(self.path)
        if url.path != '/api/transcribe':
            return self._send(404, b'{"error":"not found"}')
        n = int(self.headers.get('content-length') or 0)
        if not 0 < n <= MAX_BYTES:
            return self._send(400, b'{"error":"send 16 kHz 16-bit mono PCM, up to 2 minutes"}')
        pcm = self.rfile.read(n)[: n - n % 2]
        q = parse_qs(url.query)
        script = 'urdu' if q.get('script', ['roman'])[0] == 'urdu' else 'roman'
        vocab = [w.strip() for w in q.get('vocab', [''])[0].split(',') if w.strip()][:50]
        secs = len(pcm) / 2 / RATE
        t0 = time.time()
        if loudness(pcm) < 0.005:                              # nothing louder than room hiss: no request spent
            text, engine = '', 'skipped (silence)'
        elif q.get('gate', [''])[0] == 'voice' and not has_speech(pcm):
            text, engine = '', 'skipped (no voiced speech at speaking level)'
        else:
            try:
                text, engine = run(pcm, script, vocab)
            except Exception as e:
                print(f'{secs:5.1f}s audio  ERROR {e}', flush=True)
                return self._send(503, json.dumps({'error': str(e)}).encode())
        took = time.time() - t0
        print(f'{secs:5.1f}s audio, {took:4.1f}s, {engine}: {text or "(no speech)"}', flush=True)
        self._send(200, json.dumps({'text': text, 'seconds': round(secs, 1), 'took': round(took, 2), 'engine': engine},
                                   ensure_ascii=False).encode())


if __name__ == '__main__':
    server = ThreadingHTTPServer(('127.0.0.1', PORT), Handler)   # this computer only
    from stt.gemini import keep_warm
    from stt.transcribe import MODEL
    keep_warm(MODEL)                                             # open connections to Google before the first phrase
    print(f'Ready: http://localhost:{PORT}', flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
