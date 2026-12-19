import { useLiveQuery } from 'dexie-react-hooks';
import { db, type Item } from '../lib/db';
import { Sheet } from './Sheet';
import { player } from '../lib/player';
import { getPrefs } from '../lib/prefs';
import { deleteItem, move, rebuild, rename, retry, setPlayed } from '../lib/library';

export function ItemMenu({ item: initial, onClose }: { item: Item; onClose: () => void }) {
  // Follow live changes (e.g. status) while the menu is open.
  const item = useLiveQuery(() => db.items.get(initial.id), [initial.id]) ?? initial;
  const isCurrent = player.getSnapshot().itemId === item.id;
  const voice = getPrefs().voice;

  const act = (fn: () => unknown) => async () => {
    await fn();
    onClose();
  };
  const stopIfCurrent = () => {
    if (player.getSnapshot().itemId === item.id) player.stop();
  };

  return (
    <Sheet title={item.title} onClose={onClose}>
      <div className="menu">
        <button onClick={act(() => player.play(item.id, 'single', true))}>▶ Play from the start</button>
        {!item.played && (
          <>
            <button onClick={act(() => move(item.id, 'top'))}>Move to top</button>
            <div className="menu-pair">
              <button onClick={() => void move(item.id, 'up')}>Move up</button>
              <button onClick={() => void move(item.id, 'down')}>Move down</button>
            </div>
          </>
        )}
        <button
          onClick={act(() => {
            const t = window.prompt('Rename', item.title);
            if (t != null) return rename(item.id, t);
          })}
        >
          Rename
        </button>
        <button
          onClick={act(() => {
            if (!item.played) stopIfCurrent();
            return setPlayed(item.id, !item.played);
          })}
        >
          {item.played ? 'Mark as unplayed' : 'Mark as played'}
        </button>
        {item.status === 'error' && <button onClick={act(() => retry(item.id))}>Retry preparing audio</button>}
        <label className="menu-toggle">
          <input
            type="checkbox"
            checked={!item.cleanupEnabled}
            onChange={async (e) => {
              if (!window.confirm('This prepares the audio again from the start. Continue?')) return;
              stopIfCurrent();
              await rebuild(item.id, { cleanupEnabled: !e.target.checked });
            }}
          />
          <span>
            Read text exactly as entered
            <small>Skips removing links, footnote markers and lines like “Subscribe”.</small>
          </span>
        </label>
        <button
          onClick={act(async () => {
            if (!window.confirm(`Prepare this item again with the voice “${voice}”?`)) return;
            stopIfCurrent();
            await rebuild(item.id, { voice });
          })}
        >
          Regenerate with current voice{item.voice !== voice ? ` (now ${item.voice})` : ''}
        </button>
        <button
          className="danger"
          onClick={act(async () => {
            if (!window.confirm(`Delete “${item.title}”?`)) return;
            stopIfCurrent();
            await deleteItem(item.id);
          })}
        >
          Delete
        </button>
        {isCurrent && <p className="muted small">This item is in the player.</p>}
      </div>
    </Sheet>
  );
}
