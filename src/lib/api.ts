// Client for our own web service (spec §5, API).
import { getPrefs } from './prefs';

export class AuthError extends Error {
  constructor() {
    super('Wrong passphrase.');
  }
}
/** A request the server will never accept (bad input). Retrying won't help. */
export class PermanentError extends Error {}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      reject(new DOMException('Aborted', 'AbortError'));
    });
  });

function headers(extra: Record<string, string> = {}, passphrase = getPrefs().passphrase) {
  return { ...extra, authorization: `Bearer ${passphrase}` };
}

async function errorMessage(res: Response): Promise<string> {
  try {
    return (await res.json()).error || `HTTP ${res.status}`;
  } catch {
    return `HTTP ${res.status}`;
  }
}

/** Checks the passphrase and wakes Kokoro. */
export async function checkStatus(passphrase?: string): Promise<'up' | 'starting' | 'down'> {
  const res = await fetch('/api/status', { headers: headers({}, passphrase) });
  if (res.status === 401) throw new AuthError();
  if (!res.ok) throw new Error(await errorMessage(res));
  return (await res.json()).kokoro;
}

export async function listVoices(): Promise<{ voices: string[]; default: string }> {
  const res = await fetch('/api/voices', { headers: headers() });
  if (res.status === 401) throw new AuthError();
  if (!res.ok) throw new Error(await errorMessage(res));
  return res.json();
}

export interface TtsOptions {
  signal?: AbortSignal;
  /** Called while waiting for a sleeping or busy voice server. */
  onWaiting?: (waitSec: number) => void;
  /** How long to keep waiting for the voice server to wake. */
  maxWaitSec?: number;
}

/**
 * Convert one chunk of text to MP3.
 * Waits out a waking voice server (503/502/504/429 and network errors) for up to
 * `maxWaitSec`, then gives up with a normal Error so the caller can retry later.
 */
export async function tts(text: string, voice: string, opts: TtsOptions = {}): Promise<Blob> {
  const { signal, onWaiting, maxWaitSec = 180 } = opts;
  let waited = 0;
  for (;;) {
    let res: Response | null = null;
    try {
      res = await fetch('/api/tts', {
        method: 'POST',
        headers: headers({ 'content-type': 'application/json' }),
        body: JSON.stringify({ text, voice }),
        signal,
      });
    } catch (err) {
      if ((err as Error).name === 'AbortError') throw err;
      res = null; // network error: offline or server restarting
    }
    if (res?.ok) return new Blob([await res.arrayBuffer()], { type: 'audio/mpeg' });
    if (res?.status === 401) throw new AuthError();
    if (res && (res.status === 400 || res.status === 413)) throw new PermanentError(await errorMessage(res));
    if (res && ![429, 502, 503, 504].includes(res.status)) throw new Error(await errorMessage(res));

    const wait = Math.min(Number(res?.headers.get('retry-after')) || 5, 15);
    if (waited + wait > maxWaitSec) {
      throw new Error(res ? 'The voice server is not responding.' : 'No connection to the server.');
    }
    onWaiting?.(wait);
    await sleep(wait * 1000, signal);
    waited += wait;
  }
}
