// Playback (spec §4.5–4.7). One <audio> element plays an item chunk by chunk,
// swapping `src` when a chunk ends: the design that passed the M0 iPhone test.
import { useSyncExternalStore } from 'react';
import { db, type Item } from './db';
import { generator } from './generator';
import { getPrefs, setPrefs } from './prefs';
import { setPlayed, unplayedQueue } from './library';
import { estimateSeconds } from './text';
import { itemTime, locate, totalOf } from './timeline';
import { SILENT_MP3 } from './silent';

export type PlayStatus = 'idle' | 'loading' | 'waiting' | 'playing' | 'paused';
export type PlayMode = 'single' | 'all';

export interface PlayerSnapshot {
  itemId: string | null;
  title: string;
  status: PlayStatus;
  mode: PlayMode;
  /** Seconds from the start of the item. */
  time: number;
  /** Seconds of audio prepared so far. */
  known: number;
  /** Best guess at the item's full length. */
  total: number;
  rate: number;
  queueIndex: number;
  queueLength: number;
  message: string | null;
}

const BACK_SEC = 15;
const FORWARD_SEC = 30;
const SAVE_EVERY_MS = 5000;

class Player extends EventTarget {
  private audio: HTMLAudioElement;
  private item: Item | null = null;
  private chunk = 0;
  private durations: number[] = [];
  private url: string | null = null;
  private pendingSeek: number | null = null;
  private loadToken = 0;
  private lastSave = 0;
  private unlocked = false;
  private snap: PlayerSnapshot;
  /** The next chunk (possibly of the next item), ready to swap in without any async work. */
  private prefetched: { item: Item; index: number; offset: number; url: string } | null = null;

  constructor() {
    super();
    const prefs = getPrefs();
    this.snap = {
      itemId: null,
      title: '',
      status: 'idle',
      mode: 'all',
      time: 0,
      known: 0,
      total: 0,
      rate: prefs.playbackRate,
      queueIndex: 0,
      queueLength: 0,
      message: null,
    };
    const a = document.createElement('audio');
    a.preload = 'auto';
    a.setAttribute('playsinline', '');
    a.style.display = 'none';
    document.body.appendChild(a);
    this.audio = a;

    a.addEventListener('loadedmetadata', () => {
      if (this.pendingSeek != null) {
        a.currentTime = Math.min(this.pendingSeek, Math.max(0, a.duration - 0.25));
        this.pendingSeek = null;
      }
    });
    a.addEventListener('timeupdate', () => this.onTime());
    a.addEventListener('playing', () => this.update({ status: 'playing', message: null }));
    a.addEventListener('pause', () => {
      if (a.ended || this.isSilent()) return;
      if (this.snap.status === 'playing') this.update({ status: 'paused' });
      void this.savePosition();
    });
    a.addEventListener('ended', () => {
      if (!this.isSilent()) void this.onEnded();
    });
    a.addEventListener('error', () => {
      if (this.isSilent() || !this.item) return;
      this.update({ status: 'paused', message: 'This audio could not be played.' });
    });

    generator.addEventListener('chunk', (e) => {
      const { itemId, index } = (e as CustomEvent).detail;
      if (this.item?.id === itemId) void this.refreshDurations(index);
      if (!this.prefetched && this.item && this.snap.status === 'playing') void this.prefetchNext();
    });
    window.addEventListener('pagehide', () => void this.savePosition());
    this.setupMediaSession();
  }

  // ---------- public API ----------

  getSnapshot = (): PlayerSnapshot => this.snap;

  subscribe = (fn: () => void): (() => void) => {
    this.addEventListener('change', fn);
    return () => this.removeEventListener('change', fn);
  };

  /** On app start, show the last item in the player bar without playing it. */
  async restore(): Promise<void> {
    const id = getPrefs().lastItemId;
    const item = id ? await db.items.get(id) : undefined;
    if (!item || item.played) return;
    this.item = item;
    this.chunk = item.position.chunk;
    await this.loadDurations();
    this.pendingSeek = null;
    this.update({
      itemId: item.id,
      title: item.title,
      status: 'idle',
      time: itemTime(this.durations, item.position.chunk, item.position.offsetSec),
      ...(await this.queueInfo(item.id)),
    });
  }

  /** Must be called from a tap: starts an item from its saved position. */
  async play(itemId: string, mode: PlayMode, fromStart = false): Promise<void> {
    this.unlock();
    const item = await db.items.get(itemId);
    if (!item) return;
    if (item.played) await setPlayed(item.id, false);
    const fresh = (await db.items.get(itemId))!;
    this.update({ mode });
    await this.open(fresh, fromStart ? 0 : fresh.position.chunk, fromStart ? 0 : fresh.position.offsetSec, true);
  }

