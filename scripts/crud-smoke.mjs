// Firma ve fatura CRUD işlemlerini PostgreSQL geçici tablolarında doğrulayan test.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { pool } from '../server/db.mjs';
import { createSession, destroySession, hashPassword } from '../server/accounts.mjs';
import { handleApi } from '../server/api.mjs';
import { markInvoiceGib } from '../server/records.mjs';
import { sendJson } from '../server/http.mjs';

// Yazma işlemleri yalnızca bağlantıya özel geçici tablolarda yapılır. Şema güncellemesi veya GİB isteği çalıştırılmaz.
const tables = ['kullanici', 'firma', 'firma_kullanici', 'firma_fatura_alani',
  'fatura', 'fatura_uyari', 'aktarim', 'islem_kaydi', 'bildirim',
  'pilot_basvuru', 'kontor_paket_talebi', 'kontor_hareket', 'kontor_rezervasyon'];
const originalQuery = pool.query;
const originalConnect = pool.connect;
const tokens = [];
const results = [];
let db, server;
const deadline = setTimeout(() => { console.error('CRUD_TEST_TIMEOUT'); process.exit(2); }, 120_000);

// Her senaryoyu çalıştırır ve sonucunu diğer test sonuçlarıyla birlikte kaydeder.
async function check(name, work) {
  try { await work(); results.push({ name, passed: true }); }
  catch (error) { results.push({ name, passed: false, code: error.code || error.name,
    ...(error.code === 'ERR_ASSERTION' ? { expected: error.expected, actual: error.actual } : {}) }); }
}

