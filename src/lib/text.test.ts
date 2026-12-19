import { describe, expect, test } from 'vitest';
import { chunkText, cleanText, normalize, titleFrom, CHUNK_CHARS, FIRST_CHUNK_CHARS } from './text';

describe('cleanText', () => {
  test('removes URLs, footnotes, furniture and symbol-only lines', () => {
    const raw = [
      'The Big Story',
      'Subscribe',
      'Share',
      '',
      'It began in 1999.[1] Read the docs at https://example.com/x?y=1 for more¹.',
      '* * *',
      '42',
      'Advertisement',
      '',
      '',
      '',
      'Second   paragraph\twith  spaces.',
      '12 comments',
    ].join('\r\n');
    expect(cleanText(raw)).toBe(
      'The Big Story\n\nIt began in 1999. Read the docs at for more.\n\nSecond paragraph with spaces.',
    );
  });

  test('keeps ordinary lines that merely contain furniture words', () => {
    expect(cleanText('Please share this with friends who like reading.')).toBe(
      'Please share this with friends who like reading.',
    );
  });

  test('normalize strips BOM and CRLF', () => {
    expect(normalize('\uFEFFa\r\nb\rc')).toBe('a\nb\nc');
  });
});

describe('titleFrom', () => {
  test('uses the first non-empty line', () => {
    expect(titleFrom('\n\n  Hello world  \nmore')).toBe('Hello world');
  });
  test('cuts long lines at a word boundary', () => {
    const t = titleFrom('word '.repeat(40));
    expect(t.length).toBeLessThanOrEqual(81);
    expect(t.endsWith('…')).toBe(true);
    expect(t).not.toMatch(/\s…$/);
  });
  test('falls back to Untitled', () => {
    expect(titleFrom('   ')).toBe('Untitled');
  });
});

describe('chunkText', () => {
  const sentence = (n: number) => `This is sentence number ${n}, and it says something modest. `;
  const text = Array.from({ length: 120 }, (_, i) => sentence(i)).join('');

  test('keeps every character (ignoring whitespace) in order', () => {
    const chunks = chunkText(text);
    expect(chunks.join(' ').replace(/\s+/g, ' ')).toBe(text.trim().replace(/\s+/g, ' '));
  });

  test('respects limits: small first chunk, others up to the max', () => {
    const chunks = chunkText(text);
    expect(chunks[0].length).toBeLessThanOrEqual(FIRST_CHUNK_CHARS);
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(CHUNK_CHARS);
    expect(chunks.length).toBeGreaterThan(3);
  });

  test('never splits mid-sentence when sentences fit', () => {
    for (const c of chunkText(text)) expect(c).toMatch(/modest\.$/);
  });

  test('splits a sentence longer than a chunk at commas, then spaces', () => {
    const long = Array.from({ length: 200 }, (_, i) => `clause ${i}`).join(', ') + '.';
    const chunks = chunkText(long, { first: 300, max: 300 });
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(300);
    expect(chunks.slice(0, -1).every((c) => c.endsWith(','))).toBe(true);
    const noPunct = 'word '.repeat(200);
    for (const c of chunkText(noPunct, { first: 100, max: 100 })) expect(c.length).toBeLessThanOrEqual(100);
  });

  test('handles short and empty text', () => {
    expect(chunkText('Hi.')).toEqual(['Hi.']);
    expect(chunkText('   ')).toEqual([]);
  });
});
