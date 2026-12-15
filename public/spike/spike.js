// M0 iPhone playback test. See docs/SPEC.md §8 and risk R1.
import { mp3Info, joinMp3 } from '../lib/mp3.js';

const ITEMS = [
  {
    title: 'Test item one',
    parts: [
      'Item one, part one. This is the Talk to Me playback test. Your phone should be locked by now, and this voice should keep going without you touching anything. Over the next few minutes you will hear five short clips, split across two test items. Each clip starts by saying its item and part number, so you can tell when one clip ends and the next begins. The goal is simple: every part should play in order, with only a short pause between them, while the screen stays dark. If the audio stops partway through, remember the last part you heard. That tells us exactly where the phone stopped cooperating.',
      'Item one, part two. If you are hearing this, the phone has moved from the first clip to the second on its own. That is the step most likely to fail, so this is a good sign. While we wait for the next switch, here is a little background. The voice you are hearing is Kokoro, a small open speech model running on a server that you control. It turns text into audio faster than it takes to listen to it. The app will prepare everything ahead of time and keep the audio on your phone, so a weak signal on the road will not interrupt playback.',
      'Item one, part three. This is the last clip of the first item. When it finishes, the app should go straight into the second item. In the real app, that is what Play All will do: work down your queue, one article after another, until you run out of reading or pause it yourself. If you try the lock screen controls during this clip, the skip back button should jump fifteen seconds, and the skip forward button should jump thirty. Pause and play should work from the lock screen too.',
    ],
  },
  {
    title: 'Test item two',
    parts: [
      'Item two, part one. You have now crossed from one item to another, which is exactly what will happen between two articles in your queue. The lock screen should show the title, Test item two. This clip and the next are here to give the phone one more switch to get through. Long articles will be split into many short clips like these, so an hour of listening may involve thirty or forty switches. A test with only four is small, but if any of them fail with the screen locked, we will know before building anything else.',
      'Item two, part two. This is the end of the test. If you heard every part, from item one, part one, through to this one, the phone passed in this mode. You can unlock your phone now, look at the results section on the test page, and tap Copy results. Then try the other modes, and try once more after adding the page to your home screen.',
    ],
  },
];

const $ = (id) => document.getElementById(id);
const audio = $('player');
const PASS_KEY = 'ttm-spike-pass';
const LOG_KEY = 'ttm-spike-log';
const RUN_KEY = 'ttm-spike-run';
const GEN_KEY = 'ttm-spike-gen';

const state = {
  clips: [], // { itemIdx, partIdx, title, label, bytes, durationSec, genMs, roundTripMs, chars }
  tracks: [], // { url, title, segments: [{ offset, title, label, clipIdx }] }
  current: -1,
  segment: -1,
  run: JSON.parse(localStorage.getItem(RUN_KEY) || 'null'),
  gen: JSON.parse(localStorage.getItem(GEN_KEY) || 'null'),
  userPaused: false,
};

// ---------- logging ----------
let logLines = JSON.parse(localStorage.getItem(LOG_KEY) || '[]');
function screenState() {
  return document.visibilityState === 'hidden' ? 'LOCKED/BG' : 'visible';
}
function log(msg) {
  const t = new Date().toLocaleTimeString([], { hour12: false });
  logLines.push(`${t} [${screenState()}] ${msg}`);
  if (logLines.length > 600) logLines = logLines.slice(-600);
  localStorage.setItem(LOG_KEY, JSON.stringify(logLines));
  renderLog();
}
function renderLog() {
  const el = $('log');
  el.textContent = logLines.join('\n') || 'Log is empty.';
  el.scrollTop = el.scrollHeight;
}
function saveRun() {
  localStorage.setItem(RUN_KEY, JSON.stringify(state.run));
  renderSummary();
}

// ---------- server ----------
const pass = () => localStorage.getItem(PASS_KEY) || '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(path, init = {}) {
  const headers = { ...(init.headers || {}), authorization: `Bearer ${pass()}` };
  return fetch(path, { ...init, headers });
}

