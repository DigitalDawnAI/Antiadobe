import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { getPrefs } from './lib/prefs';
import { deleteOldPlayed } from './lib/library';
import { generator } from './lib/generator';
import { player } from './lib/player';
import './styles.css';

// Ask iOS not to evict the library (spec §4.9). Home Screen apps are usually granted this.
void navigator.storage?.persist?.().catch(() => false);

void (async () => {
  await deleteOldPlayed(getPrefs().autoDeletePlayedDays).catch(() => 0);
  await player.restore().catch(() => undefined);
  generator.kick();
})();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
