import { serve } from '@hono/node-server';
import { createApp } from './app.js';

const port = Number(process.env.PORT) || 3000;
const kokoroUrl = process.env.KOKORO_URL || 'http://localhost:8880';
const passphrase = process.env.APP_PASSPHRASE || '';

if (!passphrase) {
  console.warn('APP_PASSPHRASE is not set: every /api request except /api/health will be refused.');
}

const app = createApp({ passphrase, kokoroUrl });

serve({ fetch: app.fetch, port, hostname: process.env.HOST || '0.0.0.0' }, (info) => {
  console.log(`talk-to-me listening on port ${info.port}, Kokoro at ${kokoroUrl}`);
});
