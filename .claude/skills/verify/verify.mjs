// End-to-end check of the working tree. Real production build + real Chrome; only the database is fake.
// Usage: node .claude/skills/verify/verify.mjs   (exit 0 = all PASS, screenshots in test-results/verify)
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer';
import { build, preview } from 'vite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const shots = path.join(root, 'test-results/verify');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'handover-verify-'));
const downloads = path.join(tmp, 'downloads');
fs.rmSync(shots, { recursive: true, force: true });
fs.mkdirSync(shots, { recursive: true });
fs.mkdirSync(downloads);

const port = await new Promise((resolve, reject) => {
  const s = net.createServer().once('error', reject).listen(0, '127.0.0.1', () => {
    const { port } = s.address();
    s.close(() => resolve(port));
  });
});
const BASE = `http://127.0.0.1:${port}`;
const VIDEO = `${BASE}/qa-sample.mp4`;

// --- Fake Supabase REST: only the queries the app uses. Anything else answers 501 and fails the run. ---
const db = { folders: [], projects: [], comments: [] };
const writes = [];
const unsupported = [];
let failNext = null; // e.g. 'POST comments'

const parseFilter = ([col, expr]) => {
  const [, op, value] = expr.match(/^(eq|in)\.(.*)$/s) ?? [];
  if (!op) throw new Error(`unsupported filter ${col}=${expr}`);
  const allowed = op === 'eq' ? [value] : value.slice(1, -1).split(',').map((v) => v.replace(/^"|"$/g, ''));
  return (row) => allowed.includes(String(row[col]));
};

async function fakeSupabase(req, res, next) {
  const url = new URL(req.url, BASE);
  if (!url.pathname.startsWith('/__sb/')) return next();
  if (url.pathname.startsWith('/__sb/realtime/')) return res.writeHead(404).end(); // presence is not covered
  const table = url.pathname.replace('/__sb/rest/v1/', '');
  const call = `${req.method} ${table}`;
  const send = (status, body) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(body === undefined ? undefined : JSON.stringify(body));
  };
  try {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    if (!db[table]) throw new Error(`unsupported path ${url.pathname}`);
    if (req.method !== 'GET') writes.push(call);
    if (failNext === call) {
      failNext = null;
      return send(500, { message: 'injected failure' });
    }
    const select = url.searchParams.get('select') ?? '*';
    if (select !== '*') throw new Error(`unsupported select ${select}`);
    if (/resolution=/.test(req.headers.prefer ?? '')) throw new Error('unsupported upsert');
    const filters = [...url.searchParams].filter(([k]) => !['select', 'order', 'columns'].includes(k)).map(parseFilter);
    let rows = db[table].filter((row) => filters.every((f) => f(row)));
    if (req.method === 'POST') {
      rows = [JSON.parse(raw)].flat().map((r) => ({ id: randomUUID(), created_at: new Date().toISOString(), sort_order: 0, ...r }));
      db[table].push(...rows);
    } else if (req.method === 'PATCH') {
      rows.forEach((row) => Object.assign(row, JSON.parse(raw)));
    } else if (req.method === 'DELETE') {
      assert.ok(filters.length, 'DELETE without a filter');
      db[table] = db[table].filter((row) => !rows.includes(row));
    } else if (req.method !== 'GET') {
      throw new Error(`unsupported method ${call}`);
    }
    if (url.searchParams.has('order')) {
      const keys = url.searchParams.get('order').split(',').map((k) => {
        const [col, direction] = k.split('.');
        if (direction !== 'asc') throw new Error(`unsupported order ${k}`);
        return col;
      });
      rows = [...rows].sort((a, b) => {
        const k = keys.find((key) => a[key] !== b[key]);
        return k ? (a[k] < b[k] ? -1 : 1) : 0;
      });
    }
    if (req.method !== 'GET' && !/return=representation/.test(req.headers.prefer ?? '')) return send(204);
    if (!/pgrst\.object/.test(req.headers.accept ?? '')) return send(200, rows);
    return rows.length === 1 ? send(200, rows[0]) : send(406, { message: `expected 1 row, got ${rows.length}` });
  } catch (e) {
    unsupported.push(`${call}: ${e.message}`);
    send(501, { message: e.message });
  }
}