  /** Play/pause button. */
  toggle(): void {
    if (!this.item) return;
    const s = this.snap.status;
    if (s === 'playing' || s === 'loading' || s === 'waiting') {
      this.loadToken++; // cancel a pending load or wait
      this.audio.pause();
      this.update({ status: 'paused' });
      return;
    }
    if (s === 'idle' || !this.audio.src || this.isSilent()) {
      void this.play(this.item.id, this.snap.mode);
      return;
    }
    void this.audio.play().catch(() => this.update({ status: 'paused' }));
  }

  stop(): void {
    this.loadToken++;
    this.audio.pause();
    void this.savePosition();
    this.item = null;
    this.durations = [];
    this.clearPrefetch();
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = null;
    this.audio.removeAttribute('src');
    this.audio.load();
    setPrefs({ lastItemId: null });
    if ('mediaSession' in navigator) navigator.mediaSession.metadata = null;
    this.update({ itemId: null, title: '', status: 'idle', time: 0, known: 0, total: 0, message: null });
  }

  back(): void {
    void this.seekTo(this.snap.time - BACK_SEC);
  }

  forward(): void {
    void this.seekTo(this.snap.time + FORWARD_SEC);
  }

  async seekTo(t: number): Promise<void> {
    if (!this.item || !this.durations.length) return;
    const known = totalOf(this.durations);
    const target = Math.max(0, Math.min(t, known - 0.5));
    const loc = locate(this.durations, target);
    if (loc.chunk === this.chunk && this.audio.src && !this.isSilent() && this.snap.status !== 'idle') {
      this.audio.currentTime = loc.offset;
      this.update({ time: target });
    } else {
      const autoplay = this.snap.status === 'playing';
      await this.loadChunk(loc.chunk, loc.offset, autoplay);
    }
    void this.savePosition(true);
  }

  async next(): Promise<void> {
    if (!this.item) return;
    const queue = await unplayedQueue();
    const i = queue.findIndex((it) => it.id === this.item!.id);
    const nxt = i >= 0 ? queue[i + 1] : queue[0];
    if (nxt) await this.play(nxt.id, this.snap.mode);
  }

  async previous(): Promise<void> {
    if (!this.item) return;
    if (this.snap.time > 5) {
      await this.seekTo(0);
      return;
    }
    const queue = await unplayedQueue();
    const i = queue.findIndex((it) => it.id === this.item!.id);
    if (i > 0) await this.play(queue[i - 1].id, this.snap.mode);
    else await this.seekTo(0);
  }

  setRate(rate: number): void {
    setPrefs({ playbackRate: rate });
    this.applyRate();
    this.update({ rate });
  }

  // ---------- internals ----------

  private update(patch: Partial<PlayerSnapshot>): void {
    this.snap = { ...this.snap, ...patch };
    this.dispatchEvent(new Event('change'));
    this.updatePositionState();
  }

  private isSilent(): boolean {
    return this.audio.src === SILENT_MP3;
  }

  /** Called synchronously in a tap so iOS lets this element play later. */
  private unlock(): void {
    if (this.unlocked) return;
    this.unlocked = true;
    this.audio.src = SILENT_MP3;
    void this.audio.play().catch(() => {});
  }

  private applyRate(): void {
    const r = getPrefs().playbackRate;
    this.audio.defaultPlaybackRate = r;
    this.audio.playbackRate = r;
    const a = this.audio as HTMLAudioElement & { webkitPreservesPitch?: boolean };
    a.preservesPitch = true;
    a.webkitPreservesPitch = true;
  }

  private async queueInfo(itemId: string): Promise<{ queueIndex: number; queueLength: number }> {
    const queue = await unplayedQueue();
    return { queueIndex: Math.max(0, queue.findIndex((it) => it.id === itemId)) + 1, queueLength: queue.length };
  }

  private async loadDurations(): Promise<void> {
    if (!this.item) return;
    const chunks = await db.chunks.where('itemId').equals(this.item.id).sortBy('index');
    const durations: number[] = [];
    for (const c of chunks) {
      if (c.durationSec == null) break; // only the prepared prefix is seekable
      durations.push(c.durationSec);
    }
    this.durations = durations;
    const fresh = await db.items.get(this.item.id);
    if (fresh) this.item = fresh;
    const known = totalOf(durations);
    const remainingChars = chunks.slice(durations.length).reduce((n, c) => n + c.text.length, 0);
    this.update({ known, total: known + estimateSeconds(remainingChars) });
  }

