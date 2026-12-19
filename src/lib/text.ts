// Text preparation: cleanup before speaking, titles, and chunking (spec §4.1, §4.3, §4.4).

export const MAX_ITEM_CHARS = 200_000;
/** Chunks sent to Kokoro. About 90 s of audio, about 20 s to generate. */
export const CHUNK_CHARS = 1500;
/** The first chunk is smaller so playback can start within a few seconds. */
export const FIRST_CHUNK_CHARS = 500;
export const TITLE_CHARS = 80;

/** Remove a byte-order mark and normalise line endings. */
export function normalize(raw: string): string {
  return raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

// Short lines that are page furniture rather than content.
const FURNITURE = new RegExp(
  '^(' +
    [
      'subscribe( now)?',
      'share( this( post| article| story)?)?',
      'read more',
      'continue reading',
      'advertisement',
      'sponsored( content)?',
      'sign up',
      'sign in',
      'log in',
      'upgrade to paid',
      'listen to this (article|post|story)',
      'copy link',
      'like',
      'restack',
      'reply',
      'comments?',
      '\\d+ comments?',
    ].join('|') +
    ')[.!:]?$',
  'i',
);

/**
 * Cleanup applied before speaking (spec §4.3):
 * bare URLs, footnote markers, page furniture and symbol-only lines go;
 * runs of spaces and blank lines collapse.
 */
export function cleanText(raw: string): string {
  let t = normalize(raw);
  t = t.replace(/\bhttps?:\/\/[^\s)\]]+/gi, '').replace(/\bwww\.[^\s)\]]+/gi, '');
  t = t.replace(/\[\d{1,3}\]/g, '').replace(/[\u00B9\u00B2\u00B3\u2070-\u2079]+/g, '');
  const lines = t
    .split('\n')
    .map((l) => l.replace(/[ \t\u00A0\u2009\u200A]+/g, ' ').trim())
    .filter((l) => l === '' || (!FURNITURE.test(l) && /\p{L}/u.test(l)));
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** First non-empty line, cut to 80 characters at a word boundary. */
export function titleFrom(text: string): string {
  const line = normalize(text).split('\n').map((l) => l.trim()).find(Boolean) ?? '';
  if (line.length <= TITLE_CHARS) return line || 'Untitled';
  const cut = line.slice(0, TITLE_CHARS);
  const space = cut.lastIndexOf(' ');
  return `${(space > 40 ? cut.slice(0, space) : cut).trim()}…`;
}

/** Sentences, keeping their trailing whitespace so joining them restores the text. */
export function splitSentences(text: string): string[] {
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    const seg = new Intl.Segmenter('en', { granularity: 'sentence' });
    return Array.from(seg.segment(text), (s) => s.segment).filter((s) => s.trim());
  }
  return text.match(/[^.!?\n]+(?:[.!?]+["'”’)\]]*|\n+|$)\s*/g)?.filter((s) => s.trim()) ?? [text];
}

/** Split one over-long sentence at clause punctuation, then at spaces. */
function splitLong(sentence: string, max: number): string[] {
  const out: string[] = [];
  let rest = sentence;
  while (rest.length > max) {
    const window = rest.slice(0, max);
    let cut = Math.max(window.lastIndexOf(', '), window.lastIndexOf('; '), window.lastIndexOf(': '), window.lastIndexOf(' – '), window.lastIndexOf(' — '));
    if (cut < max * 0.3) cut = window.lastIndexOf(' ');
    if (cut <= 0) cut = max - 1;
    out.push(rest.slice(0, cut + 1));
    rest = rest.slice(cut + 1);
  }
  if (rest.trim()) out.push(rest);
  return out;
}

/**
 * Split text into chunks at sentence boundaries, never mid-sentence unless one
 * sentence is longer than a whole chunk.
 */
export function chunkText(
  text: string,
  { first = FIRST_CHUNK_CHARS, max = CHUNK_CHARS }: { first?: number; max?: number } = {},
): string[] {
  const chunks: string[] = [];
  let cur = '';
  for (const sentence of splitSentences(text)) {
    for (const piece of splitLong(sentence, max)) {
      const limit = chunks.length === 0 ? first : max;
      if (cur && (cur + piece).trim().length > limit) {
        chunks.push(cur.trim());
        cur = '';
      }
      cur += piece;
    }
  }
  if (cur.trim()) chunks.push(cur.trim());
  return chunks;
}

/** Rough listening time before audio exists: about 15 characters per second. */
export function estimateSeconds(chars: number): number {
  return chars / 15;
}