try {
  db = await pool.connect();
  for (const table of tables) await db.query(`CREATE TEMP TABLE ${table} (LIKE public.${table} INCLUDING ALL)`);
  await db.query('CREATE TEMP TABLE rol AS SELECT kod, ad FROM public.rol');
  await db.query('SET search_path TO pg_temp, pg_catalog');
  // LIKE, CHECK kısıtlarını ve indeksleri kopyalar, bağımsız kimlik dizileri oluşturur.
  // Yabancı anahtarlar kopyalanmadığından bu test ilişkili kayıtların silinmesini doğrulamaz.
  const password = await hashPassword(randomUUID());
  const { rows: users } = await db.query(`INSERT INTO kullanici
    (kullanici_adi, eposta, parola_ozeti, rol_id) VALUES
    ('crud-a', 'crud-a@example.invalid', $1, 'firma_yoneticisi'),
    ('crud-b', 'crud-b@example.invalid', $1, 'firma_yoneticisi'),
    ('crud-admin', 'crud-admin@example.invalid', $1, 'sistem_yoneticisi') RETURNING id, kullanici_adi`, [password]);
  const query = db.query.bind(db);
  pool.query = query;
  pool.connect = async () => ({ query, release() {} });
  server = createServer(async (req, res) => {
    try { await handleApi(req, res, new URL(req.url, 'http://localhost')); }
    catch (error) { sendJson(res, error.statusCode || 500, { error: 'Test request failed' }); }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  process.env.PORT = String(server.address().port);
  process.env.APP_ORIGIN = '';
  const base = `http://127.0.0.1:${process.env.PORT}`;
  const actors = users.map(user => {
    const { token } = createSession(user, false);
    tokens.push(token);
    return async (path, method = 'GET', body) => {
      const response = await fetch(base + path, { method, signal: AbortSignal.timeout(15000),
        headers: { Cookie: `hf_session=${token}`, Origin: base, 'X-HF-Request': '1', 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: response.status, data: await response.json() };
    };
  });
  const ownerIndex = users.findIndex(user => user.kullanici_adi === 'crud-a');
  const a = actors[ownerIndex];
  const b = actors[users.findIndex(user => user.kullanici_adi === 'crud-b')];
  const admin = actors[users.findIndex(user => user.kullanici_adi === 'crud-admin')];
  await check('current_roles', async () => {
    assert.equal((await a('/api/oturum')).data.user.roleCode, 'firma_yoneticisi');
    assert.equal((await b('/api/oturum')).data.user.roleCode, 'firma_yoneticisi');
    assert.equal((await admin('/api/oturum')).data.user.roleCode, 'sistem_yoneticisi');
    assert.equal((await a('/api/kullanicilar')).status, 403);
    assert.equal((await admin('/api/kullanicilar')).status, 200);
  });
  await check('admin_invoice_operations_blocked', async () => {
    assert.equal((await admin('/api/firmalar')).status, 403);
    assert.equal((await admin('/api/faturalar')).status, 403);
    assert.equal((await admin('/api/faturalar', 'POST', { invoices: [] })).status, 403);
    assert.equal((await admin('/api/gib/drafts', 'POST', {})).status, 403);
  });
  const firmInput = { name: 'CRUD Test', title: 'CRUD Test Firma', vkn: '0000000001', taxOffice: 'Test', address: 'Test adresi' };
  const createdFirm = await a('/api/firmalar', 'POST', firmInput);
  assert.equal(createdFirm.status, 201);
  const firmId = createdFirm.data.firm.id;
  results.push({ name: 'firm_create', passed: true });
  await check('firm_read', async () => assert.equal((await a('/api/firmalar')).data.firms[0].id, firmId));
  await check('firm_update_and_readback', async () => {
    assert.equal((await a(`/api/firmalar/${firmId}`, 'PUT', { ...firmInput, name: 'CRUD Updated' })).status, 200);
    assert.equal((await a('/api/firmalar')).data.firms[0].name, 'CRUD Updated');
    assert.equal((await db.query('SELECT kisa_ad FROM firma WHERE id=$1', [firmId])).rows[0].kisa_ad, 'CRUD Updated');
  });
  await check('firm_invalid_input', async () => assert.equal((await a('/api/firmalar', 'POST', { ...firmInput, vkn: '123' })).status, 400));
  await check('foreign_firm_isolation', async () => {
    assert.equal((await b('/api/firmalar')).data.firms.length, 0);
    assert.equal((await b(`/api/firmalar/${firmId}`, 'PUT', firmInput)).status, 404);
    assert.equal((await b(`/api/firmalar/${firmId}`, 'DELETE')).status, 404);
  });
  const invoiceInput = { issuerKey: firmId, issueDate: '2026-12-11', firstName: 'Test', lastName: 'Alici',
    customerType: 'person', taxId: '11111111111', total: 120, net: 100, vat: 20,
    serviceName: 'CRUD hizmeti', sourceType: 'sheet-paste', uuid: randomUUID(), warnings: [] };
  const createdInvoice = await a('/api/faturalar', 'POST', { invoices: [invoiceInput] });
  assert.equal(createdInvoice.status, 201);
  const invoiceId = createdInvoice.data.invoices[0].id;
  results.push({ name: 'invoice_create', passed: true });
  await check('invoice_read_and_filter', async () => {
    assert.equal((await a(`/api/faturalar/${invoiceId}`)).data.invoice.total, 120);
    assert.equal((await a(`/api/faturalar?firmaId=${firmId}&q=Test`)).data.invoices.length, 1);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM fatura WHERE id=$1', [invoiceId])).rows[0].n, 1);
  });
  await check('invoice_update_and_readback', async () => {
    assert.equal((await a(`/api/faturalar/${invoiceId}`, 'PUT', { ...invoiceInput, firstName: 'Updated', total: 240, net: 200, vat: 40 })).status, 200);
    const saved = (await a(`/api/faturalar/${invoiceId}`)).data.invoice;
    assert.equal(saved.firstName, 'Updated'); assert.equal(saved.total, 240);
    assert.equal(Number((await db.query('SELECT tutar FROM fatura WHERE id=$1', [invoiceId])).rows[0].tutar), 240);
  });
  await check('foreign_invoice_isolation', async () => {
    assert.equal((await b(`/api/faturalar/${invoiceId}`)).status, 404);
    assert.equal((await b(`/api/faturalar/${invoiceId}`, 'PUT', invoiceInput)).status, 404);
    assert.equal((await b(`/api/faturalar/${invoiceId}`, 'DELETE')).status, 404);
  });
  await check('linked_firm_delete_blocked', async () => assert.equal((await a(`/api/firmalar/${firmId}`, 'DELETE')).status, 409));
  await check('archive_filter_validation', async () => {
    for (const filter of ['baslangic=2026-02-31', 'firmaId=abc', 'durum=unknown', 'baslangic=2026-11-22&bitis=2026-11-20']) {
      assert.equal((await a('/api/faturalar?' + filter)).status, 400);
    }
  });
  await check('test_draft_update_blocked', async () => {
    await markInvoiceGib(users[ownerIndex], invoiceId, firmId, {
      code: 'gib_test_taslagi', environment: 'TEST', portalId: randomUUID(), ok: true, message: 'CRUD test',
    });
    assert.equal((await a(`/api/faturalar/${invoiceId}`, 'PUT', invoiceInput)).status, 409);
    assert.equal((await a(`/api/faturalar/${invoiceId}`)).data.invoice.status, 'GİB Test Taslağı');
  });
  await check('official_invoice_update_delete_blocked', async () => {
    await db.query(`UPDATE fatura SET durum_kod='resmi_kesildi', gib_ortam='canli',
      gib_gonderen_kullanici_id=$2, gib_gonderim_zamani=now(), portal_fatura_id=$3,
      gib_islem_sonucu='Private CRUD fixture', resmi_belge_no='TST2026000000001' WHERE id=$1`,
    [invoiceId, users[ownerIndex].id, randomUUID()]);
    try {
      assert.equal((await a(`/api/faturalar/${invoiceId}`, 'PUT', invoiceInput)).status, 409);
      assert.equal((await a(`/api/faturalar/${invoiceId}`, 'DELETE')).status, 409);
    } finally {
      await db.query(`UPDATE fatura SET durum_kod='kontrol', gib_ortam=NULL,
        gib_gonderen_kullanici_id=NULL, gib_gonderim_zamani=NULL, portal_fatura_id=NULL,
        gib_islem_sonucu=NULL, resmi_belge_no=NULL WHERE id=$1`, [invoiceId]);
    }
  });
  await check('invoice_delete_and_readback', async () => {
    assert.equal((await a(`/api/faturalar/${invoiceId}`, 'DELETE')).status, 200);
    assert.equal((await a(`/api/faturalar/${invoiceId}`)).status, 404);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM fatura WHERE id=$1', [invoiceId])).rows[0].n, 0);
  });
  await check('firm_delete_and_readback', async () => {
    assert.equal((await a(`/api/firmalar/${firmId}`, 'DELETE')).status, 200);
    assert.equal((await a('/api/firmalar')).data.firms.length, 0);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM firma WHERE id=$1', [firmId])).rows[0].n, 0);
  });
  // Hatalı işlem senaryoları silinen firmaya bağlı kalmasın diye firmasız bir taslak kullan.
  await check('impossible_date_returns_400', async () => assert.equal((await a('/api/faturalar', 'POST', {
    invoices: [{ ...invoiceInput, issuerKey: '', uuid: randomUUID(), issueDate: '2026-02-31' }],
  })).status, 400));
  await check('malformed_date_returns_400', async () => assert.equal((await a('/api/faturalar', 'POST', {
    invoices: [{ ...invoiceInput, issuerKey: '', uuid: randomUUID(), issueDate: 'invalid' }],
  })).status, 400));
  await check('revoked_session_writes_blocked', async () => {
    destroySession(tokens[ownerIndex]);
    assert.equal((await a('/api/firmalar', 'POST', firmInput)).status, 401);
    assert.equal((await a('/api/faturalar', 'POST', { invoices: [invoiceInput] })).status, 401);
    assert.equal((await a(`/api/faturalar/${invoiceId}`, 'PUT', invoiceInput)).status, 401);
    assert.equal((await a(`/api/faturalar/${invoiceId}`, 'DELETE')).status, 401);
  });
  console.log(JSON.stringify({ results, passed: results.filter(r => r.passed).length,
    failed: results.filter(r => !r.passed).length, persistedTestChanges: false, foreignKeysTested: false }, null, 2));
  if (results.some(r => !r.passed)) process.exitCode = 1;
} catch (error) {
  console.error(JSON.stringify({ fatal: error.code || error.name,
    ...(error.code === 'ERR_ASSERTION' ? { expected: error.expected, actual: error.actual } : {}) }));
  process.exitCode = 1;
} finally {
  for (const token of tokens) destroySession(token);
  if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
  pool.query = originalQuery; pool.connect = originalConnect;
  if (db) db.release(true);
  await pool.end();
  clearTimeout(deadline);
}
