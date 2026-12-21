// node --test tools/dev-seed/seed.test.mjs
import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';
import { requireDevelopmentApi, requireLocalBase } from './seed.mjs';

test('nur localhost ist erlaubt', () => {
  assert.equal(requireLocalBase('http://localhost:5001/api'), 'http://localhost:5001');
  assert.equal(requireLocalBase('http://127.0.0.1:8080'), 'http://127.0.0.1:8080');
  assert.equal(requireLocalBase('http://[::1]:8080'), 'http://[::1]:8080');
  for (const fremd of ['https://rookhub.org', 'http://192.168.0.10:5001', 'http://0.0.0.0:5001', 'http://api:8080',
    'http://localhost.example.org', 'http://localhost@example.org', 'http://user:pw@localhost:5001', 'file:///etc/hosts', 'localhost:5001', ''])
    assert.throws(() => requireLocalBase(fremd), Error, fremd);
});

test('eine Produktions-API auf localhost wird abgelehnt', async () => {
  let production = true;
  const server = http.createServer((req, res) => {
    // Production kennt /swagger nicht; hinter dem Frontend käme stattdessen die index.html mit 200.
    if (production) { res.writeHead(200, { 'content-type': 'text/html' }).end('<html></html>'); return; }
    res.writeHead(200, { 'content-type': 'text/html' }).end('<div id="swagger-ui"></div>');
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await assert.rejects(requireDevelopmentApi(base), /Development-Modus/);
    production = false;
    await requireDevelopmentApi(base);
  } finally { server.close(); }
  await assert.rejects(requireDevelopmentApi(base), /Läuft der Stack/);
});
