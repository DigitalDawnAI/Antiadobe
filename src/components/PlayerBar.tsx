import { player, usePlayer } from '../lib/player';
import { RATES } from '../lib/prefs';
import { clock } from '../lib/format';

export function PlayerBar() {
  const s = usePlayer();
  const playing = s.status === 'playing' || s.status === 'loading' || s.status === 'waiting';
  const hasItem = Boolean(s.itemId);

  function cycleRate() {
    const i = RATES.indexOf(s.rate);
    player.setRate(RATES[(i + 1) % RATES.length] ?? 1);
  }

  return (
    <section className="player" aria-label="Player">
      {hasItem && (
        <>
          <div className="player-title">
            <span className="ellipsis">{s.title}</span>
            {s.mode === 'all' && s.queueLength > 1 && (
              <span className="muted small">
                {' '}
                · {s.queueIndex} of {s.queueLength}
              </span>
            )}
          </div>
          <input
            className="scrub"
            type="range"
            min={0}
            max={Math.max(1, s.known)}
            step={1}
            value={Math.min(s.time, s.known)}
            onChange={(e) => void player.seekTo(Number(e.target.value))}
            aria-label="Position"
            disabled={!s.known}
          />
          <div className="times small muted">
            <span>{clock(s.time)}</span>
            <span>{s.known < s.total - 1 ? `~${clock(s.total)}` : clock(s.total)}</span>
          </div>
          <div className="controls">
            <button className="icon-btn" aria-label="Previous item" onClick={() => void player.previous()}>
              ⏮
            </button>
            <button className="icon-btn skip" aria-label="Back 15 seconds" onClick={() => player.back()}>
              −15
            </button>
            <button className="play-btn" aria-label={playing ? 'Pause' : 'Play'} onClick={() => player.toggle()}>
              {playing ? '❚❚' : '▶'}
            </button>
            <button className="icon-btn skip" aria-label="Forward 30 seconds" onClick={() => player.forward()}>
              +30
            </button>
            <button className="icon-btn" aria-label="Next item" onClick={() => void player.next()}>
              ⏭
            </button>
          </div>
          <div className="player-foot">
            <button className="chip" onClick={cycleRate} aria-label={`Speed ${s.rate}×. Tap to change.`}>
              {s.rate}×
            </button>
            {s.status === 'waiting' && <span className="muted small">Preparing audio…</span>}
          </div>
        </>
      )}
      {s.message && s.status !== 'waiting' && <p className="small muted player-msg">{s.message}</p>}
    </section>
  );
}