async function checkServer() {
  const status = $('status');
  status.textContent = 'Checking server… (the voice server may take up to a minute to wake)';
  try {
    const res = await api('/api/status');
    if (res.status === 401) {
      status.innerHTML = '<span class="bad">Wrong passphrase.</span>';
      return;
    }
    const data = await res.json();
    status.innerHTML = data.kokoro === 'up'
      ? '<span class="ok">Server OK. Voice server is up.</span>'
      : `Server OK. Voice server is ${data.kokoro}; it should be ready shortly.`;
    log(`status: kokoro=${data.kokoro}`);
    loadVoices();
  } catch (err) {
    status.innerHTML = `<span class="bad">Could not reach the server: ${err.message}</span>`;
  }
}

async function loadVoices() {
  try {
    const res = await api('/api/voices');
    if (!res.ok) return;
    const { voices, default: def } = await res.json();
    if (!voices?.length) return;
    const sel = $('voice');
    const current = sel.value || def;
    sel.innerHTML = voices.map((v) => `<option value="${v}">${v}</option>`).join('');
    sel.value = voices.includes(current) ? current : def;
  } catch {
    /* keep default */
  }
}

/** POST /api/tts, waiting out a sleeping voice server (503) for up to ~3 minutes. */
async function tts(text, voice, onWait) {
  for (let attempt = 1; attempt <= 18; attempt++) {
    let res;
    const t0 = performance.now();
    try {
      res = await api('/api/tts', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text, voice }),
      });
    } catch {
      res = null;
    }
    if (res && res.ok) {
      const bytes = new Uint8Array(await res.arrayBuffer());
      return {
        bytes,
        genMs: Number(res.headers.get('x-generation-ms')) || 0,
        roundTripMs: Math.round(performance.now() - t0),
      };
    }
    if (res && res.status === 401) throw new Error('Wrong passphrase.');
    if (res && ![429, 502, 503, 504].includes(res.status)) {
      let msg = `HTTP ${res.status}`;
      try { msg = (await res.json()).error || msg; } catch { /* ignore */ }
      throw new Error(msg);
    }
    const wait = Number(res?.headers.get('retry-after')) || 10;
    onWait?.(attempt, wait);
    await sleep(wait * 1000);
  }
  throw new Error('Voice server did not wake up in time.');
}

// ---------- generation ----------
async function generate() {
  const btn = $('genBtn');
  const out = $('genStatus');
  btn.disabled = true;
  setPlayerEnabled(false);
  stopPlayback();
  state.clips = [];
  const voice = $('voice').value;
  const total = ITEMS.reduce((n, it) => n + it.parts.length, 0);
  log(`generate: start voice=${voice}`);
  const t0 = performance.now();
  try {
    for (const [itemIdx, item] of ITEMS.entries()) {
      for (const [partIdx, text] of item.parts.entries()) {
        const label = `Item ${itemIdx + 1}, part ${partIdx + 1}`;
        out.textContent = `Preparing ${state.clips.length + 1} of ${total}: ${label}…`;
        const r = await tts(text, voice, (attempt, wait) => {
          out.textContent = `Voice server is waking up… retrying in ${wait}s (attempt ${attempt})`;
        });
        const info = mp3Info(r.bytes);
        const durationSec = info.durationSec || (r.bytes.length * 8) / 128000;
        state.clips.push({ itemIdx, partIdx, title: item.title, label, bytes: r.bytes, durationSec, genMs: r.genMs, roundTripMs: r.roundTripMs, chars: text.length });
        log(`generate: ${label} ok ${(r.bytes.length / 1024).toFixed(0)} KB, ${durationSec.toFixed(1)}s audio, server ${r.genMs} ms, round trip ${r.roundTripMs} ms, ${info.bitrate / 1000} kbps ${info.sampleRate} Hz`);
      }
    }
    const wallSec = (performance.now() - t0) / 1000;
    const audioSec = state.clips.reduce((n, c) => n + c.durationSec, 0);
    const serverSec = state.clips.reduce((n, c) => n + c.genMs, 0) / 1000;
    const bytes = state.clips.reduce((n, c) => n + c.bytes.length, 0);
    state.gen = {
      voice,
      clips: state.clips.length,
      chars: state.clips.reduce((n, c) => n + c.chars, 0),
      audioSec: +audioSec.toFixed(1),
      serverSec: +serverSec.toFixed(1),
      wallSec: +wallSec.toFixed(1),
      speedVsRealtime: serverSec ? +(audioSec / serverSec).toFixed(1) : null,
      mbPerHour: audioSec ? +((bytes / 1048576) * (3600 / audioSec)).toFixed(1) : null,
    };
    localStorage.setItem(GEN_KEY, JSON.stringify(state.gen));
    out.innerHTML = `<span class="ok">All ${total} clips ready.</span> ${state.gen.audioSec}s of audio generated in ${state.gen.serverSec}s on the server (${state.gen.speedVsRealtime}× faster than real time).`;
    log(`generate: done ${JSON.stringify(state.gen)}`);
    buildTracks();
    setPlayerEnabled(true);
    renderSummary();
  } catch (err) {
    out.innerHTML = `<span class="bad">Failed: ${err.message}</span>`;
    log(`generate: FAILED ${err.message}`);
  } finally {
    btn.disabled = false;
  }
}

