import type { Item } from '../lib/db';
import { player, usePlayer } from '../lib/player';
import { retry } from '../lib/library';
import { minutes } from '../lib/format';
import { estimateSeconds } from '../lib/text';

function lengthSec(item: Item): number {
  if (item.status === 'ready') return item.durationSec;
  return estimateSeconds(item.cleanText.length);
}

/** Rough share of the item already listened to, for the thin progress bar. */
function progress(item: Item): number {
  if (!item.chunkCount || item.played) return 0;
  const avg = item.chunksReady ? item.durationSec / item.chunksReady : 90;
  return Math.min(1, (item.position.chunk + item.position.offsetSec / avg) / item.chunkCount);
}

function meta(item: Item, isCurrent: boolean): string {
  const len = minutes(lengthSec(item));
  const p = progress(item);
  const left = p > 0.01 ? ` · ${minutes(lengthSec(item) * (1 - p))} left` : '';
  if (item.played) return `Played · ${len}`;
  switch (item.status) {
    case 'error':
      return `Couldn't prepare audio. Tap to retry.`;
    case 'waiting':
      return `Waiting to prepare · ~${len}`;
    case 'preparing':
      return `Preparing ${item.chunksReady}/${item.chunkCount} · ~${len}${isCurrent ? '' : left}`;
    default:
      return `Ready · ${len}${left}`;
  }
}

export function Queue({ items, onMenu }: { items: Item[]; onMenu: (item: Item) => void }) {
  const snap = usePlayer();
  if (!items.length) return null;

  function onTap(item: Item) {
    if (item.status === 'error') {
      void retry(item.id);
      return;
    }
    if (snap.itemId === item.id && snap.status !== 'idle') {
      player.toggle();
      return;
    }
    const busy = snap.itemId && snap.status === 'playing';
    if (busy && !window.confirm(`Play “${item.title}” now?`)) return;
    void player.play(item.id, 'single');
  }

  return (
    <ul className="queue">
      {items.map((item) => {
        const isCurrent = snap.itemId === item.id;
        const p = progress(item);
        return (
          <li key={item.id} className={`row ${isCurrent ? 'current' : ''} ${item.status === 'error' ? 'has-error' : ''}`}>
            <button className="row-main" onClick={() => onTap(item)}>
              <span className="row-title">
                {isCurrent && snap.status === 'playing' && <span className="eq" aria-label="Playing" />}
                {item.title}
              </span>
              <span className="row-meta">{meta(item, isCurrent)}</span>
              {p > 0 && (
                <span className="row-progress" aria-hidden="true">
                  <span style={{ width: `${p * 100}%` }} />
                </span>
              )}
            </button>
            <button className="icon-btn row-more" aria-label={`More options for ${item.title}`} onClick={() => onMenu(item)}>
              ⋯
            </button>
          </li>
        );
      })}
    </ul>
  );
}
