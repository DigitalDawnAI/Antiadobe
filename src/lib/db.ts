// On-device library (spec §5, data model). Text and audio never leave the phone
// except as text sent to our own server for conversion.
import Dexie, { type EntityTable, type Table } from 'dexie';
import type { Source } from './extract';

export type ItemStatus = 'waiting' | 'preparing' | 'ready' | 'error';

export interface Position {
  chunk: number;
  offsetSec: number;
}

export interface Item {
  id: string;
  title: string;
  source: Source;
  fileName?: string;
  rawText: string;
  cleanText: string;
  cleanupEnabled: boolean;
  voice: string;
  order: number;
  createdAt: number;
  status: ItemStatus;
  error?: string;
  chunkCount: number;
  chunksReady: number;
  /** Sum of the durations of chunks generated so far. */
  durationSec: number;
  position: Position;
  /** 0 or 1: IndexedDB can't index booleans. */
  played: 0 | 1;
  playedAt?: number;
  /** Bumped whenever the item's chunks are rebuilt, so stale generation results are dropped. */
  version: number;
}

export interface Chunk {
  itemId: string;
  index: number;
  text: string;
  audio?: Blob;
  durationSec?: number;
}

class LibraryDB extends Dexie {
  items!: EntityTable<Item, 'id'>;
  chunks!: Table<Chunk, [string, number]>;

  constructor() {
    super('talk-to-me');
    this.version(1).stores({
      items: 'id, order, played, status',
      chunks: '[itemId+index], itemId',
    });
  }
}

export const db = new LibraryDB();

export function newId(): string {
  return crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}
