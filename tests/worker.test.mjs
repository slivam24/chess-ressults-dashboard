import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import worker, { originAllowed } from '../cloudflare-worker.js';

const ENV = { ALLOWED_ORIGINS: 'https://slivam24.github.io, http://localhost:8080' };
const PAGE = 'https://chess-results.com/tnr1529674.aspx?lan=5&art=2';
const req = (origin, url = PAGE, method = 'GET') =>
  new Request(`https://chess-proxy.example.workers.dev/?url=${encodeURIComponent(url)}`, {
    method,
    headers: origin ? { Origin: origin } : {},
  });

const realFetch = globalThis.fetch;
let fetched = [];
globalThis.fetch = async (url) => {
  fetched.push(String(url));
  return new Response('<html>los</html>', { status: 200 });
};
afterEach(() => {
  fetched = [];
});
process.on('exit', () => {
  globalThis.fetch = realFetch;
});

test('povolené weby', () => {
  assert.equal(originAllowed('https://slivam24.github.io', ENV), true);
  assert.equal(originAllowed('http://localhost:8080', ENV), true);
  assert.equal(originAllowed('https://example.com', ENV), false);
  assert.equal(originAllowed('', ENV), false); // požadavek mimo prohlížeč
  assert.equal(originAllowed('https://example.com', {}), true); // bez proměnné odpovídá všem
  assert.equal(originAllowed('https://example.com', { ALLOWED_ORIGINS: '*' }), true);
});

test('dashboard ze slivam24.github.io dostane stránku s CORS hlavičkou', async () => {
  const res = await worker.fetch(req('https://slivam24.github.io'), ENV);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), 'https://slivam24.github.io');
  assert.equal(res.headers.get('Vary'), 'Origin');
  assert.equal(await res.text(), '<html>los</html>');
  assert.deepEqual(fetched, [PAGE]);
});

test('cizí web ani požadavek bez Origin nic nestáhnou', async () => {
  for (const origin of ['https://example.com', '']) {
    const res = await worker.fetch(req(origin), ENV);
    assert.equal(res.status, 403);
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), null);
  }
  assert.deepEqual(fetched, []); // limit Cloudflare se čerpá, ale chess-results nedostane nic
});

test('předletový dotaz (OPTIONS)', async () => {
  const ok = await worker.fetch(req('https://slivam24.github.io', PAGE, 'OPTIONS'), ENV);
  assert.equal(ok.status, 204);
  assert.equal(ok.headers.get('Access-Control-Allow-Origin'), 'https://slivam24.github.io');
  const bad = await worker.fetch(req('https://example.com', PAGE, 'OPTIONS'), ENV);
  assert.equal(bad.headers.get('Access-Control-Allow-Origin'), null);
});

test('jen stránky turnajů na chess-results', async () => {
  const res = await worker.fetch(req('https://slivam24.github.io', 'https://example.com/tnr1.aspx'), ENV);
  assert.equal(res.status, 403);
  assert.deepEqual(fetched, []);
});

test('bez proměnné ALLOWED_ORIGINS odpovídá všem (vlastní kopie vložená ručně)', async () => {
  const res = await worker.fetch(req('https://example.com'), {});
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), '*');
});
