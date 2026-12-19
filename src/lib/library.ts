// Operations on the queue. Every change that needs new audio kicks the generator.
import { db, newId, type Item } from './db';
import { chunkText, cleanText, titleFrom, MAX_ITEM_CHARS } from './text';
import type { Source } from './extract';
import { getPrefs } from './prefs';
import { generator } from './generator';

export class InputError extends Error {}

export interface NewItem {
  text: string;
  title?: string;
  source: Source;
  fileName?: string;
}

function validate(text: string): void {
  if (!text.trim()) throw new InputError('There is no text to read.');
  if (text.length > MAX_ITEM_CHARS) {
    throw new InputError(
      `That's ${text.length.toLocaleString()} characters; the limit is ${MAX_ITEM_CHARS.toLocaleString()} (about 3 hours of audio). Split it into parts and add them one at a time.`,
    );
  }
}

function speakable(item: Pick<Item, 'rawText' | 'cleanupEnabled'>): string {
  return item.cleanupEnabled ? cleanText(item.rawText) : item.rawText.trim();
}

export async function addItem(input: NewItem): Promise<string> {
  validate(input.text);
  const cleaned = cleanText(input.text);
  if (!cleaned) throw new InputError('After cleanup there was nothing left to read.');
  const id = newId();
  const chunks = chunkText(cleaned);
  const last = await db.items.orderBy('order').last();
  const item: Item = {
    id,
    title: input.title?.trim() || titleFrom(input.text),
    source: input.source,
    fileName: input.fileName,
    rawText: input.text,
    cleanText: cleaned,
    cleanupEnabled: true,
    voice: getPrefs().voice,
    order: (last?.order ?? 0) + 1,
    createdAt: Date.now(),
    status: 'waiting',
    chunkCount: chunks.length,
    chunksReady: 0,
    durationSec: 0,
    position: { chunk: 0, offsetSec: 0 },
    played: 0,
    version: 1,
  };
  await db.transaction('rw', db.items, db.chunks, async () => {
    await db.items.add(item);
    await db.chunks.bulkAdd(chunks.map((text, index) => ({ itemId: id, index, text })));
  });
  generator.kick();
  return id;
}

/** Throw away an item's audio and rebuild its chunks, e.g. after a voice or cleanup change. */
export async function rebuild(id: string, patch: Partial<Pick<Item, 'voice' | 'cleanupEnabled'>> = {}): Promise<void> {
  await db.transaction('rw', db.items, db.chunks, async () => {
    const item = await db.items.get(id);
    if (!item) return;
    const next = { ...item, ...patch };
    const text = speakable(next);
    const chunks = chunkText(text);
    await db.chunks.where('itemId').equals(id).delete();
    await db.chunks.bulkAdd(chunks.map((t, index) => ({ itemId: id, index, text: t })));
    await db.items.update(id, {
      ...patch,
      cleanText: text,
      status: 'waiting',
      error: undefined,
      chunkCount: chunks.length,
      chunksReady: 0,
      durationSec: 0,
      position: { chunk: 0, offsetSec: 0 },
      version: item.version + 1,
    });
  });
  generator.kick();
}

export async function retry(id: string): Promise<void> {
  await db.items.update(id, { status: 'waiting', error: undefined });
  generator.kick();
}

export async function rename(id: string, title: string): Promise<void> {
  if (title.trim()) await db.items.update(id, { title: title.trim() });
}

export async function deleteItem(id: string): Promise<void> {
  await db.transaction('rw', db.items, db.chunks, async () => {
    await db.chunks.where('itemId').equals(id).delete();
    await db.items.delete(id);
  });
}

export async function setPlayed(id: string, played: boolean): Promise<void> {
  await db.items.update(id, {
    played: played ? 1 : 0,
    playedAt: played ? Date.now() : undefined,
    position: { chunk: 0, offsetSec: 0 },
  });
  if (!played) generator.kick();
}

/** Move an unplayed item up or down one place, or to the top. */
export async function move(id: string, where: 'up' | 'down' | 'top'): Promise<void> {
  await db.transaction('rw', db.items, async () => {
    const queue = await unplayedQueue();
    const i = queue.findIndex((it) => it.id === id);
    if (i < 0) return;
    const j = where === 'top' ? 0 : where === 'up' ? i - 1 : i + 1;
    if (j < 0 || j >= queue.length || j === i) return;
    const [moved] = queue.splice(i, 1);
    queue.splice(j, 0, moved);
    // Renumber so the order is explicit and gap-free.
    await Promise.all(queue.map((it, k) => db.items.update(it.id, { order: k + 1 })));
  });
  generator.kick();
}

export async function unplayedQueue(): Promise<Item[]> {
  return db.items.where('played').equals(0).sortBy('order');
}

/** Delete played items older than the auto-delete setting. */
export async function deleteOldPlayed(days: number | null): Promise<number> {
  if (days == null) return 0;
  const cutoff = Date.now() - days * 86_400_000;
  const old = (await db.items.where('played').equals(1).toArray()).filter((it) => (it.playedAt ?? 0) < cutoff);
  for (const it of old) await deleteItem(it.id);
  return old.length;
}

export async function deleteAllPlayed(): Promise<number> {
  const played = await db.items.where('played').equals(1).toArray();
  for (const it of played) await deleteItem(it.id);
  return played.length;
}