  private async refreshDurations(index: number): Promise<void> {
    if (index >= this.durations.length) await this.loadDurations();
  }

  private async open(item: Item, chunk: number, offset: number, autoplay: boolean): Promise<void> {
    this.clearPrefetch();
    this.item = item;
    setPrefs({ lastItemId: item.id });
    generator.prioritize(item.id);
    await this.loadDurations();
    this.update({
      itemId: item.id,
      title: item.title,
      message: null,
      time: itemTime(this.durations, chunk, offset),
      ...(await this.queueInfo(item.id)),
    });
    await this.loadChunk(chunk, offset, autoplay);
  }

  private async loadChunk(index: number, offset: number, autoplay: boolean): Promise<void> {
    const item = this.item;
    if (!item) return;
    const token = ++this.loadToken;
    this.update({ status: 'loading' });
    let chunk = await db.chunks.get([item.id, index]);
    if (!chunk && index !== 0) return this.loadChunk(0, 0, autoplay); // item was rebuilt
    if (!chunk) {
      this.update({ status: 'paused', message: 'This item has no text.' });
      return;
    }
    if (!chunk.audio) {
      this.update({ status: 'waiting', message: 'Preparing audio…' });
      generator.prioritize(item.id);
      chunk = await this.waitForAudio(item.id, index, token);
      if (!chunk || token !== this.loadToken) return;
    }
    if (token !== this.loadToken) return;
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = URL.createObjectURL(chunk.audio!);
    this.chunk = index;
    this.pendingSeek = offset > 0.25 ? offset : null;
    this.audio.src = this.url;
    this.applyRate();
    this.updateMetadata();
    this.update({ time: itemTime(this.durations, index, offset), message: null });
    if (autoplay) {
      try {
        await this.audio.play();
      } catch {
        this.update({ status: 'paused', message: 'Tap play to continue.' });
      }
    } else {
      this.update({ status: 'paused' });
    }
    void this.prefetchNext();
  }

  private clearPrefetch(): void {
    if (this.prefetched) URL.revokeObjectURL(this.prefetched.url);
    this.prefetched = null;
  }

  /** Find what plays after the current chunk and turn it into a blob URL now. */
  private async prefetchNext(): Promise<void> {
    const item = this.item;
    if (!item) return;
    let target: { item: Item; index: number; offset: number } | null = null;
    if (this.chunk + 1 < item.chunkCount) {
      target = { item, index: this.chunk + 1, offset: 0 };
    } else if (this.snap.mode === 'all') {
      const queue = await unplayedQueue();
      const i = queue.findIndex((it) => it.id === item.id);
      const nxt = i >= 0 ? queue[i + 1] : queue.find((it) => it.id !== item.id);
      if (nxt) target = { item: nxt, index: nxt.position.chunk, offset: nxt.position.offsetSec };
    }
    if (!target) return;
    const p = this.prefetched;
    if (p && p.item.id === target.item.id && p.index === target.index) return;
    const chunk = await db.chunks.get([target.item.id, target.index]);
    if (!chunk?.audio || this.item !== item) return;
    this.clearPrefetch();
    this.prefetched = { ...target, url: URL.createObjectURL(chunk.audio) };
  }

  /** Swap in the prefetched chunk and start it straight away (no awaits before play). */
  private swapToPrefetched(): boolean {
    const p = this.prefetched;
    if (!p) return false;
    this.prefetched = null;
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = p.url;
    this.item = p.item;
    this.chunk = p.index;
    this.loadToken++;
    this.pendingSeek = p.offset > 0.25 ? p.offset : null;
    this.audio.src = p.url;
    this.applyRate();
    void this.audio.play().catch(() => this.update({ status: 'paused', message: 'Tap play to continue.' }));
    return true;
  }

  private async waitForAudio(itemId: string, index: number, token: number) {
    for (;;) {
      if (token !== this.loadToken) return undefined;
      const [chunk, item] = await Promise.all([db.chunks.get([itemId, index]), db.items.get(itemId)]);
      if (chunk?.audio) return chunk;
      if (!item || !chunk) return undefined;
      if (item.status === 'error') {
        this.update({ status: 'paused', message: item.error || 'Audio could not be prepared.' });
        return undefined;
      }
      await new Promise<void>((resolve) => {
        const done = () => {
          generator.removeEventListener('chunk', done);
          clearTimeout(t);
          resolve();
        };
        const t = setTimeout(done, 1000);
        generator.addEventListener('chunk', done);
      });
    }
  }

