// Rozložení losu ve skutečném prohlížeči: jména se nesmí zkracovat. Potřebuje Chrome (jinde: proměnná CHROME).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

const chrome = [
  process.env.CHROME,
  '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].find((p) => p && fs.existsSync(p));

const NAMES = ['Šedivý, Jakub', 'Shcherbatykh, Aleksandra', 'Temuun, Od Ganchuluum', 'Havlíčková, Valentýna', 'Novák, Jan', 'Enkhbaatar, Enkh-Erdem', 'Obr, Adam'];
const PAIRINGS = `<h2>Test</h2><h3>4. Kolo</h3><table class="CRs1">
  <tr><th>Šach.</th><th></th><th>White</th><th>ELO</th><th>Body</th><th>Výsledek</th><th>Body</th><th></th><th>Black</th><th>ELO</th></tr>
  ${Array.from({ length: 100 }, (_, i) => `<tr><td>${i + 1}</td><td></td><td>${NAMES[i % 7]}</td><td>1500</td><td>2</td><td>1 - 0</td><td>2</td><td></td><td>${NAMES[(i * 3 + 1) % 7]}</td><td>1400</td></tr>`).join('')}
</table>`;

// běží v prohlížeči: počká, až se los rozmístí, a spočítá jména, která přečnívají svůj řádek, a tlačítka mimo lištu
async function measure() {
  const out = {};
  for (const f of document.querySelectorAll('iframe')) {
    const doc = f.contentDocument;
    while (!doc.querySelector('#panelL .scroller')?.style.fontSize) await new Promise((r) => setTimeout(r, 50));
    const lines = [...doc.querySelectorAll('#panelL .line')];
    const cut = lines.filter((l) => {
      const r = l.getBoundingClientRect();
      return [...l.querySelectorAll('.name, .piece')].some((k) => {
        const kr = k.getBoundingClientRect();
        return kr.right > r.right + 0.5 || kr.left < r.left - 0.5;
      });
    });
    const bar = doc.querySelector('#bar').getBoundingClientRect();
    const outside = [...doc.querySelectorAll('#bar button')].filter((b) => {
      const r = b.getBoundingClientRect();
      return r.top < bar.top || r.bottom > bar.bottom || r.left < bar.left || r.right > bar.right;
    });
    out[f.width] = { lines: lines.length, cut: cut.length, buttonsOutside: outside.length };
  }
  await fetch('/result', { method: 'POST', body: JSON.stringify(out) });
}
const HARNESS = `<!doctype html>${[375, 701, 901, 1024, 1366].map((w) => `<iframe width="${w}" height="768" src="/index.html?start=ne&vlevo=${1000 + w}"></iframe>`).join('')}
<script>onload = ${measure}</script>`;

test('dlouhý los nezkracuje jména a tlačítka se vejdou do lišty', { skip: !chrome && !process.env.CI && 'chybí Chrome', timeout: 60_000 }, async (t) => {
  assert.ok(chrome, 'chybí Chrome');
  const root = new URL('../', import.meta.url);
  const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
  const configFailed = new Set();
  let done;
  const result = new Promise((resolve) => (done = resolve));
  const server = http.createServer(async (req, res) => {
    const { pathname } = new URL(req.url, 'http://localhost');
    const send = (body, type = TYPES['.html']) => res.writeHead(200, { 'Content-Type': type }).end(body);
    if (pathname === '/') return send(HARNESS);
    if (pathname === '/proxy') return send(PAIRINGS);
    if (pathname === '/result') {
      let body = '';
      for await (const chunk of req) body += chunk;
      send('');
      return done(JSON.parse(body));
    }
    if (pathname === '/scripts/dashboard.json') {
      // první stažení nastavení každé stránce selže: dashboard ho musí zkusit znovu
      const page = req.headers.referer;
      if (!configFailed.has(page)) {
        configFailed.add(page);
        return res.writeHead(503).end();
      }
      return send('{"proxy":"/proxy"}', 'application/json');
    }
    const file = new URL(`.${pathname}`, root);
    if (!fs.existsSync(file)) return res.writeHead(404).end();
    send(fs.readFileSync(file), TYPES[path.extname(pathname)]);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dashboard-test-'));
  const browser = spawn(chrome, ['--headless=new', '--no-first-run', '--window-size=1600,1200', `--user-data-dir=${profile}`, `http://127.0.0.1:${server.address().port}/`], { stdio: 'ignore' });
  t.after(async () => {
    const exited = once(browser, 'exit');
    if (browser.kill()) await exited;
    server.closeAllConnections();
    server.close();
    try {
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      /* procesy Chromu ještě dobíhají a zapisují; zbytek dočasné složky smaže systém */
    }
  });
  const failed = once(browser, 'error').then(([e]) => Promise.reject(e));
  assert.deepEqual(await Promise.race([result, failed]), {
    375: { lines: 200, cut: 0, buttonsOutside: 0 },
    701: { lines: 200, cut: 0, buttonsOutside: 0 },
    901: { lines: 200, cut: 0, buttonsOutside: 0 },
    1024: { lines: 200, cut: 0, buttonsOutside: 0 },
    1366: { lines: 200, cut: 0, buttonsOutside: 0 },
  });
});
