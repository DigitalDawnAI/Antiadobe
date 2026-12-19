// MP3 helpers that run in the browser (and in Node for tests).
// - mp3Info: counts frames to get an exact duration without decoding.
// - joinMp3: concatenates MP3 files into one continuous stream, dropping the
//   ID3 tags and Xing/Info/VBRI header frames that would otherwise confuse
//   players about the joined file's length.

const BITRATES_KBPS = {
  // Layer III only.
  v1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0],
  v2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0],
};
const SAMPLE_RATES = {
  3: [44100, 48000, 32000], // MPEG-1
  2: [22050, 24000, 16000], // MPEG-2
  0: [11025, 12000, 8000], // MPEG-2.5
};

/** Parse a Layer III frame header at `i`, or return null. */
export function parseFrameHeader(b, i) {
  if (i + 4 > b.length) return null;
  if (b[i] !== 0xff || (b[i + 1] & 0xe0) !== 0xe0) return null;
  const versionBits = (b[i + 1] >> 3) & 3; // 3 = v1, 2 = v2, 0 = v2.5, 1 = reserved
  const layerBits = (b[i + 1] >> 1) & 3; // 1 = Layer III
  if (versionBits === 1 || layerBits !== 1) return null;
  const bitrateIdx = (b[i + 2] >> 4) & 0xf;
  const rateIdx = (b[i + 2] >> 2) & 3;
  if (bitrateIdx === 0 || bitrateIdx === 15 || rateIdx === 3) return null;
  const isV1 = versionBits === 3;
  const bitrate = (isV1 ? BITRATES_KBPS.v1 : BITRATES_KBPS.v2)[bitrateIdx] * 1000;
  const sampleRate = SAMPLE_RATES[versionBits][rateIdx];
  const padding = (b[i + 2] >> 1) & 1;
  const mono = ((b[i + 3] >> 6) & 3) === 3;
  const samplesPerFrame = isV1 ? 1152 : 576;
  const length = Math.floor(((samplesPerFrame / 8) * bitrate) / sampleRate) + padding;
  return { isV1, mono, bitrate, sampleRate, samplesPerFrame, length };
}

function id3v2Size(b) {
  if (b.length >= 10 && b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) {
    const size = ((b[6] & 0x7f) << 21) | ((b[7] & 0x7f) << 14) | ((b[8] & 0x7f) << 7) | (b[9] & 0x7f);
    const footer = (b[5] & 0x10) ? 10 : 0;
    return 10 + size + footer;
  }
  return 0;
}

function hasId3v1(b) {
  const n = b.length;
  return n >= 128 && b[n - 128] === 0x54 && b[n - 127] === 0x41 && b[n - 126] === 0x47;
}

function isInfoFrame(b, i, h) {
  const sideInfo = h.isV1 ? (h.mono ? 17 : 32) : (h.mono ? 9 : 17);
  const tagAt = (off, tag) =>
    off + 4 <= b.length && tag.split('').every((ch, k) => b[off + k] === ch.charCodeAt(0));
  const xingOff = i + 4 + sideInfo;
  return tagAt(xingOff, 'Xing') || tagAt(xingOff, 'Info') || tagAt(i + 36, 'VBRI');
}

/**
 * Walk the audio frames of an MP3.
 * Returns where the audio frames start and end, frame count and duration.
 */
export function mp3Info(input) {
  const b = input instanceof Uint8Array ? input : new Uint8Array(input);
  let start = id3v2Size(b);
  const end = hasId3v1(b) ? b.length - 128 : b.length;

  // Find the first frame (tolerate junk between tag and audio).
  let i = start;
  while (i < end - 4 && !parseFrameHeader(b, i)) i++;
  let first = parseFrameHeader(b, i);
  if (!first) return { start: 0, end: 0, frames: 0, durationSec: 0, sampleRate: 0, bitrate: 0 };
  if (isInfoFrame(b, i, first)) i += first.length;
  start = i;

  let frames = 0;
  let samples = 0;
  let last = i;
  while (i < end) {
    const h = parseFrameHeader(b, i);
    if (!h || h.length <= 0 || i + h.length > end) break;
    frames++;
    samples += h.samplesPerFrame;
    i += h.length;
    last = i;
  }
  return {
    start,
    end: last,
    frames,
    durationSec: first.sampleRate ? samples / first.sampleRate : 0,
    sampleRate: first.sampleRate,
    bitrate: first.bitrate,
  };
}

/** Join several MP3 files (Uint8Array/ArrayBuffer) into one Uint8Array of plain frames. */
export function joinMp3(parts) {
  const slices = parts.map((p) => {
    const b = p instanceof Uint8Array ? p : new Uint8Array(p);
    const info = mp3Info(b);
    return b.subarray(info.start, info.end);
  });
  const total = slices.reduce((n, s) => n + s.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const s of slices) {
    out.set(s, off);
    off += s.length;
  }
  return out;
}
