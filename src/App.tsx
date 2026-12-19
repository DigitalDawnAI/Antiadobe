import { useState } from 'react';
import { usePrefs } from './lib/prefs';
import { useGenerator, useItems } from './lib/hooks';
import { usePlayer, player } from './lib/player';
import type { Item } from './lib/db';
import { Passphrase } from './components/Passphrase';
import { Queue } from './components/Queue';
import { AddSheet } from './components/AddSheet';
import { ItemMenu } from './components/ItemMenu';
import { PlayerBar } from './components/PlayerBar';
import { Settings } from './components/Settings';
import { StatusLine } from './components/StatusLine';

export function App() {
  const prefs = usePrefs();
  const gen = useGenerator();
  if (!prefs.passphrase || gen.kind === 'auth') return <Passphrase rejected={gen.kind === 'auth'} />;
  return <Main />;
}

function Main() {
  const items = useItems();
  const snap = usePlayer();
  const [adding, setAdding] = useState(false);
  const [settings, setSettings] = useState(false);
  const [menuFor, setMenuFor] = useState<Item | null>(null);

  const queue = (items ?? []).filter((it) => !it.played);
  const played = (items ?? []).filter((it) => it.played).sort((a, b) => (b.playedAt ?? 0) - (a.playedAt ?? 0));
  const showBar = Boolean(snap.itemId || snap.message);

  return (
    <div className={`app ${showBar ? 'with-bar' : ''}`}>
      <header className="top">
        <h1>Talk to Me</h1>
        <button className="icon-btn" aria-label="Settings" onClick={() => setSettings(true)}>
          <GearIcon />
        </button>
      </header>

      <StatusLine items={queue} />

      {queue.length > 0 && (
        <button className="play-all" onClick={() => void player.play(queue[0].id, 'all')}>
          ▶ Play All <span className="muted">({queue.length})</span>
        </button>
      )}

      {items && queue.length === 0 && (
        <div className="empty">
          <p>Nothing in your queue.</p>
          <p className="muted">Tap <b>+ Add</b> to paste text or upload a .txt or .docx file.</p>
        </div>
      )}

      <Queue items={queue} onMenu={setMenuFor} />

      {played.length > 0 && (
        <details className="played">
          <summary>Played ({played.length})</summary>
          <Queue items={played} onMenu={setMenuFor} />
        </details>
      )}

      <button className="fab" onClick={() => setAdding(true)} aria-label="Add text or file">
        + Add
      </button>

      {showBar && <PlayerBar />}
      {adding && <AddSheet onClose={() => setAdding(false)} />}
      {settings && <Settings onClose={() => setSettings(false)} playedCount={played.length} itemCount={items?.length ?? 0} />}
      {menuFor && <ItemMenu item={menuFor} onClose={() => setMenuFor(null)} />}
    </div>
  );
}

function GearIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
    </svg>
  );
}
