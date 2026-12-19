// Map between a position inside an item (seconds from its start) and
// a chunk index plus offset. `durations` holds the known chunk lengths, in order.

export function totalOf(durations: number[]): number {
  return durations.reduce((n, d) => n + d, 0);
}

export function itemTime(durations: number[], chunk: number, offset: number): number {
  let t = 0;
  for (let i = 0; i < chunk && i < durations.length; i++) t += durations[i];
  return t + offset;
}

export function locate(durations: number[], t: number): { chunk: number; offset: number } {
  if (!durations.length) return { chunk: 0, offset: 0 };
  let rest = Math.max(0, t);
  for (let i = 0; i < durations.length; i++) {
    if (rest < durations[i] || i === durations.length - 1) {
      return { chunk: i, offset: Math.min(rest, durations[i]) };
    }
    rest -= durations[i];
  }
  return { chunk: durations.length - 1, offset: durations[durations.length - 1] };
}