// process.env wins over .env files in Vite, so a real Supabase URL can never reach this build.
process.env.VITE_SUPABASE_URL = `${BASE}/__sb`;
process.env.VITE_SUPABASE_ANON_KEY = 'verify-fake-key';

let browser;
let server;
let failed = 0;
const problems = [];

const until = async (what, fn, timeout = 8000) => {
  const end = Date.now() + timeout;
  for (;;) {
    const value = await Promise.resolve(fn()).catch((e) => {
      if (!/context was destroyed|detached/i.test(e.message)) throw e; // page is navigating: look again
    });
    if (value) return value;
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await new Promise((r) => setTimeout(r, 100));
  }
};

async function step(page, name, fn) {
  try {
    await fn();
    console.log(`PASS ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name}\n     ${e.message.split('\n').slice(0, 4).join('\n     ')}`);
  }
  await page.screenshot({ path: path.join(shots, `${name}.png`) });
}

async function openPage(viewport) {
  const page = await (await browser.createBrowserContext()).newPage();
  page.setDefaultTimeout(8000);
  await page.setViewport(viewport);
  page.on('dialog', (d) => d.accept());
  page.on('pageerror', (e) => problems.push(`uncaught: ${e.message}`));
  const client = await page.createCDPSession();
  await client.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads, browserContextId: page.browserContext().id });
  return page;
}

const text = (page) => page.evaluate(() => document.body.innerText);
const sees = (page, s) => until(`page shows "${s}"`, async () => (await text(page)).includes(s));
const click = (page, label) => page.locator(`::-p-aria(${label})`).click();
const videoReady = (page) => until('video can play', () => page.evaluate(() => {
  const v = document.querySelector('video');
  return v && !v.error && v.readyState >= 2 && v.duration > 0;
}));
const videoTime = (page) => page.evaluate(() => document.querySelector('video').currentTime);

async function comment(page, message, at) {
  await page.evaluate((t) => { const v = document.querySelector('video'); v.pause(); v.currentTime = t; }, at);
  await page.waitForSelector(`textarea[placeholder*="at 0:${String(at).padStart(2, '0')}"]`);
  await page.locator('textarea').fill(message);
  await page.locator('button[aria-label="Send comment"]').click();
}

async function download(page, open, item, filename) {
  const file = path.join(downloads, filename);
  fs.rmSync(file, { force: true });
  await page.locator(`button[aria-label="${open}"]`).click();
  await page.locator(`button ::-p-text(${item})`).click();
  await until(`download ${filename}`, () => fs.existsSync(file) && fs.statSync(file).size > 0);
  return fs.readFileSync(file, 'utf8');
}

