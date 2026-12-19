import type { Item } from '../lib/db';
import { useGenerator } from '../lib/hooks';

/** "Ready for offline: 4 of 5" plus what the generator is doing (spec §4.4). */
export function StatusLine({ items }: { items: Item[] }) {
  const gen = useGenerator();
  if (!items.length) return null;
  const ready = items.filter((it) => it.status === 'ready').length;
  const allReady = ready === items.length;

  let activity = '';
  if (gen.kind === 'working') activity = `Preparing “${gen.title}”… keep the app open.`;
  else if (gen.kind === 'waking') activity = 'Voice server is waking up (up to a minute)…';
  else if (gen.kind === 'offline') activity = 'Offline. Preparing will continue when you reconnect.';

  return (
    <div className={`status ${allReady ? 'ok' : ''}`} role="status">
      <span>{allReady ? '✓ All ready for offline' : `Ready for offline: ${ready} of ${items.length}`}</span>
      {activity && <span className="muted">{activity}</span>}
    </div>
  );
}
