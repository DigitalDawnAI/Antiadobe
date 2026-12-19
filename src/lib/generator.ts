// Background audio preparation (spec §4.4): one chunk at a time, in queue order,
// with the item that's playing first. Runs only while the app is open (iOS pauses
// web apps in the background), so it resumes whenever the app becomes visible.
import { db, type Item } from './db';
import { tts, AuthError, PermanentError } from './api';
import { mp3Info } from './mp3.js';

export type GeneratorState =
  | { kind: 'idle' }
  | { kind: 'working'; itemId: string; title: string }
  | { kind: 'waking' }
  | { kind: 'offline' }
  | { kind: 'auth' };

const RETRY_DELAYS_MS = [2000, 5000, 10000];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function durationOf(blob: Blob): Promise<number> {
  const info = mp3Info(new Uint8Array(await blob.arrayBuffer()));
  // Fallback: Kokoro's MP3 is 128 kbps CBR.
  return info.durationSec || (blob.size * 8) / 128000;
}

class Generator extends EventTarget {
  state: GeneratorState = { kind: 'idle' };
  private running = false;
  private again = false;
  private priorityId: string | null = null;

  /** Ask for the playing item to be prepared before anything else. */
  prioritize(itemId: string | null): void {
    this.priorityId = itemId;
    this.kick();
  }

  kick(): void {
    if (this.running) {
      this.again = true;
      return;
    }
    void this.loop();
  }

  private setState(s: GeneratorState): void {
    this.state = s;
    this.dispatchEvent(new Event('change'));
  }

  private async nextItem(): Promise<Item | undefined> {
    const todo = (await db.items.where('played').equals(0).sortBy('order')).filter(
      (it) => it.status === 'waiting' || it.status === 'preparing',
    );
    return todo.find((it) => it.id === this.priorityId) ?? todo[0];
  }

  private async loop(): Promise<void> {
    this.running = true;
    try {
      for (;;) {
        this.again = false;
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          this.setState({ kind: 'offline' });
          return;
        }
        const item = await this.nextItem();
        if (!item) break;
        const ok = await this.prepare(item);
        if (!ok) return; // stopped (auth or offline); state already set
      }
      this.setState({ kind: 'idle' });
    } finally {
      this.running = false;
      if (this.again && this.state.kind !== 'auth') this.kick();
    }
  }

  /** Returns false if generation should stop entirely. */
  private async prepare(item: Item): Promise<boolean> {
    const { id, version } = item;
    await db.items.update(id, { status: 'preparing' });
    this.setState({ kind: 'working', itemId: id, title: item.title });

    for (;;) {
      // A higher-priority item (the one being played) jumps the queue between chunks.
      if (this.priorityId && this.priorityId !== id) {
        const pri = await db.items.get(this.priorityId);
        if (pri && !pri.played && (pri.status === 'waiting' || pri.status === 'preparing')) return true;
      }
      const current = await db.items.get(id);
      if (!current || current.version !== version || current.played) return true; // deleted, rebuilt or played
      const chunk = (await db.chunks.where('itemId').equals(id).sortBy('index')).find((c) => !c.audio);
      if (!chunk) {
        await db.items.update(id, { status: 'ready' });
        return true;
      }

      let blob: Blob | null = null;
      let lastError = '';
      for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length && !blob; attempt++) {
        try {
          blob = await tts(chunk.text, current.voice, {
            onWaiting: () => this.setState({ kind: 'waking' }),
          });
        } catch (err) {
          if (err instanceof AuthError) {
            await db.items.update(id, { status: 'waiting' });
            this.setState({ kind: 'auth' });
            return false;
          }
          if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            await db.items.update(id, { status: 'waiting' });
            this.setState({ kind: 'offline' });
            return false;
          }
          lastError = (err as Error).message;
          if (err instanceof PermanentError) break;
          if (attempt < RETRY_DELAYS_MS.length) await sleep(RETRY_DELAYS_MS[attempt]);
        }
      }
      if (!blob) {
        await db.items.update(id, { status: 'error', error: lastError || 'Could not prepare audio.' });
        return true; // move on to the next item
      }
      this.setState({ kind: 'working', itemId: id, title: current.title });

      const durationSec = await durationOf(blob);
      const saved = await db.transaction('rw', db.items, db.chunks, async () => {
        const fresh = await db.items.get(id);
        if (!fresh || fresh.version !== version) return false;
        await db.chunks.update([id, chunk.index], { audio: blob!, durationSec });
        await db.items.update(id, {
          chunksReady: fresh.chunksReady + 1,
          durationSec: fresh.durationSec + durationSec,
        });
        return true;
      });
      if (saved) this.dispatchEvent(new CustomEvent('chunk', { detail: { itemId: id, index: chunk.index } }));
    }
  }
}

export const generator = new Generator();

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => generator.kick());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') generator.kick();
  });
}
