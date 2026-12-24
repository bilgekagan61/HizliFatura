// Portal API akışı, hatalar, erişim ve belge durumu işlemlerini taklit edilen yanıtlarla sınar.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { createFaturaClient } from 'fatura';
import { createSession } from '../server/accounts.mjs';
import { pool } from '../server/db.mjs';
import { sendJson } from '../server/http.mjs';

process.env.GIB_PORTAL_ENV = 'PROD';
process.env.GIB_ENABLE_PRODUCTION = 'true';
const { handleApi } = await import('../server/api.mjs');

test('GİB drafts require a company account and report login failures', async (t) => {
  const nativeFetch = globalThis.fetch;
  const actor = { id: '1', rol_id: 'firma_yoneticisi' };
  const firm = { id: '7', vkn: '1234567890', vergi_dairesi: 'Örnek' };
  const invoice = { id: '10', kesen_firma_id: firm.id, durum_kod: 'hazir', alici_ad_soyad: 'Örnek Alıcı',
    tc_vkn: '11111111111', fatura_tarihi: '2026-11-26', odenecek_toplam: '120', matrah: '100', sehir: 'Ankara', ilce: 'Çankaya',
    hizmet: 'Örnek danışmanlık hizmeti' };
  let available = 1;
  t.mock.method(pool, 'query', async (sql, params) => {
    if (sql.includes('WHERE kullanici.id = $1')) return { rows: [actor] };
    if (sql.includes('FROM firma WHERE id')) {
      assert.match(sql, /firma_kullanici/);
      assert.equal(params[1], actor.id);
      return { rows: params[0] === firm.id ? [firm] : [] };
    }
    if (sql.includes('FROM firma_fatura_alani')) return { rows: [] };
    if (sql.includes('FROM fatura f')) {
      assert.match(sql, /firma_kullanici/);
      assert.equal(params[1], actor.id);
      return { rows: params[0].includes(invoice.id) ? [invoice] : [] };
    }
    if (sql.includes('INSERT INTO bildirim')) return { rows: [{}] };
    if (sql.includes('AS available')) return { rows: [{ available }] };
    assert.fail('Unexpected database query');
  });

  const sdk = Object.getPrototypeOf(createFaturaClient('PROD'));
  const login = t.mock.method(sdk, 'getToken', async (code) => {
    if (code === 'bad-login') throw new Error('private authentication payload');
    return `token-${code}`;
  });
  t.mock.method(sdk, 'getUserData', async () => ({}));
  t.mock.method(sdk, 'logout', async () => {});
  t.mock.method(globalThis, 'fetch', async () => assert.fail('Unexpected remote request'));

  const server = createServer(async (request, response) => {
    try {
      await handleApi(request, response, new URL(request.url, 'http://localhost'));
    } catch (error) {
      sendJson(response, error.statusCode || 500, { error: error.message });
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  process.env.PORT = String(server.address().port);
  delete process.env.APP_ORIGIN;
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${process.env.PORT}`;
  const token = createSession(actor, false).token;
  const post = (path, data) => nativeFetch(base + path, {
    method: 'POST', headers: { Cookie: `hf_session=${token}`, Origin: base, 'X-HF-Request': '1', 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  const selected = { firmKey: firm.id, invoiceIds: [invoice.id] };
  const removed = await post('/api/gib/test-user', {});
  assert.equal(removed.status, 404);
  const noCredentials = await post('/api/gib/drafts', selected);
  assert.equal(noCredentials.status, 400);
  const credentials = { userCode: 'test-user', password: 'test-only' };
  for (const path of ['/api/gib/drafts', '/api/gib/issuance-check']) {
    const wrongFirm = await post(path, { ...selected, ...credentials, firmKey: '8' });
    assert.equal(wrongFirm.status, 404);
    const wrongInvoice = await post(path, { ...selected, ...credentials, invoiceIds: ['11'] });
    assert.equal(wrongInvoice.status, 404);
  }
  assert.equal(login.mock.callCount(), 0);

  available = 0;
  const noCredits = await post('/api/gib/drafts', { ...selected, ...credentials });
  assert.equal(noCredits.status, 402);
  assert.match((await noCredits.json()).error, /kullanılabilir kontör/);
  assert.equal(login.mock.callCount(), 0);
  available = 1;

  const failedLogin = await post('/api/gib/drafts', { ...selected, userCode: 'bad-login', password: 'test-only' });
  assert.equal(failedLogin.status, 422);
  const { error } = await failedLogin.json();
  assert.match(error, /GİB Portal girişi doğrulanamadı/);
  assert.doesNotMatch(error, /private/);

  const unmatchedAccount = await post('/api/gib/drafts', { ...selected, userCode: 'test-user', password: 'test&+only' });
  assert.equal(unmatchedAccount.status, 409);
  assert.match((await unmatchedAccount.json()).error, /VKN bilgisiyle eşleşmiyor/);
  assert.deepEqual(login.mock.calls[1].arguments, ['test-user', 'test%26%2Bonly']);
});