// ---------- tracks per mode ----------
const mode = () => document.querySelector('input[name="mode"]:checked').value;

function blobUrl(bytes) {
  return URL.createObjectURL(new Blob([bytes], { type: 'audio/mpeg' }));
}

function buildTracks() {
  for (const t of state.tracks) URL.revokeObjectURL(t.url);
  const clips = state.clips;
  const seg = (list) => {
    let offset = 0;
    return list.map((c) => {
      const s = { offset, title: c.title, label: c.label, clipIdx: clips.indexOf(c) };
      offset += c.durationSec;
      return s;
    });
  };
  const m = mode();
  if (m === 'A') {
    state.tracks = clips.map((c) => ({ url: blobUrl(c.bytes), title: c.title, segments: seg([c]) }));
  } else if (m === 'B') {
    state.tracks = ITEMS.map((item, i) => {
      const own = clips.filter((c) => c.itemIdx === i);
      return { url: blobUrl(joinMp3(own.map((c) => c.bytes))), title: item.title, segments: seg(own) };
    });
  } else {
    state.tracks = [{ url: blobUrl(joinMp3(clips.map((c) => c.bytes))), title: 'Test queue', segments: seg(clips) }];
  }
}

// ---------- playback ----------
const rate = () => Number($('rate').value) || 1;

function applyRate() {
  audio.defaultPlaybackRate = rate();
  audio.playbackRate = rate();
  audio.preservesPitch = true;
  audio.webkitPreservesPitch = true;
}

function setMeta(title, label) {
  if (!('mediaSession' in navigator)) return;
  navigator.mediaSession.metadata = new MediaMetadata({
    title,
    artist: 'Talk to Me (test)',
    album: label,
    artwork: [
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icon-180.png', sizes: '180x180', type: 'image/png' },
    ],
  });
}

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, rej) => setTimeout(() => rej(new Error(`no response after ${ms / 1000}s`)), ms)),
  ]);
}

async function playTrack(i, isSwitch) {
  state.current = i;
  state.segment = -1;
  const tr = state.tracks[i];
  audio.src = tr.url;
  applyRate();
  setMeta(tr.segments[0].title, tr.segments[0].label);
  const locked = document.visibilityState === 'hidden';
  try {
    // play() is called synchronously here, so the Play All tap still counts as the user gesture.
    await withTimeout(audio.play(), 8000);
    applyRate();
    log(`play ok: file ${i + 1}/${state.tracks.length} (${tr.segments[0].label})`);
    if (isSwitch) recordSwitch(locked, true);
  } catch (err) {
    log(`play FAILED: file ${i + 1}/${state.tracks.length}: ${err.name}: ${err.message}`);
    if (isSwitch) recordSwitch(locked, false, `${err.name}: ${err.message}`);
  }
}

function recordSwitch(locked, ok, error) {
  if (!state.run) return;
  const key = locked ? 'locked' : 'unlocked';
  state.run.switches[key][ok ? 'ok' : 'failed'] += 1;
  if (error) state.run.errors.push(error);
  saveRun();
}

