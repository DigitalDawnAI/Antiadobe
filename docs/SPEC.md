# Talk to Me: v1 Spec

**Status:** v1 built (M0–M4); M0 passed on iPhone · **Owner:** single user · **Target device:** iPhone (Safari, installed to Home Screen)

## 1. Problem

I spend 3–5 hours a day driving. I listen to interviews and articles, but many good reads have no audio version, and some I can only read while logged in past a paywall. I want to turn any text I can already read into audio I can listen to hands-free in the truck.

## 2. Goal

A personal web app where I paste text or upload `.txt`/`.docx` files, build a queue, and press **Play** or **Play All** to have it read to me in a natural voice. It has to keep playing with the screen locked and work through cellular dead zones. All control happens on the phone.

### Principles
- **No third-party subscription.** Speech comes from [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M), an open-weight, Apache-2.0 model that I host myself. No per-character fees and no vendor paywall.
- **Prepare before driving, glance-free while driving.** All setup happens parked. While driving, the only interaction is play/pause/skip on the phone: in the app or on the lock screen.
- **The phone holds my library; the server only converts.** Text and audio live on the iPhone. The server turns text into audio and keeps nothing.

## 3. Scope

### In scope (v1)
- Add items by pasting or typing text
- Add items by uploading `.txt` and `.docx` files (multiple at once, from the iOS Files picker)
- A queue: reorder, rename, delete, mark played/unplayed
- Speech generation with Kokoro, cached on the device for offline playback
- **Play** (one item) and **Play All** (the queue in order)
- In-app and lock-screen controls (play/pause, skip back 15 s, skip forward 30 s)
- Resume where I left off in each item
- Playback speed control
- Voice choice (English Kokoro voices)
- A passphrase so only I can use the server
- Installable to the Home Screen (PWA)

