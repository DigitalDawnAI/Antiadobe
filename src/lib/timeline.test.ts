import { expect, test } from 'vitest';
import { itemTime, locate, totalOf } from './timeline';

const d = [30, 90, 60];

test('itemTime adds earlier chunks', () => {
  expect(itemTime(d, 0, 10)).toBe(10);
  expect(itemTime(d, 1, 5)).toBe(35);
  expect(itemTime(d, 2, 0)).toBe(120);
});

test('locate finds the chunk and offset', () => {
  expect(locate(d, 0)).toEqual({ chunk: 0, offset: 0 });
  expect(locate(d, 29.5)).toEqual({ chunk: 0, offset: 29.5 });
  expect(locate(d, 30)).toEqual({ chunk: 1, offset: 0 });
  expect(locate(d, 125)).toEqual({ chunk: 2, offset: 5 });
});

test('locate clamps outside the known range', () => {
  expect(locate(d, -10)).toEqual({ chunk: 0, offset: 0 });
  expect(locate(d, 999)).toEqual({ chunk: 2, offset: 60 });
  expect(locate([], 5)).toEqual({ chunk: 0, offset: 0 });
});

test('round trip and total', () => {
  expect(totalOf(d)).toBe(180);
  for (const t of [0, 12, 30, 61, 150]) {
    const { chunk, offset } = locate(d, t);
    expect(itemTime(d, chunk, offset)).toBeCloseTo(t);
  }
});