function playAll() {
  if (!state.tracks.length) return;
  buildTracks();
  state.userPaused = false;
  state.run = {
    mode: mode(),
    startedAt: new Date().toISOString(),
    files: state.tracks.length,
    clipsTotal: state.clips.length,
    clipsReached: [],
    switches: { locked: { ok: 0, failed: 0 }, unlocked: { ok: 0, failed: 0 } },
    lockedSeconds: 0,
    interruptions: 0,
    finished: false,
    errors: [],
    standalone: isStandalone(),
  };
  saveRun();
  log(`run: start mode ${state.run.mode}, ${state.tracks.length} file(s), ${rate()}×, ${state.run.standalone ? 'Home Screen app' : 'Safari tab'}`);
  playTrack(0, false);
}

function stopPlayback() {
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
  state.current = -1;
}

function togglePause() {
  if (audio.paused) {
    state.userPaused = false;
    audio.play().catch((e) => log(`resume FAILED: ${e.name}`));
  } else {
    state.userPaused = true;
    audio.pause();
  }
}

function seekBy(sec) {
  if (!Number.isFinite(audio.duration)) return;
  audio.currentTime = Math.max(0, Math.min(audio.duration - 0.25, audio.currentTime + sec));
  log(`seek ${sec > 0 ? '+' : ''}${sec}s → ${audio.currentTime.toFixed(1)}s`);
}

function setPlayerEnabled(on) {
  for (const id of ['playAllBtn', 'pauseBtn', 'backBtn', 'fwdBtn']) $(id).disabled = !on;
}

function isStandalone() {
  return navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
}

// Track which clip is audible (modes B and C hold several clips per file).
let lastTick = 0;
let lastPositionUpdate = 0;
audio.addEventListener('timeupdate', () => {
  const tr = state.tracks[state.current];
  if (!tr) return;
  const t = audio.currentTime;
  let idx = 0;
  tr.segments.forEach((s, k) => { if (t >= s.offset) idx = k; });
  if (idx !== state.segment) {
    state.segment = idx;
    const s = tr.segments[idx];
    $('now').textContent = `Now playing: ${s.title} — ${s.label}`;
    setMeta(s.title, s.label);
    if (state.run && !state.run.clipsReached.includes(s.label)) {
      state.run.clipsReached.push(s.label);
      saveRun();
    }
    if (idx > 0) log(`now in ${s.label} (inside joined file)`);
  }
  // Count seconds played while locked.
  const now = performance.now();
  if (state.run && document.visibilityState === 'hidden' && !audio.paused && lastTick) {
    const dt = (now - lastTick) / 1000;
    if (dt < 5) state.run.lockedSeconds += dt;
  }
  lastTick = now;
  if ('mediaSession' in navigator && now - lastPositionUpdate > 1000 && Number.isFinite(audio.duration)) {
    lastPositionUpdate = now;
    try {
      navigator.mediaSession.setPositionState({ duration: audio.duration, position: Math.min(t, audio.duration), playbackRate: audio.playbackRate });
    } catch { /* not supported */ }
  }
});

audio.addEventListener('ended', () => {
  log(`ended: file ${state.current + 1}/${state.tracks.length}`);
  if (state.current + 1 < state.tracks.length) {
    playTrack(state.current + 1, true);
  } else {
    if (state.run) {
      state.run.finished = true;
      state.run.lockedSeconds = Math.round(state.run.lockedSeconds);
      saveRun();
    }
    log('run: queue finished');
    $('now').textContent = 'Finished.';
  }
});
audio.addEventListener('pause', () => {
  if (audio.ended || !audio.src) return;
  if (!state.userPaused && state.run && !state.run.finished) {
    state.run.interruptions += 1;
    saveRun();
  }
  log(`pause (${state.userPaused ? 'by you in the app' : 'by system or lock screen'}) at ${audio.currentTime.toFixed(1)}s`);
});
audio.addEventListener('play', () => log(`play event at ${audio.currentTime.toFixed(1)}s`));
audio.addEventListener('stalled', () => log('stalled'));
audio.addEventListener('waiting', () => log('waiting for data'));
audio.addEventListener('error', () => log(`audio error code ${audio.error?.code}: ${audio.error?.message || ''}`));
document.addEventListener('visibilitychange', () => log(`screen → ${document.visibilityState === 'hidden' ? 'locked or app in background' : 'visible'}`));
window.addEventListener('pagehide', () => log('pagehide'));

