import { useEffect, useRef, useState } from 'react';
import { Sheet } from './Sheet';
import { listVoices, tts } from '../lib/api';
import { RATES, setPrefs, usePrefs } from '../lib/prefs';
import { player } from '../lib/player';
import { deleteAllPlayed } from '../lib/library';
import { megabytes } from '../lib/format';
import { SILENT_MP3 } from '../lib/silent';

const FALLBACK_VOICES = ['af_heart', 'af_bella', 'af_nicole', 'am_michael', 'am_fenrir', 'bf_emma', 'bm_george'];

/** "af_heart" → "Heart (US, female)" */
function voiceLabel(id: string): string {
  const m = /^([ab])([fm])_(.+)$/.exec(id);
  if (!m) return id;
  const name = m[3].replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  return `${name} (${m[1] === 'a' ? 'US' : 'UK'}, ${m[2] === 'f' ? 'female' : 'male'})`;
}

export function Settings({ onClose, playedCount, itemCount }: { onClose: () => void; playedCount: number; itemCount: number }) {
  const prefs = usePrefs();
  const [voices, setVoices] = useState<string[]>(FALLBACK_VOICES);
  const [usage, setUsage] = useState<{ used: number; persisted: boolean } | null>(null);
  const [sample, setSample] = useState<'idle' | 'loading' | 'error'>('idle');
  const sampleAudio = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    listVoices()
      .then((v) => v.voices.length && setVoices(v.voices.filter((id) => !/_v0|_inno$/.test(id))))
      .catch(() => undefined);
    void (async () => {
      const est = await navigator.storage?.estimate?.();
      const persisted = (await navigator.storage?.persisted?.()) ?? false;
      if (est) setUsage({ used: est.usage ?? 0, persisted });
    })();
  }, []);

  async function playSample() {
    // Unlock a separate element inside the tap, as the player does.
    const a = sampleAudio.current ?? new Audio();
    sampleAudio.current = a;
    a.src = SILENT_MP3;
    void a.play().catch(() => {});
    setSample('loading');
    try {
      const blob = await tts(`Hello. I'm ${voiceLabel(prefs.voice).split(' (')[0]}. This is how I'll read your articles to you.`, prefs.voice);
      a.src = URL.createObjectURL(blob);
      await a.play();
      setSample('idle');
    } catch {
      setSample('error');
    }
  }

  return (
    <Sheet title="Settings" onClose={onClose}>
      <div className="settings">
        <section>
          <label htmlFor="voice">Voice</label>
          <div className="row-inline">
            <select id="voice" value={prefs.voice} onChange={(e) => setPrefs({ voice: e.target.value })}>
              {(voices.includes(prefs.voice) ? voices : [prefs.voice, ...voices]).map((v) => (
                <option key={v} value={v}>
                  {voiceLabel(v)}
                </option>
              ))}
            </select>
            <button className="secondary" onClick={() => void playSample()} disabled={sample === 'loading'}>
              {sample === 'loading' ? '…' : 'Sample'}
            </button>
          </div>
          <p className="small muted">
            {sample === 'error' ? 'Could not play the sample. ' : ''}New items use this voice. To change an existing item, use its ⋯ menu.
          </p>
        </section>

        <section>
          <label htmlFor="rate">Playback speed</label>
          <select id="rate" value={prefs.playbackRate} onChange={(e) => player.setRate(Number(e.target.value))}>
            {RATES.map((r) => (
              <option key={r} value={r}>
                {r}×
              </option>
            ))}
          </select>
        </section>

        <section>
          <label htmlFor="autodelete">Delete played items</label>
          <select
            id="autodelete"
            value={prefs.autoDeletePlayedDays ?? 'never'}
            onChange={(e) => setPrefs({ autoDeletePlayedDays: e.target.value === 'never' ? null : Number(e.target.value) })}
          >
            <option value={1}>After 1 day</option>
            <option value={7}>After 7 days</option>
            <option value={30}>After 30 days</option>
            <option value="never">Never</option>
          </select>
          {playedCount > 0 && (
            <button
              className="secondary wide"
              onClick={async () => {
                if (window.confirm(`Delete ${playedCount} played item${playedCount === 1 ? '' : 's'} now?`)) await deleteAllPlayed();
              }}
            >
              Delete {playedCount} played item{playedCount === 1 ? '' : 's'} now
            </button>
          )}
        </section>

        <section>
          <label>Storage</label>
          <p>
            {usage ? `${megabytes(usage.used)} used` : 'Calculating…'} · {itemCount} item{itemCount === 1 ? '' : 's'}
          </p>
          {usage && !usage.persisted && (
            <p className="small muted">
              iOS may clear this storage if space runs low. Adding Talk to Me to your Home Screen makes that much less likely.
            </p>
          )}
        </section>

        <section>
          <label>Server</label>
          <button
            className="secondary wide"
            onClick={() => {
              if (window.confirm('Sign out? Your queue stays on this phone.')) {
                player.stop();
                setPrefs({ passphrase: '' });
              }
            }}
          >
            Change passphrase
          </button>
          <p className="small muted">
            <a href="/spike/">iPhone playback test</a>
          </p>
        </section>
      </div>
    </Sheet>
  );
}