  private onTime(): void {
    if (!this.item || this.isSilent()) return;
    this.update({ time: itemTime(this.durations, this.chunk, this.audio.currentTime) });
    void this.savePosition();
    if (!this.prefetched && this.audio.duration - this.audio.currentTime < 20) void this.prefetchNext();
  }

  private async savePosition(force = false): Promise<void> {
    if (!this.item || this.isSilent() || !this.audio.src || this.pendingSeek != null) return;
    const now = Date.now();
    if (!force && now - this.lastSave < SAVE_EVERY_MS && !this.audio.paused) return;
    this.lastSave = now;
    await db.items.update(this.item.id, {
      position: { chunk: this.chunk, offsetSec: this.audio.currentTime || 0 },
    });
  }

  private async onEnded(): Promise<void> {
    const item = this.item;
    if (!item) return;
    const p = this.prefetched;
    if (p && p.item.id === item.id && p.index === this.chunk + 1) {
      // Next chunk of the same item: switch first, bookkeeping after.
      this.swapToPrefetched();
      this.update({ time: itemTime(this.durations, this.chunk, 0) });
      void this.prefetchNext();
      return;
    }
    if (p && p.item.id !== item.id && this.snap.mode === 'all' && this.chunk + 1 >= item.chunkCount) {
      // Next item in Play All: switch first, then mark the finished one played.
      const nextItem = p.item;
      this.swapToPrefetched();
      await setPlayed(item.id, true);
      setPrefs({ lastItemId: nextItem.id });
      generator.prioritize(nextItem.id);
      await this.loadDurations();
      this.update({
        itemId: nextItem.id,
        title: nextItem.title,
        message: null,
        time: itemTime(this.durations, this.chunk, p.offset),
        ...(await this.queueInfo(nextItem.id)),
      });
      this.updateMetadata();
      void this.prefetchNext();
      return;
    }
    const fresh = await db.items.get(item.id);
    if (!fresh) return this.stop();
    this.item = fresh;
    if (this.chunk + 1 < fresh.chunkCount) {
      await this.loadChunk(this.chunk + 1, 0, true);
      return;
    }
    // Item finished.
    await setPlayed(fresh.id, true);
    if (this.snap.mode === 'all') {
      const [nxt] = await unplayedQueue();
      if (nxt) {
        await this.open(nxt, nxt.position.chunk, nxt.position.offsetSec, true);
        return;
      }
    }
    this.stop();
    this.update({ message: this.snap.mode === 'all' ? 'You reached the end of your queue.' : 'Finished.' });
  }

  private updateMetadata(): void {
    if (!('mediaSession' in navigator) || !this.item) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: this.item.title,
      artist: 'Talk to Me',
      album: this.snap.queueLength ? `Queue (${this.snap.queueIndex} of ${this.snap.queueLength})` : 'Talk to Me',
      artwork: [
        { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
        { src: '/icon-180.png', sizes: '180x180', type: 'image/png' },
      ],
    });
  }

  private lastPositionState = 0;
  private updatePositionState(): void {
    if (!('mediaSession' in navigator) || !this.item || !this.snap.known) return;
    const now = Date.now();
    if (now - this.lastPositionState < 1000) return;
    this.lastPositionState = now;
    try {
      navigator.mediaSession.setPositionState({
        duration: this.snap.known,
        position: Math.min(this.snap.time, this.snap.known),
        playbackRate: this.audio.playbackRate || 1,
      });
    } catch {
      /* not supported */
    }
  }

  private setupMediaSession(): void {
    if (!('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    const handlers: Partial<Record<MediaSessionAction, MediaSessionActionHandler>> = {
      play: () => {
        if (this.snap.status !== 'playing') this.toggle();
      },
      pause: () => {
        if (this.snap.status === 'playing' || this.snap.status === 'waiting' || this.snap.status === 'loading') this.toggle();
      },
      seekbackward: () => this.back(),
      seekforward: () => this.forward(),
      seekto: (d) => {
        if (d.seekTime != null) void this.seekTo(d.seekTime);
      },
    };
    for (const [action, fn] of Object.entries(handlers)) {
      try {
        ms.setActionHandler(action as MediaSessionAction, fn!);
      } catch {
        /* unsupported action */
      }
    }
  }
}

export const player = new Player();

export function usePlayer(): PlayerSnapshot {
  return useSyncExternalStore(player.subscribe, player.getSnapshot, player.getSnapshot);
}
