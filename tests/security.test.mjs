// İstek kaynağı, güvenlik başlıkları ve giriş denemesi sınırlarını sınar.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { createRateLimiter, validateApiRequest, allowedOrigins } from '../server/security.mjs';
import { readJson, securityHeaders, sendJson } from '../server/http.mjs';
import { escapeAttr, escapeHtml } from '../public/js/common.js';
import { csvEscape } from '../public/js/csv.js';

test('write requests require an allowed host, origin and custom header', () => {
  const origin = allowedOrigins()[0];
  const request = { method: 'POST', headers: { host: new URL(origin).host, origin, 'x-hf-request': '1', 'sec-fetch-site': 'same-origin' } };
  assert.doesNotThrow(() => validateApiRequest(request));
  for (const headers of [
    { ...request.headers, origin: 'https://attacker.example' },
    { ...request.headers, origin: 'null' },
    { ...request.headers, 'x-hf-request': undefined },
    { ...request.headers, host: 'attacker.example' },
    { ...request.headers, 'sec-fetch-site': 'same-site' },
  ]) assert.throws(() => validateApiRequest({ ...request, headers }), { statusCode: 403 });
  assert.throws(() => validateApiRequest({ method: 'GET', headers: { host: 'attacker.example' } }), { statusCode: 403 });
});

test('rate limiter caps attempts, expires entries and refuses unbounded keys', () => {
  let time = 0;
  const allow = createRateLimiter({ limit: 2, maxKeys: 2, windowMs: 100, now: () => time });
  assert.equal(allow('a'), true);
  assert.equal(allow('a'), true);
  assert.equal(allow('a'), false);
  assert.equal(allow('b'), true);
  assert.equal(allow('c'), false);
  time = 100;
  assert.equal(allow('c'), true);
  assert.equal(allow('a'), true);
});

function jsonRequest(chunks, type = 'application/json') {
  const request = Readable.from(chunks);
  request.headers = { 'content-type': type };
  return request;
}

test('JSON reader enforces content type, byte limit and object shape', async () => {
  assert.deepEqual(await readJson(jsonRequest(['{"name":"Çağrı"}'])), { name: 'Çağrı' });
  await assert.rejects(readJson(jsonRequest(['{}'], 'text/plain')), { statusCode: 415 });
  await assert.rejects(readJson(jsonRequest(['{"name":"şşş"}']), { maxBytes: 15 }), { statusCode: 413 });
  assert.deepEqual(await readJson(jsonRequest(['{}'])), {});
  for (const body of ['', '   ', 'null', '[]', '5', '{']) {
    await assert.rejects(readJson(jsonRequest([body])), { statusCode: 400 });
  }
});

test('JSON decoding preserves multibyte characters split between chunks', async () => {
  const body = Buffer.from('{"name":"ş"}');
  assert.deepEqual(await readJson(jsonRequest([body.subarray(0, 10), body.subarray(10)])), { name: 'ş' });
});

test('internal server details are never returned in JSON errors', () => {
  let body;
  sendJson({ writeHead() {}, end(value) { body = value; } }, 500, { error: 'postgresql://secret /private/path' });
  assert.ok(!body.includes('secret'));
});

test('tarayıcı başlıkları ve metin kodlama kuralları korunur', () => {
  const headers = securityHeaders('text/html');
  assert.equal(headers['Cache-Control'], 'no-store');
  assert.equal(headers['X-Content-Type-Options'], 'nosniff');
  assert.match(headers['Content-Security-Policy'], /script-src 'self';/);
  assert.match(headers['Content-Security-Policy'], /frame-ancestors 'none'/);
  assert.equal(escapeHtml('A & B <Şirket>'), 'A &amp; B &lt;Şirket&gt;');
  assert.equal(escapeAttr(`"O'Connor"`), '&quot;O&#039;Connor&quot;');
});

test('CSV export neutralizes spreadsheet formulas', () => {
  for (const value of ['=1+1', '+cmd', '-cmd', '@SUM(1)', ' \t=1']) assert.ok(csvEscape(value).startsWith('"\''));
  assert.equal(csvEscape('Normal "metin"'), '"Normal ""metin"""');
});