if ('mediaSession' in navigator) {
  const ms = navigator.mediaSession;
  const handlers = {
    play: () => { state.userPaused = false; log('lock screen: play'); audio.play(); },
    pause: () => { state.userPaused = true; log('lock screen: pause'); audio.pause(); },
    seekbackward: () => { log('lock screen: skip back'); seekBy(-15); },
    seekforward: () => { log('lock screen: skip forward'); seekBy(30); },
    seekto: (d) => { if (Number.isFinite(d.seekTime)) audio.currentTime = d.seekTime; },
  };
  for (const [action, fn] of Object.entries(handlers)) {
    try { ms.setActionHandler(action, fn); } catch { /* unsupported action */ }
  }
}

// ---------- results ----------
function summaryText() {
  const r = state.run;
  const g = state.gen;
  const lines = [];
  if (g) {
    lines.push(`Generation: ${g.clips} clips, ${g.audioSec}s audio in ${g.serverSec}s server time → ${g.speedVsRealtime}× real time; ~${g.mbPerHour} MB per hour of audio; voice ${g.voice}.`);
  }
  if (!r) {
    lines.push('No playback run yet.');
    return lines.join('\n');
  }
  const sw = r.switches;
  const lockedSwitches = sw.locked.ok + sw.locked.failed;
  let verdict;
  if (sw.locked.failed > 0) verdict = 'FAIL: a file switch failed with the screen locked.';
  else if (!r.finished) verdict = 'INCOMPLETE: the run did not reach the end.';
  else if (r.mode !== 'C' && lockedSwitches === 0) verdict = 'NOT TESTED: no file switch happened while locked. Lock the phone right after Play All.';
  else if (r.lockedSeconds < 30) verdict = 'NOT TESTED: the phone was barely locked during playback.';
  else verdict = 'PASS';
  lines.push(`Mode ${r.mode} (${r.files} file(s)) in ${r.standalone ? 'Home Screen app' : 'Safari'}: ${verdict}`);
  lines.push(`Clips heard: ${r.clipsReached.length}/${r.clipsTotal}. Switches while locked: ${sw.locked.ok} ok, ${sw.locked.failed} failed. While unlocked: ${sw.unlocked.ok} ok, ${sw.unlocked.failed} failed.`);
  lines.push(`Played ~${Math.round(r.lockedSeconds)}s while locked. Unexpected pauses: ${r.interruptions}.`);
  if (r.errors.length) lines.push(`Errors: ${r.errors.join('; ')}`);
  return lines.join('\n');
}

function renderSummary() {
  $('summary').textContent = summaryText();
}

async function copyResults() {
  const text = [
    'Talk to Me — M0 iPhone test results',
    summaryText(),
    `Device: ${navigator.userAgent}`,
    `Standalone: ${isStandalone()}`,
    '',
    'Log:',
    ...logLines,
  ].join('\n');
  try {
    await navigator.clipboard.writeText(text);
    log('results copied to clipboard');
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    log('results copied (fallback)');
  }
}

// ---------- wire up ----------
$('pass').value = pass();
$('saveBtn').addEventListener('click', () => {
  localStorage.setItem(PASS_KEY, $('pass').value.trim());
  checkServer();
});
$('genBtn').addEventListener('click', generate);
$('playAllBtn').addEventListener('click', playAll);
$('pauseBtn').addEventListener('click', togglePause);
$('backBtn').addEventListener('click', () => seekBy(-15));
$('fwdBtn').addEventListener('click', () => seekBy(30));
$('rate').addEventListener('change', () => { applyRate(); log(`speed ${rate()}×`); });
for (const r of document.querySelectorAll('input[name="mode"]')) {
  r.addEventListener('change', () => {
    if (state.clips.length) { stopPlayback(); buildTracks(); log(`mode → ${mode()}`); }
  });
}
$('copyBtn').addEventListener('click', copyResults);
$('clearBtn').addEventListener('click', () => {
  logLines = [];
  localStorage.removeItem(LOG_KEY);
  state.run = null;
  localStorage.removeItem(RUN_KEY);
  renderLog();
  renderSummary();
});

renderLog();
renderSummary();
if (pass()) checkServer();
