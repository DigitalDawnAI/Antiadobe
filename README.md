# talk-to-me

A personal web app that reads text aloud for listening while driving. You paste text or upload `.txt`/`.docx` files, build a queue, and press **Play** or **Play All**. Speech comes from a self-hosted [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M) model, so there are no per-use fees. Audio is stored on the phone for offline playback and is controlled in the app or from the lock screen.

**Status:** v1 built (milestones M0–M4). See [docs/SPEC.md](docs/SPEC.md).

## Layout
- `src/`: the app, a Vite + React + TypeScript PWA. Items and audio live in IndexedDB (Dexie) on the phone.
  - `src/lib/`: text cleanup and chunking, `.docx` extraction (mammoth), the background audio generator, the player (one `<audio>` element plus Media Session), MP3 helpers.
  - `src/components/`: screens and sheets.
- `server/`: a small Node (Hono) web service. It serves the built app from `dist/` and forwards text to Kokoro behind a passphrase. It stores nothing and logs no text.
- `public/`: icons, plus `public/spike/`, the M0 iPhone playback test page.
- `test/`: server and MP3 unit tests (node:test). `src/**/*.test.ts`: app unit tests (vitest).
- `e2e/`: a Playwright run of the whole app against a mock Kokoro (needs ffmpeg).

## Run locally
```sh
npm install
docker run -p 8880:8880 ghcr.io/remsky/kokoro-fastapi-cpu:v0.10.0   # in another terminal
npm run build
APP_PASSPHRASE=choose-something npm start                        # http://localhost:3000
```
For UI work, run `APP_PASSPHRASE=… npm run dev:server` and `npm run dev` (Vite proxies `/api` to port 3000).

Checks: `npm test` (unit), `npm run typecheck`, `npm run build && npm run test:e2e` (end to end; uses the globally installed Playwright).

| Variable | Default | Purpose |
|---|---|---|
| `APP_PASSPHRASE` | none (all API calls are refused) | Shared secret the app sends as `Authorization: Bearer …` |
| `KOKORO_URL` | `http://localhost:8880` | Kokoro-FastAPI base URL. On Railway: `http://kokoro.railway.internal:8880` |
| `PORT` | `3000` | Listen port (Railway sets it) |
| `HOST` | `0.0.0.0` | Bind address |

## Deployment (Railway)
The Railway project `talk-to-me` is separate from every other project in the workspace.

| Service | Source | Settings |
|---|---|---|
| `kokoro` | image `ghcr.io/remsky/kokoro-fastapi-cpu:v0.10.0` (pinned; same build as `latest` on 2026-12-19) | Private only (no public domain). Sleeps when idle. `HOST=::`, `PORT=8880`, `OMP_NUM_THREADS=8`, `MKL_NUM_THREADS=8`, limits 8 vCPU / 4 GB |
| `web` | this repo, deploys on push | `APP_PASSPHRASE`, `KOKORO_URL=http://${{kokoro.RAILWAY_PRIVATE_DOMAIN}}:8880`, healthcheck `/api/health` |

The thread settings matter: without them Kokoro uses one core and generates audio slower than real time.
