// Stand-in for Kokoro-FastAPI for end-to-end tests: real MP3 (24 kHz mono 128 kbps),
// a 440 Hz tone whose length is proportional to the text. Text containing FAILME is rejected.
import http from 'node:http';
import { execFileSync } from 'node:child_process';

const port = Number(process.env.MOCK_PORT || 8880);
const secondsPerChar = Number(process.env.MOCK_SECONDS_PER_CHAR || 1 / 300);
let requests = 0;

http
  .createServer(async (req, res) => {
    if (req.url === '/health') return res.end(JSON.stringify({ status: 'healthy' }));
    if (req.url === '/stats') return res.end(JSON.stringify({ requests }));
    if (req.url === '/v1/audio/voices') {
      res.setHeader('content-type', 'application/json');
      return res.end(JSON.stringify({ voices: ['af_heart', 'af_bella', 'am_michael', 'bf_emma', 'bm_george', 'af_v0bella'] }));
    }
    if (req.url === '/v1/audio/speech' && req.method === 'POST') {
      let body = '';
      for await (const c of req) body += c;
      const { input } = JSON.parse(body);
      requests++;
      if (input.includes('FAILME')) {
        res.statusCode = 400;
        return res.end(JSON.stringify({ detail: 'rejected' }));
      }
      const secs = Math.max(1, input.length * secondsPerChar).toFixed(2);
      const mp3 = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `sine=frequency=440:duration=${secs}`, '-ar', '24000', '-ac', '1', '-b:a', '128k', '-write_xing', '0', '-f', 'mp3', '-']);
      await new Promise((r) => setTimeout(r, 150));
      res.setHeader('content-type', 'audio/mpeg');
      return res.end(mp3);
    }
    res.statusCode = 404;
    res.end();
  })
  .listen(port, () => console.log(`mock kokoro on ${port}`));