### Out of scope (v1)
- Accounts, multiple users, syncing across devices
- Android and desktop-specific work (desktop browsers will likely work but aren't tested)
- Steering-wheel, CarPlay or Bluetooth button mapping. Car buttons may still do something by default, but nothing is designed or tested for them.
- `.doc`, PDF, EPUB, HTML, or importing from a URL
- Highlighting words as they're read
- Languages other than English
- A native App Store app

## 4. User stories and acceptance criteria

### 4.1 Add pasted text
*As a driver getting ready, I paste an article I copied in Safari so I can listen later.*
- An "Add text" screen has a large text box and an optional title field.
- If the title is blank, the first line is used (up to 80 characters).
- Saving adds the item to the end of the queue and starts generating audio automatically (§4.4). There is no separate "Prepare" step.
- Empty or whitespace-only text is rejected with a message.
- Text over **200,000 characters** (about 30k words, or 3+ hours of audio) is rejected with a message saying how to split it.

### 4.2 Upload files
*I upload one or more saved documents.*
- The file picker accepts `.txt` and `.docx`, multiple files at once.
- `.txt` is read as UTF-8, with a byte-order mark removed if present.
- `.docx` is converted to plain text in the browser with [mammoth.js](https://github.com/mwilliamson/mammoth.js) (`extractRawText`), keeping paragraph breaks.
- The title defaults to the file name without its extension.
- An unsupported, corrupt or empty file shows an error for that file only. The other files still import.
- Uploaded files never leave the phone. Only the extracted text is sent to the server, for conversion.

### 4.3 Clean up text before speaking
Applied automatically. The original text is kept so cleanup can be changed later.
- Collapse runs of spaces and blank lines.
- Remove bare URLs. Reading `https://...` aloud is painful.
- Remove footnote markers such as `[1]` and `¹`.
- Drop lines that are clearly page furniture: "Subscribe", "Share", "Read more", "Advertisement", and lines that are only symbols or numbers.
- A toggle per item, "Read text exactly as entered", turns cleanup off.

### 4.4 Generate audio
- Text is split into **chunks of about 1,500 characters at sentence boundaries**, never splitting mid-sentence. If a sentence is longer than 1,500 characters, it is split at commas, then at spaces.
- Chunks are sent to the server **one at a time, in queue order**. The item at the top of the queue is generated first.
- Each chunk comes back as **MP3 as Kokoro produces it (24 kHz, mono, 128 kbps)** and is stored in IndexedDB.
- Each queue row shows its status: `Waiting`, `Preparing 4/12`, `Ready ✓ (32 min)`, or `Error – tap to retry`.
- A failed chunk is retried 3 times with backoff, then the item is marked `Error`. Retrying resumes from the failed chunk.
- An item can start playing once its first chunk is ready. Downloading continues in the background while the app is open.
- A banner, **"Ready for offline: 4 of 5 items"**, tells me whether it's safe to leave Wi-Fi or signal.
- **iOS limitation:** generation only runs while the app is open in the foreground (§9).

### 4.5 Play and Play All
- **Play** on an item plays it from its saved position, then stops.
- **Play All** plays from the first unplayed item through the end of the queue, advancing automatically.
- When an item finishes, it is marked **Played** and its position resets. Played items move to a collapsed "Played" section.
- Tapping an item while something else is playing asks "Play now?" so a stray tap doesn't stop playback.

### 4.6 Controls (on the phone only)
- **In the app:** play/pause, back 15 s, forward 30 s, previous item, next item.
- **On the lock screen and in Control Center**, using the [Media Session API](https://developer.mozilla.org/en-US/docs/Web/API/Media_Session_API):
  - Metadata: title = item title, artist = "Talk to Me", album = "Queue (3 of 7)", artwork = app icon.
  - Buttons: play/pause, skip back 15 s, skip forward 30 s.
- Playback must continue with the screen locked, including the move from one chunk or item to the next (§9, risk R1).

### 4.7 Resume
- Playback position is saved every 5 seconds and on pause, per item, as chunk index plus offset.
- Reopening the app restores the queue, the last item and its position. Pressing Play continues from there.

### 4.8 Speed and voice
- Speed choices are 0.8×, 1.0×, 1.15×, 1.25×, 1.5×, 1.75× and 2.0×. Speed is changed at playback (`audio.playbackRate` with pitch preserved), so it changes immediately without regenerating audio.
- The default voice is `af_heart`, with a picker listing the server's English voices (`GET /v1/audio/voices`) and a 5-second sample of each.
- Changing the voice applies to items generated afterward. Each item has a "Regenerate with current voice" option.

### 4.9 Storage
- The app calls `navigator.storage.persist()` on first run so iOS doesn't evict the library.
- Settings show the storage used, for example "412 MB, 9 items".
- Auto-delete for played items, after 7 days by default, with a "Never" option.
- Audio is about **55 MB per hour** at 128 kbps, so a full day (5 h) is about 275 MB.

### 4.10 Access
- On first open the app asks for a passphrase, which it stores on the device. Every server request sends it as a bearer token.
- A wrong passphrase gets HTTP 401 and the passphrase screen again.

## 5. Architecture

```
┌──────────── iPhone (Home Screen PWA) ─────────────┐
│  UI (queue, add, player, settings)                 │
│  Text extraction: .txt reader, mammoth.js (.docx)  │
│  Cleanup + chunker                                 │
│  IndexedDB: items, chunks (MP3 blobs), positions   │
│  Player: <audio> + Media Session                   │
│  Service worker: offline app shell                 │
└───────────────┬────────────────────────────────────┘
                │ HTTPS  POST /api/tts  (Bearer passphrase)
┌───────────────▼────────────────────────────────────┐
│  web service (public)                              │
│  - serves the PWA static files                     │
│  - /api/tts: checks passphrase, rate-limits,       │
│    forwards to Kokoro, streams MP3 back            │
│  - /api/voices: forwards voice list                │
│  - keeps no text or audio; logs only sizes/timing  │
└───────────────┬────────────────────────────────────┘
                │ private network
┌───────────────▼────────────────────────────────────┐
│  kokoro service (private, never public)            │
│  ghcr.io/remsky/kokoro-fastapi-cpu                 │
│  POST /v1/audio/speech  {input, voice, mp3}        │
└────────────────────────────────────────────────────┘
```

### Stack
| Layer | Choice | Why |
|---|---|---|
| Frontend | Vite + React + TypeScript | Fast, small, simple to deploy as static files |
| PWA | `vite-plugin-pwa` | Manifest, service worker, offline shell |
| Local DB | IndexedDB via Dexie | Stores binary audio well; simple queries |
| `.docx` | mammoth.js | Mature; runs in the browser |
| Web service | Node + Hono (or Express) | A thin proxy with no state |
| TTS | [Kokoro-FastAPI](https://github.com/remsky/Kokoro-FastAPI), CPU image | OpenAI-style API; outputs MP3; maintained Docker images |
| Hosting | Railway: 2 services, Kokoro on a private network (decided) | Already have an account; private networking; can sleep when idle |

### API (web service)
| Method & path | Body | Returns |
|---|---|---|
| `POST /api/tts` | `{ text, voice }` with text ≤ 2,000 characters | `audio/mpeg` |
| `GET /api/voices` | — | `{ voices: string[] }` |
| `GET /api/health` | — (no passphrase) | `{ ok }`. Used by Railway's healthcheck; never wakes Kokoro |
| `GET /api/status` | — | `{ ok, kokoro: "up" \| "starting" \| "down" }`. Also wakes Kokoro |

Every route except `/api/health` needs the passphrase; without it the server returns 401. The rate limit is 60 TTS requests a minute. If Kokoro is starting from a cold start, the server returns 503 with `Retry-After`, and the client waits and retries.

### Data model (IndexedDB)
```ts
Item {
  id: string; title: string;
  source: "paste" | "txt" | "docx"; fileName?: string;
  rawText: string; cleanText: string; cleanupEnabled: boolean;
  voice: string; order: number; createdAt: number;
  status: "waiting" | "preparing" | "ready" | "error";
  chunkCount: number; chunksReady: number; durationSec?: number;
  position: { chunk: number; offsetSec: number };
  played: boolean; playedAt?: number;
}
Chunk { itemId: string; index: number; text: string; audio?: Blob; durationSec?: number; }
Settings { passphrase; voice; playbackRate; autoDeletePlayedDays: number | null; nextTrackAction: "item" | "rewind15"; }
```

## 6. Non-functional requirements
- **Privacy:** text goes only to my own server. The server never writes text or audio to disk or logs.
- **Offline:** with all items `Ready`, the app opens and plays everything in airplane mode.
- **Performance:** the first chunk of a new item is playable within about 10 s while Kokoro is running. Generation should run at least 3× faster than real time on the chosen host, for example 30 min of audio in 10 min or less (verified in M0).
- **Reliability:** no audible gap longer than 0.5 s between chunks; no stalls with the screen locked.
- **Accessibility:** controls are at least 44 pt, support Dynamic Type and work with VoiceOver.

## 7. Cost
- **Speech:** $0 per character, since Kokoro is open-weight and self-hosted.
- **Hosting (Railway):** the Hobby plan minimum (currently $5/month, which includes $5 of usage). Kokoro sleeps when idle, so usage should stay close to that. This is infrastructure I control, not a product subscription. **Verify in M0** by watching a week of real usage.
- **$0 alternative (not chosen):** run the Kokoro container on a home computer and reach it over Tailscale. This only works while that computer is on.

## 8. Milestones

| # | Milestone | Done when |
|---|---|---|
| **M0** | **iPhone feasibility test** (page at `/spike/`) | Kokoro is deployed. On my iPhone, 2 test items (5 clips) play **with the screen locked**, moving between clips and items automatically, in Safari and as a Home Screen app. Lock-screen play/pause/skip work. Generation speed and idle cost have been measured. **Go/no-go for the rest.** |
| M1 | Input and queue | Paste, `.txt`, `.docx`; cleanup; queue with reorder, rename and delete; saved in IndexedDB |
| M2 | Generation | Chunker, sequential generation, progress, retry, offline banner, persistent storage |
| M3 | Player | Play / Play All, resume, speed, Media Session controls, played section |
| M4 | PWA and polish | Passphrase, installable, offline shell, voice picker, storage and auto-delete settings |
| — | Use it for 2 weeks | Collect what annoys me and turn it into v2 |

## 9. Risks

| ID | Risk | Mitigation |
|---|---|---|
| **R1** | iOS may refuse to start the next audio file when the screen is locked, stopping auto-advance. | M0 tests this first, in three modes. **A (planned design):** one `<audio>` element whose `src` is swapped in the `ended` handler, one file per chunk. **B (fallback 1):** join each item's chunks into one MP3 (MP3 frames join cleanly), so files only switch between items. **C (fallback 2):** join the whole queue into one MP3 when I press Play All, so nothing switches. |
| R2 | iOS pauses JavaScript when the app is in the background, so generation stops if I switch apps. | Show it clearly ("Keep Talk to Me open until items are Ready"). v2: server-side jobs (§11). |
| R3 | iOS evicts stored audio. | `storage.persist()`. Home Screen web apps are exempt from Safari's 7-day storage limit. Show storage used. |
| R4 | Kokoro on a shared CPU is too slow. | **Measured on Railway (2026-12-17):** with default settings Kokoro used one core and ran at 0.86× real time, slower than playback. With `OMP_NUM_THREADS=8` / `MKL_NUM_THREADS=8` and an 8 vCPU limit it runs at **4.6–5.7× real time** (92 s of audio in about 16–20 s). Keep these settings. |
| R5 | Cold starts after Kokoro sleeps. | Measured: Kokoro takes about 20–50 s to start and sleeps after about 10 minutes idle (confirmed on Railway). The client retries on 503. Opening the app calls `/api/status` to wake Kokoro early. |
| R6 | Mispronounced names and abbreviations. | Accept for v1. v2: a personal pronunciation dictionary applied before sending text. |

## 10. Decisions
- **D1 – Kokoro host:** Railway.
- **D2 – Car controls:** none for now. Everything is controlled on the phone (§4.6).
- **D3 – Audio preparation:** automatic when an item is added.

## 11. v2 ideas (not committed)
- **iOS Share Sheet Shortcut:** "Send to Talk to Me" from Safari, using *Get Article using Safari Reader*. This would capture logged-in, paywalled pages without copy-paste and needs a small server inbox.
- Server-side generation jobs, so audio is ready even if the app was closed.
- PDF and EPUB import.
- A pronunciation dictionary.
- Highlighting words as they're read (Kokoro-FastAPI can return word timestamps).
- Sharing with others: accounts, per-user limits, cost controls.
