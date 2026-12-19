import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp, MAX_TTS_CHARS } from '../server/app.js';

const PASS = 'correct horse';
const auth = { authorization: `Bearer ${PASS}` };

function fakeKokoro(handler) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return handler(url, init);
  };
  return { calls, fetchImpl };
}

function makeApp(opts = {}) {
  const logs = [];
  const app = createApp({
    passphrase: PASS,
    kokoroUrl: 'http://kokoro.internal:8880/',
    log: (m) => logs.push(m),
    ...opts,
  });
  return { app, logs };
}

const ttsRequest = (body, headers = auth) =>
  new Request('http://x/api/tts', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });

test('health is public and does not call Kokoro', async () => {
  const k = fakeKokoro(() => { throw new Error('should not be called'); });
  const { app } = makeApp({ fetchImpl: k.fetchImpl });
  const res = await app.fetch(new Request('http://x/api/health'));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
  assert.equal(k.calls.length, 0);
});

test('API rejects a missing or wrong passphrase', async () => {
  const { app } = makeApp({ fetchImpl: async () => new Response('') });
  assert.equal((await app.fetch(ttsRequest({ text: 'hi' }, {}))).status, 401);
  assert.equal((await app.fetch(ttsRequest({ text: 'hi' }, { authorization: 'Bearer nope' }))).status, 401);
});

test('API refuses everything when no passphrase is configured', async () => {
  const { app } = makeApp({ passphrase: '', fetchImpl: async () => new Response('') });
  assert.equal((await app.fetch(ttsRequest({ text: 'hi' }, { authorization: 'Bearer ' }))).status, 500);
});

test('tts forwards to Kokoro as non-streaming MP3 and returns audio', async () => {
  const mp3 = new Uint8Array([0xff, 0xf3, 0xc4, 0xc0, 1, 2, 3]);
  const k = fakeKokoro(() => new Response(mp3, { headers: { 'content-type': 'audio/mpeg' } }));
  const { app, logs } = makeApp({ fetchImpl: k.fetchImpl });
  const secret = 'my private paywalled article text';
  const res = await app.fetch(ttsRequest({ text: `  ${secret}  `, voice: 'bm_george' }));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'audio/mpeg');
  assert.ok(res.headers.get('x-generation-ms'));
  assert.deepEqual(new Uint8Array(await res.arrayBuffer()), mp3);

  assert.equal(k.calls[0].url, 'http://kokoro.internal:8880/v1/audio/speech');
  const sent = JSON.parse(k.calls[0].init.body);
  assert.equal(sent.input, secret);
  assert.equal(sent.voice, 'bm_george');
  assert.equal(sent.response_format, 'mp3');
  assert.equal(sent.stream, false);

  assert.ok(logs.length > 0);
  assert.ok(logs.every((l) => !l.includes('private')), 'logs must never contain the text');
});

test('tts falls back to the default voice for a malformed voice name', async () => {
  const k = fakeKokoro(() => new Response(new Uint8Array([1])));
  const { app } = makeApp({ fetchImpl: k.fetchImpl });
  await app.fetch(ttsRequest({ text: 'hi', voice: '../../etc' }));
  assert.equal(JSON.parse(k.calls[0].init.body).voice, 'af_heart');
});

test('tts validates input', async () => {
  const { app } = makeApp({ fetchImpl: async () => new Response('') });
  assert.equal((await app.fetch(ttsRequest({ text: '   ' }))).status, 400);
  assert.equal((await app.fetch(ttsRequest({ text: 'a'.repeat(MAX_TTS_CHARS + 1) }))).status, 413);
  const bad = new Request('http://x/api/tts', { method: 'POST', headers: auth, body: 'not json' });
  assert.equal((await app.fetch(bad)).status, 400);
});

test('tts returns 503 with Retry-After when Kokoro is unreachable or failing', async () => {
  const down = makeApp({ fetchImpl: async () => { throw new TypeError('fetch failed'); } });
  const r1 = await down.app.fetch(ttsRequest({ text: 'hi' }));
  assert.equal(r1.status, 503);
  assert.equal(r1.headers.get('retry-after'), '10');

  const erroring = makeApp({ fetchImpl: async () => new Response('boom', { status: 500 }) });
  assert.equal((await erroring.app.fetch(ttsRequest({ text: 'hi' }))).status, 503);

  const rejecting = makeApp({ fetchImpl: async () => new Response('bad', { status: 422 }) });
  assert.equal((await rejecting.app.fetch(ttsRequest({ text: 'hi' }))).status, 400);
});

test('rate limit returns 429 after the per-minute budget', async () => {
  let t = 0;
  const { app } = makeApp({ fetchImpl: async () => new Response(new Uint8Array([1])), rateLimitPerMinute: 2, now: () => t });
  assert.equal((await app.fetch(ttsRequest({ text: 'a' }))).status, 200);
  assert.equal((await app.fetch(ttsRequest({ text: 'b' }))).status, 200);
  assert.equal((await app.fetch(ttsRequest({ text: 'c' }))).status, 429);
  t = 61_000;
  assert.equal((await app.fetch(ttsRequest({ text: 'd' }))).status, 200);
});

test('voices returns only English voice ids', async () => {
  const k = fakeKokoro(() => Response.json({ voices: ['af_heart', 'bm_george', 'jf_alpha', 'zf_xiaobei', 'am_adam'] }));
  const { app } = makeApp({ fetchImpl: k.fetchImpl });
  const res = await app.fetch(new Request('http://x/api/voices', { headers: auth }));
  assert.deepEqual(await res.json(), { voices: ['af_heart', 'am_adam', 'bm_george'], default: 'af_heart' });
});

test('status reports Kokoro up, or starting when unreachable', async () => {
  const up = makeApp({ fetchImpl: async () => Response.json({ status: 'healthy' }) });
  assert.deepEqual(await (await up.app.fetch(new Request('http://x/api/status', { headers: auth }))).json(), { ok: true, kokoro: 'up' });
  const asleep = makeApp({ fetchImpl: async () => { throw new TypeError('fetch failed'); } });
  assert.deepEqual(await (await asleep.app.fetch(new Request('http://x/api/status', { headers: auth }))).json(), { ok: true, kokoro: 'starting' });
});

test('serves the spike page and redirects /spike', async () => {
  const { app } = makeApp({ fetchImpl: async () => new Response(''), staticDir: 'public' });
  const redirect = await app.fetch(new Request('http://x/spike'));
  assert.equal(redirect.status, 301);
  const page = await app.fetch(new Request('http://x/spike/'));
  assert.equal(page.status, 200);
  assert.match(await page.text(), /iPhone playback test/);
  const lib = await app.fetch(new Request('http://x/lib/mp3.js'));
  assert.equal(lib.status, 200);
  assert.match(await lib.text(), /export function joinMp3/);
  assert.equal(page.headers.get('cache-control'), 'no-cache');
});
