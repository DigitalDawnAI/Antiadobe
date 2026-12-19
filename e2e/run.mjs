// End-to-end test of the built app in an emulated iPhone (Chromium), against a mock Kokoro.
// Needs: `npm run build`, ffmpeg, and Playwright with a browser installed.
// Run: node e2e/run.mjs
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');

const MOCK_PORT = 8899;
const APP_PORT = 3100;
const BASE = `http://localhost:${APP_PORT}`;
const PASS = 'e2e-pass';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

const procs = [];
function start(cmd, args, env) {
  const p = spawn(cmd, args, { cwd: root, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  p.stderr.on('data', (d) => process.stderr.write(`[${path.basename(args[0])}] ${d}`));
  procs.push(p);
  return new Promise((resolve) => p.stdout.on('data', (d) => /listening|mock kokoro/.test(String(d)) && resolve()));
}
const cleanup = () => procs.forEach((p) => p.kill());
process.on('exit', cleanup);

let failures = 0;
function check(cond, msg) {
  console.log(`${cond ? '  ok ' : 'FAIL '} ${msg}`);
  if (!cond) failures++;
}

async function makeDocx(paragraphs) {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file('_rels/.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  const body = paragraphs.map((p) => `<w:p><w:r><w:t xml:space="preserve">${p}</w:t></w:r></w:p>`).join('');
  zip.file('word/document.xml', `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`);
  return zip.generateAsync({ type: 'nodebuffer' });
}

const sentence = (n) => `This is sentence ${n} of the long read, written to fill a few chunks. `;
const LONG = 'Long read heading\n\n' + Array.from({ length: 45 }, (_, i) => sentence(i)).join('');

await start('node', ['e2e/mock-kokoro.mjs'], { MOCK_PORT: String(MOCK_PORT) });
await start('node', ['server/index.js'], { PORT: String(APP_PORT), APP_PASSPHRASE: PASS, KOKORO_URL: `http://localhost:${MOCK_PORT}` });

const dir = mkdtempSync(path.join(tmpdir(), 'ttm-e2e-'));
const txtPath = path.join(dir, 'Field notes.txt');
writeFileSync(txtPath, '\uFEFFField notes\r\nA short text file. It has two sentences.');
const docxPath = path.join(dir, 'Word essay.docx');
writeFileSync(docxPath, await makeDocx(['A Word essay.', 'It has a second paragraph.']));
const docPath = path.join(dir, 'Old format.doc');
writeFileSync(docPath, 'binary');

const browser = await chromium.launch();
const context = await browser.newContext({ ...devices['iPhone 13'], serviceWorkers: 'allow' });
const page = await context.newPage();
const consoleErrors = [];
page.on('console', (m) => m.type() === 'error' && !/status of 400|Failed to load resource/.test(m.text()) && consoleErrors.push(m.text()));
page.on('pageerror', (e) => consoleErrors.push(e.message));
page.on('dialog', (d) => (d.type() === 'prompt' ? d.accept('Renamed essay') : d.accept()));

const row = (title) => page.locator('.queue .row', { hasText: title }).first();
const meta = (title) => row(title).locator('.row-meta');
const waitMeta = (title, re, timeout = 30000) =>
  page.waitForFunction(
    ([t, src]) => [...document.querySelectorAll('.row')].some((r) => r.textContent.includes(t) && new RegExp(src).test(r.querySelector('.row-meta')?.textContent || '')),
    [title, re.source],
    { timeout },
  );

try {
  console.log('Passphrase');
  await page.goto(BASE);
  await page.fill('#pass', 'nope');
  await page.click('button.primary');
  await page.waitForSelector('.gate .error');
  check((await page.textContent('.gate .error')).includes('Wrong passphrase'), 'wrong passphrase is rejected');
  await page.fill('#pass', PASS);
  await page.click('button.primary');
  await page.waitForSelector('.top h1');
  check(await page.isVisible('.empty'), 'empty queue message shows');

  console.log('Paste');
  await page.click('.fab');
  await page.fill('#add-title', 'Long read');
  await page.fill('#add-text', LONG);
  await page.click('.add .primary');
  await page.waitForSelector('.queue .row');
  await waitMeta('Long read', /Ready/);
  check(true, 'pasted item is prepared (3 chunks)');

  console.log('Upload');
  await page.click('.fab');
  await page.setInputFiles('.add input[type=file]', [txtPath, docxPath, docPath]);
  await page.waitForSelector('.add .error');
  check((await page.textContent('.add')).includes('Save it as .docx'), '.doc is refused with a clear message');
  check((await page.textContent('.add')).includes('Added 2 files'), '.txt and .docx are added');
  await page.click('.sheet-head .link-btn');
  await waitMeta('Field notes', /Ready/);
  await waitMeta('Word essay', /Ready/);
  check(true, 'uploaded items are prepared');

  console.log('Errors');
  await page.click('.fab');
  await page.fill('#add-text', 'This one will FAILME on the server.');
  await page.click('.add .primary');
  await waitMeta('FAILME', /Couldn't prepare/);
  check(true, 'a rejected item shows an error');
  await row('FAILME').locator('.row-more').click();
  await page.click('.menu .danger');
  await page.waitForFunction(() => !document.body.textContent.includes('FAILME'));
  check(true, 'item deleted from its menu');

  console.log('Status line');
  check((await page.textContent('.status')).includes('All ready for offline'), 'offline banner shows all ready');

  console.log('Play All');
  await page.click('.top .icon-btn'); // settings
  await page.selectOption('#rate', '2');
  await page.click('.sheet-head .link-btn');
  await page.click('.play-all');
  await page.waitForSelector('.player .player-title');
  check((await page.textContent('.player-title')).includes('Long read'), 'Play All starts with the first item');
  // The long read has 3 chunks; finishing it proves chunk switches work.
  await page.waitForSelector('details.played summary', { timeout: 40000 });
  check((await page.textContent('details.played summary')).includes('Played (1)'), 'first item finished and moved to Played');
  await page.waitForFunction(() => document.querySelector('.player-title')?.textContent.includes('Field notes'), null, { timeout: 15000 });
  check(true, 'Play All moved on to the next item');

  console.log('Resume after reload');
  await page.waitForFunction(() => document.body.textContent.includes('You reached the end of your queue'), null, { timeout: 20000 });
  check((await page.textContent('details.played summary')).includes('Played (3)'), 'Play All played the whole queue and stopped');
  await page.click('.fab');
  await page.fill('#add-title', 'Resume test');
  await page.fill('#add-text', LONG);
  await page.click('.add .primary');
  await waitMeta('Resume test', /Ready/);
  await row('Resume test').locator('.row-main').click();
  await page.waitForFunction(() => document.querySelector('.play-btn')?.getAttribute('aria-label') === 'Pause', null, { timeout: 5000 });
  await page.waitForTimeout(2500);
  await page.click('.play-btn'); // pause
  await page.waitForTimeout(300);
  const before = await page.evaluate(() => document.querySelector('.times span')?.textContent);
  await page.reload();
  await page.waitForSelector('.player .player-title');
  check((await page.textContent('.player-title')).includes('Resume test'), 'player bar restores the last item after reload');
  const after = await page.evaluate(() => document.querySelector('.times span')?.textContent);
  check(after === before && after !== '0:00', `position restored (${before} → ${after})`);
  await page.click('.play-btn');
  await page.waitForFunction(() => document.querySelector('.play-btn')?.getAttribute('aria-label') === 'Pause', null, { timeout: 5000 });
  check(true, 'resumes playing after reload');
  await page.click('.play-btn');

  console.log('Menu');
  await page.click('.fab');
  await page.fill('#add-text', 'Second paste\n\nAnother short piece of text.');
  await page.click('.add .primary');
  await waitMeta('Second paste', /Ready/);
  await row('Second paste').locator('.row-more').click();
  await page.click('text=Move to top');
  await page.waitForTimeout(300);
  const firstTitle = await page.locator('.queue .row .row-title').first().textContent();
  check(firstTitle.includes('Second paste'), 'Move to top reorders the queue');
  await row('Resume test').locator('.row-more').click();
  await page.click('text=Rename');
  await page.waitForSelector('text=Renamed essay');
  check(true, 'rename works');

  console.log('Offline');
  await page.reload(); // make sure the service worker controls the page
  await page.waitForFunction(() => navigator.serviceWorker?.controller != null, null, { timeout: 10000 }).catch(() => {});
  await context.setOffline(true);
  await page.reload();
  await page.waitForSelector('.top h1', { timeout: 10000 });
  check(true, 'app opens offline (service worker)');
  await row('Second paste').locator('.row-main').click();
  await page.waitForFunction(() => document.querySelector('.play-btn')?.getAttribute('aria-label') === 'Pause', null, { timeout: 5000 });
  check(true, 'a ready item plays offline');
  await context.setOffline(false);

  await page.screenshot({ path: path.join(dir, 'app.png') });
  console.log(`Screenshot: ${path.join(dir, 'app.png')}`);
  check(consoleErrors.length === 0, `no console errors${consoleErrors.length ? `: ${consoleErrors.join(' | ')}` : ''}`);
} catch (err) {
  failures++;
  console.log(`FAIL  ${err.message}`);
  await page.screenshot({ path: path.join(dir, 'failure.png') }).catch(() => {});
  console.log(`Failure screenshot: ${path.join(dir, 'failure.png')}`);
} finally {
  await browser.close();
  cleanup();
}
console.log(failures ? `\n${failures} failure(s)` : '\nAll e2e checks passed');
process.exit(failures ? 1 : 0);
