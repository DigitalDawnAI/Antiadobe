import { useSyncExternalStore } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type Item } from './db';
import { generator, type GeneratorState } from './generator';

function subscribeGenerator(fn: () => void) {
  generator.addEventListener('change', fn);
  return () => generator.removeEventListener('change', fn);
}

export function useGenerator(): GeneratorState {
  return useSyncExternalStore(subscribeGenerator, () => generator.state, () => generator.state);
}

/** All items in queue order. */
export function useItems(): Item[] | undefined {
  return useLiveQuery(() => db.items.orderBy('order').toArray(), []);
}