try {
  await build({ root, logLevel: 'error', build: { outDir: path.join(tmp, 'dist'), emptyOutDir: true } });
  server = await preview({
    root,
    logLevel: 'error',
    build: { outDir: path.join(tmp, 'dist') },
    preview: { host: '127.0.0.1', port, strictPort: true, open: false },
    plugins: [{ name: 'fake-supabase', configurePreviewServer: (s) => { s.middlewares.use(fakeSupabase); } }],
  });
  browser = await puppeteer.launch({
    channel: 'chrome', // Chrome for Testing has no H.264
    // Nothing but this machine is reachable, including websockets.
    args: ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--autoplay-policy=no-user-gesture-required'],
  });

  const page = await openPage({ width: 1280, height: 800 });
  const NOTE = 'QA 色を"暖かく" & <明るく>';
  let reviewUrl;

  await step(page, '01-invalid-link-is-rejected', async () => {
    await page.goto(BASE);
    await page.locator('input[aria-label="Video link"]').fill('not a link');
    await click(page, 'Start review');
    await page.waitForSelector('[role=alert]');
    assert.deepEqual(writes, [], 'an invalid link must not be saved');
  });

  await step(page, '02-link-becomes-playable-review', async () => {
    await page.locator('input[aria-label="Video link"]').fill(VIDEO);
    await click(page, 'Start review');
    await until('?p= in the URL', () => new URL(page.url()).searchParams.get('p'));
    reviewUrl = page.url();
    await videoReady(page);
    assert.equal(db.projects.length, 1, 'exactly one project is created');
  });

  await step(page, '03-comment-is-saved-at-playhead', async () => {
    await comment(page, NOTE, 12);
    await until('comment saved', () => db.comments.length === 1);
    assert.ok(Math.abs(db.comments[0].ptime - 12) < 0.05, `ptime ${db.comments[0].ptime}, expected 12`);
    await page.reload();
    await sees(page, NOTE);
  });

  await step(page, '04-second-reviewer-sees-it-and-can-jump', async () => {
    const other = await openPage({ width: 1280, height: 800 });
    // Named, because two random anonymous names can be the same one.
    await other.evaluateOnNewDocument(() => localStorage.setItem('handover_username', 'QA Reviewer B'));
    await other.goto(reviewUrl);
    await videoReady(other);
    await sees(other, NOTE);
    assert.equal(await other.$('button[title="Delete"]'), null, 'cannot delete someone else\'s comment');
    await other.locator('button[title="Jump to this timecode"]').click();
    await until('playhead near 12s', async () => Math.abs((await videoTime(other)) - 12) < 1.5);
    await other.close();
  });

  await step(page, '05-nle-exports', async () => {
    const csv = await download(page, 'Export comments', 'DaVinci Resolve CSV', 'qa-sample.mp4_resolve.csv');
    const row = csv.split('\n')[1];
    assert.match(row, /^"00;00;12;00",/, '12s at the default 29.97 DF');
    assert.ok(row.includes('"QA 色を""暖かく"" & <明るく>"'), `quotes are escaped: ${row}`);
    const xml = await download(page, 'Export comments', 'Premiere Pro XML', 'qa-sample.mp4_premiere.xml');
    assert.ok(xml.includes('<in>00;00;12;00</in>'), 'XML timecode');
    assert.ok(xml.includes('&amp; &lt;明るく&gt;'), 'XML is escaped');

    // The sample is 20s long, so put a comment past a drop-frame minute straight into the fake database.
    const late = { ...db.comments[0], id: randomUUID(), text: 'QA late', ptime: 3598 / 29.97 };
    db.comments.push(late);
    await page.reload();
    await sees(page, 'QA late');
    const lateCsv = await download(page, 'Export comments', 'DaVinci Resolve CSV', 'qa-sample.mp4_resolve.csv');
    db.comments.splice(db.comments.indexOf(late), 1);
    await page.reload();
    await videoReady(page);
    assert.match(lateCsv.split('\n')[2], /^"00;02;00;02",/, 'label after the 2 minute drop');
  });

  await step(page, '06-failed-send-keeps-the-text', async () => {
    failNext = 'POST comments';
    await comment(page, 'QA not lost', 3);
    await sees(page, 'Failed to post');
    assert.equal(await page.$eval('textarea', (t) => t.value), 'QA not lost');
    assert.equal(db.comments.length, 1);
  });

  await step(page, '07-own-comment-can-be-deleted', async () => {
    await page.locator('button[title="Delete"]').click();
    await until('row deleted', () => db.comments.length === 0);
    await page.reload();
    await sees(page, 'No comments yet');
  });

  await step(page, '08-failed-create-can-be-retried', async () => {
    failNext = 'POST projects';
    await page.goto(`${BASE}/?url=${encodeURIComponent(VIDEO)}`);
    await sees(page, 'This review was not saved.');
    await page.locator('button ::-p-text(Try saving again)').click();
    await page.waitForSelector('textarea');
    assert.equal(db.projects.length, 2);
  });

  await step(page, '09-folder-episodes-and-bulk-export', async () => {
    await page.goto(BASE);
    await page.locator('form:not(:has([aria-label="Video link"])) input').fill('QA Folder');
    await page.keyboard.press('Enter');
    await sees(page, 'No episodes yet');
    const folderUrl = page.url();
    const gap = await page.evaluate(() => {
      const input = document.querySelector('input[placeholder^="Paste a Dropbox URL"]');
      const icon = input.closest('form').querySelector('svg').getBoundingClientRect();
      return input.getBoundingClientRect().left + parseFloat(getComputedStyle(input).paddingLeft) - icon.right;
    });
    assert.ok(gap >= 0, `icon overlaps the input text by ${-gap}px (Tailwind classes missing?)`);
    const addColor = await page.$eval('form button[type="submit"]', (b) => getComputedStyle(b).backgroundColor);
    assert.equal(addColor, 'rgb(99, 102, 241)', 'theme colors from tailwind.config.js are applied');
    for (const n of [1, 2]) {
      await page.locator('input[placeholder^="Paste a Dropbox URL"]').fill(`${VIDEO}?ep=${n}`);
      await page.keyboard.press('Enter');
      await sees(page, `#${n}`);
    }
    await page.locator('h3').click();
    await videoReady(page);
    await comment(page, 'QA in folder', 5);
    await sees(page, 'QA in folder');
    await page.goto(folderUrl);
    await sees(page, '(1)');
    const csv = await download(page, 'Export all comments', 'Summary CSV', 'QA Folder_comments.csv');
    assert.ok(csv.includes('QA in folder') && csv.includes('0:05'), csv);
  });

  const phone = await openPage({ width: 375, height: 667, isMobile: true, hasTouch: true });
  await step(phone, '10-phone-layout', async () => {
    await phone.goto(reviewUrl);
    await videoReady(phone);
    await comment(phone, 'QA from phone', 7);
    await sees(phone, 'QA from phone');
    const m = await phone.evaluate(() => {
      const r = document.querySelector('button[aria-label="Send comment"]').getBoundingClientRect();
      return { scroll: document.documentElement.scrollWidth, right: r.right, bottom: r.bottom };
    });
    assert.ok(m.scroll <= 375 && m.right <= 375 && m.bottom <= 667, `off screen: ${JSON.stringify(m)}`);
  });

  await step(phone, '11-phone-folder-title-fits', async () => {
    await phone.goto(`${BASE}/?f=${db.folders[0].id}`);
    await phone.waitForSelector('h1');
    const cut = await phone.$eval('h1', (h1) => {
      const range = document.createRange();
      range.selectNodeContents([...h1.childNodes].find((n) => n.textContent.includes('QA Folder')));
      return Math.ceil(range.getBoundingClientRect().right - h1.getBoundingClientRect().right);
    });
    assert.ok(cut <= 0, `"QA Folder" is cut by ${cut}px`);
  });

  const tablet = await openPage({ width: 820, height: 1180, isMobile: true, hasTouch: true });
  await step(tablet, '12-touch-can-see-delete-buttons', async () => {
    const isHidden = [];
    const check = async (p, url, label, selector) => {
      await p.goto(url);
      await p.waitForSelector(selector);
      const opacity = await p.$$eval(selector, (els) => els.map((el) => getComputedStyle(el).opacity));
      if (opacity.some((o) => o !== '1')) isHidden.push(label);
      await p.screenshot({ path: path.join(shots, `12-${label.replaceAll(' ', '-')}.png`) });
    };
    await check(phone, reviewUrl, 'phone comment', 'button[title="Delete"]');
    const size = await phone.$eval('button[title="Delete"]', (b) => b.getBoundingClientRect().height);
    assert.ok(size >= 44, `comment delete is only ${size}px tall`);
    await check(phone, BASE, 'phone history', 'button[title="Remove from history"]');
    await check(tablet, `${BASE}/?f=${db.folders[0].id}`, 'tablet episode', 'button[title="Delete"]');
    assert.deepEqual(isHidden, [], 'tappable but invisible');
    // With a mouse they still appear only on hover.
    await page.goto(BASE);
    const row = await page.waitForSelector('a.group');
    const opacity = () => row.$eval('button', (b) => getComputedStyle(b).opacity);
    await page.mouse.move(0, 0);
    await until('hidden without hover', async () => (await opacity()) === '0');
    await row.hover();
    await until('shown on hover', async () => (await opacity()) === '1');
  });

  await step(page, '13-broken-video-shows-readable-error', async () => {
    await page.goto(`${BASE}/?url=${encodeURIComponent(`${BASE}/missing.mp4`)}`);
    const overlay = await page.waitForSelector('.bg-black\\/60');
    assert.ok(await overlay.evaluate((el) => el.innerText.trim()), 'an error message is shown');
    assert.equal(await overlay.evaluate((el) => el.parentElement.querySelectorAll('svg.lucide-play').length), 0, 'play button covers the message');
  });

  await step(page, '14-no-hidden-errors', async () => {
    const all = [...problems, ...unsupported];
    assert.equal(all.length, 0, all.join('\n'));
  });
} finally {
  await browser?.close();
  await server?.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(`\n${failed ? `${failed} FAILED` : 'ALL PASS'} - screenshots: ${shots}`);
process.exit(failed ? 1 : 0);
