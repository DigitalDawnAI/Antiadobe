# talk-to-me

A personal web app that reads text aloud for listening while driving. You paste text or upload `.txt`/`.docx` files, build a queue, and press **Play** or **Play All**. Speech comes from a self-hosted [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M) model, so there are no per-use fees. Audio is stored on the phone for offline playback and is controlled in the app or from the lock screen.

**Status:** milestone M0, the iPhone playback test at `/spike/`. See [docs/SPEC.md](docs/SPEC.md).

## Layout
- `server/`: a small Node (Hono) web service. It serves `public/` and forwards text to Kokoro behind a passphrase. It stores nothing.
- `public/spike/`: the M0 iPhone playback test page.
- `public/lib/mp3.js`: MP3 duration and joining helpers, used in the browser.
- `test/`: unit tests (`npm test`).

## Run locally
```sh
npm install
docker run -p 8880:8880 ghcr.io/remsky/kokoro-fastapi-cpu:latest   # in another terminal
APP_PASSPHRASE=choose-something npm start                        # http://localhost:3000/spike/
```

| Variable | Default | Purpose |
|---|---|---|
| `APP_PASSPHRASE` | none (all API calls are refused) | Shared secret the app sends as `Authorization: Bearer …` |
| `KOKORO_URL` | `http://localhost:8880` | Kokoro-FastAPI base URL. On Railway: `http://kokoro.railway.internal:8880` |
| `PORT` | `3000` | Listen port (Railway sets it) |
| `HOST` | `0.0.0.0` | Bind address |
