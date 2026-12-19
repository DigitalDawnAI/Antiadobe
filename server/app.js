import { Hono } from 'hono';
import { serveStatic } from '@hono/node-server/serve-static';
import { createHash, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const MAX_TTS_CHARS = 2000;
export const DEFAULT_VOICE = 'af_heart';
const VOICE_PATTERN = /^[a-z0-9_]{1,40}$/i;
const repoPath = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
// serveStatic wants a path relative to the working directory.
const relToCwd = (abs) => path.relative(process.cwd(), abs) || '.';
const MP3_LIB = repoPath('src/lib/mp3.js');

/** Constant-time string comparison (hashing first so lengths always match). */
function safeEqual(a, b) {
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}

/** Simple fixed-window limiter. One user, so one global bucket is enough. */
function createRateLimiter(limit, windowMs, now) {
  let windowStart = 0;
  let count = 0;
  return () => {
    const t = now();
    if (t - windowStart >= windowMs) {
      windowStart = t;
      count = 0;
    }
    count += 1;
    return count <= limit;
  };
}

/**
 * Build the web service.
 * It serves the static app and forwards text to Kokoro.
 * It never stores or logs the text it is given.
 */
export function createApp({
  passphrase,
  kokoroUrl,
  staticDir = 'dist',
  kokoroTimeoutMs = 120_000,
  rateLimitPerMinute = 60,
  fetchImpl = fetch,
  now = Date.now,
  log = console.log,
} = {}) {
  const kokoro = String(kokoroUrl || '').replace(/\/+$/, '');
  const allowRequest = createRateLimiter(rateLimitPerMinute, 60_000, now);
  const app = new Hono();

  app.use('*', async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'no-referrer');
  });

  // Public: used by Railway's healthcheck. Does not touch Kokoro, so it never wakes it.
  app.get('/api/health', (c) => c.json({ ok: true }));

  // Everything else under /api needs the passphrase.
  app.use('/api/*', async (c, next) => {
    if (!passphrase) {
      return c.json({ error: 'Server has no APP_PASSPHRASE set.' }, 500);
    }
    const header = c.req.header('authorization') || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (!token || !safeEqual(token, passphrase)) {
      return c.json({ error: 'Wrong passphrase.' }, 401);
    }
    if (!allowRequest()) {
      c.header('Retry-After', '10');
      return c.json({ error: 'Too many requests. Slow down.' }, 429);
    }
    return next();
  });

  const kokoroUnavailable = (c) => {
    c.header('Retry-After', '10');
    return c.json({ error: 'Voice server is starting or unavailable. Retry shortly.' }, 503);
  };

  // Authenticated status check. Calling it also wakes Kokoro if it is asleep.
  app.get('/api/status', async (c) => {
    try {
      const res = await fetchImpl(`${kokoro}/health`, { signal: AbortSignal.timeout(kokoroTimeoutMs) });
      return c.json({ ok: true, kokoro: res.ok ? 'up' : 'down' });
    } catch {
      return c.json({ ok: true, kokoro: 'starting' });
    }
  });

  app.get('/api/voices', async (c) => {
    let res;
    try {
      res = await fetchImpl(`${kokoro}/v1/audio/voices`, { signal: AbortSignal.timeout(kokoroTimeoutMs) });
    } catch {
      return kokoroUnavailable(c);
    }
    if (!res.ok) return c.json({ error: 'Could not load voices.' }, 502);
    const data = await res.json();
    const all = Array.isArray(data?.voices) ? data.voices : [];
    const ids = all.map((v) => (typeof v === 'string' ? v : v?.id)).filter(Boolean);
    // English voices only: American (a*) and British (b*).
    const voices = ids.filter((id) => /^[ab][fm]_/.test(id)).sort();
    return c.json({ voices, default: DEFAULT_VOICE });
  });

  app.post('/api/tts', async (c) => {
    let body;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Body must be JSON: { text, voice }.' }, 400);
    }
    const text = typeof body?.text === 'string' ? body.text.trim() : '';
    if (!text) return c.json({ error: 'No text to read.' }, 400);
    if (text.length > MAX_TTS_CHARS) {
      return c.json({ error: `Text is ${text.length} characters; the limit per request is ${MAX_TTS_CHARS}.` }, 413);
    }
    const voice = typeof body?.voice === 'string' && VOICE_PATTERN.test(body.voice) ? body.voice : DEFAULT_VOICE;

    const started = now();
    let res;
    try {
      res = await fetchImpl(`${kokoro}/v1/audio/speech`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: 'kokoro',
          input: text,
          voice,
          response_format: 'mp3',
          speed: 1,
          stream: false,
        }),
        signal: AbortSignal.timeout(kokoroTimeoutMs),
      });
    } catch (err) {
      log(`tts error kind=unreachable reason=${err?.name || 'unknown'}`);
      return kokoroUnavailable(c);
    }
    if (!res.ok) {
      log(`tts error kind=kokoro status=${res.status}`);
      if (res.status >= 500) return kokoroUnavailable(c);
      return c.json({ error: 'The voice server rejected the text.' }, 400);
    }
    const audio = await res.arrayBuffer();
    const genMs = now() - started;
    // Sizes and timing only. Never the text.
    log(`tts ok chars=${text.length} voice=${voice} bytes=${audio.byteLength} ms=${genMs}`);
    return new Response(audio, {
      headers: {
        'content-type': 'audio/mpeg',
        'cache-control': 'no-store',
        'x-generation-ms': String(genMs),
      },
    });
  });

  app.all('/api/*', (c) => c.json({ error: 'Not found.' }, 404));

  app.get('/spike', (c) => c.redirect('/spike/', 301));
  // The M0 test page imports the shared MP3 helper from here.
  app.get('/lib/mp3.js', async (c) => {
    const { readFile } = await import('node:fs/promises');
    c.header('content-type', 'text/javascript; charset=utf-8');
    c.header('cache-control', 'no-cache');
    return c.body(await readFile(MP3_LIB, 'utf8'));
  });
  app.use(
    '/*',
    serveStatic({
      root: relToCwd(repoPath(staticDir)),
      onFound: (filePath, c) => {
        // Vite fingerprints files in /assets, so they can be cached forever.
        // Everything else (index.html, sw.js, manifest) must revalidate so updates arrive.
        c.header(
          'cache-control',
          filePath.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
        );
      },
    }),
  );

  return app;
}
