import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mp3Info, joinMp3, parseFrameHeader } from '../public/lib/mp3.js';

// MPEG-2 Layer III, 128 kbps, 24 kHz, mono: what Kokoro-FastAPI produces.
// Frame length = floor(72 * 128000 / 24000) = 384 bytes; 576 samples = 24 ms.
const FRAME_LEN = 384;
function frame(fill = 0x55) {
  const f = new Uint8Array(FRAME_LEN).fill(fill);
  f.set([0xff, 0xf3, 0xc4, 0xc0]);
  return f;
}
function xingFrame() {
  const f = frame(0);
  // Mono MPEG-2: side info is 9 bytes, so the tag sits at 4 + 9 = 13.
  f.set([...'Info'].map((c) => c.charCodeAt(0)), 13);
  return f;
}
function id3v2(payloadLen) {
  const h = new Uint8Array(10 + payloadLen);
  h.set([0x49, 0x44, 0x33, 4, 0, 0]);
  // Synchsafe size.
  h[6] = (payloadLen >> 21) & 0x7f;
  h[7] = (payloadLen >> 14) & 0x7f;
  h[8] = (payloadLen >> 7) & 0x7f;
  h[9] = payloadLen & 0x7f;
  return h;
}
function id3v1() {
  const t = new Uint8Array(128);
  t.set([0x54, 0x41, 0x47]);
  return t;
}
function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

test('parses an MPEG-2 Layer III mono frame header', () => {
  const h = parseFrameHeader(frame(), 0);
  assert.equal(h.sampleRate, 24000);
  assert.equal(h.bitrate, 128000);
  assert.equal(h.mono, true);
  assert.equal(h.length, FRAME_LEN);
  assert.equal(h.samplesPerFrame, 576);
});

test('rejects bytes that are not a frame header', () => {
  assert.equal(parseFrameHeader(new Uint8Array([0x49, 0x44, 0x33, 0x04]), 0), null);
  assert.equal(parseFrameHeader(new Uint8Array([0xff, 0xf3]), 0), null);
});

test('counts frames and duration, skipping ID3v2, Info frame and ID3v1', () => {
  const file = concat(id3v2(300), xingFrame(), frame(), frame(), frame(), id3v1());
  const info = mp3Info(file);
  assert.equal(info.frames, 3);
  assert.equal(info.start, 310 + FRAME_LEN);
  assert.equal(info.end, 310 + FRAME_LEN * 4);
  assert.ok(Math.abs(info.durationSec - 3 * 0.024) < 1e-9);
});

test('joinMp3 keeps only audio frames from every part', () => {
  const a = concat(id3v2(50), xingFrame(), frame(1), frame(1));
  const b = concat(id3v2(20), frame(2), frame(2), frame(2), id3v1());
  const joined = joinMp3([a, b]);
  assert.equal(joined.length, FRAME_LEN * 5);
  const info = mp3Info(joined);
  assert.equal(info.frames, 5);
  assert.equal(info.start, 0);
  assert.equal(joined[FRAME_LEN * 2 + 4], 2); // third frame comes from part b
});

test('mp3Info on garbage returns zero duration instead of throwing', () => {
  const info = mp3Info(new Uint8Array(1000).fill(7));
  assert.equal(info.frames, 0);
  assert.equal(info.durationSec, 0);
});
