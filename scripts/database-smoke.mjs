// Veritabanı bağlantısını, uygulamanın açılışını ve oturumlu API işlemlerini doğrulayan bütünleşik test.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { pool } from '../server/db.mjs';
import { createSession, destroySession, hashPassword } from '../server/accounts.mjs';
import { handleApi } from '../server/api.mjs';
import { releaseGibCredit, reserveGibCredit } from '../server/credits.mjs';
import { markInvoiceGib, recordOfficialInvoice } from '../server/records.mjs';

const port = '18787';
const base = `http://127.0.0.1:${port}`;

// Başvuru, davet iptali, davet kabulü, hesap açma ve ilk oturum akışını doğrular.
async function checkPilotFlow(apiBase, db, admin, member) {
  async function request(path, status, body) {
    const response = await fetch(apiBase + path, {
      method: 'POST',
      headers: { Origin: apiBase, 'X-HF-Request': '1', 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    assert.equal(response.status, status, path);
    return response;
  }

  const adminPath = '/api/yonetim/basvurular';
  const lead = { name: 'Pilot Deneme', firm: 'Örnek Pilot', email: 'pilot@example.invalid' };
  await request('/api/pilot-basvurular', 400, { ...lead, email: 'gecersiz' });
  await request('/api/pilot-basvurular', 202, lead);
  await request('/api/pilot-basvurular', 202, { ...lead, name: 'Tekrar', email: lead.email.toUpperCase() });
  assert.equal((await fetch(apiBase + adminPath)).status, 401);
  await member(adminPath, 403);
  const { applications } = await admin(adminPath);
  assert.equal(applications.length, 1);
  const [application] = applications;
  assert.equal(application.name, lead.name);
  assert.equal(application.status, 'new');
  const invitePath = `${adminPath}/${application.id}/davet`;
  await member(invitePath, 403, 'POST');

  const issue = async () => {
    const issued = await admin(invitePath, 201, 'POST');
    return new URL(issued.invitePath, apiBase).hash.slice('#token='.length);
  };
  const inspect = (token, status) => request('/api/davetler/kontrol', status, { token });
  const expired = await issue();
  await db.query("UPDATE pilot_basvuru SET davet_bitis = now() - interval '1 second' WHERE id = $1", [application.id]);
  await inspect(expired, 400);
  assert.equal((await admin(adminPath)).applications[0].status, 'expired');

  const revoked = await issue();
  await admin(invitePath, 200, 'DELETE');
  await inspect(revoked, 400);
  const replaced = await issue();
  const token = await issue();
  await inspect(replaced, 400);
  assert.deepEqual(await (await inspect(token, 200)).json(), { email: lead.email });
  const listed = (await admin(adminPath)).applications[0];
  assert.equal(listed.status, 'invited');
  assert(!JSON.stringify(listed).includes(token));
  const { rows: [stored] } = await db.query('SELECT davet_ozeti FROM pilot_basvuru WHERE id = $1', [application.id]);
  assert.match(stored.davet_ozeti, /^[0-9a-f]{64}$/);

  const password = 'pilot-smoke-test-password';
  await request('/api/davetler/kabul', 400, { token, password: 'kisa' });
  await request('/api/davetler/kabul', 201, { token, password, email: 'other@example.invalid', role: 'sistem_yoneticisi' });
  await request('/api/davetler/kabul', 400, { token, password });
  await inspect(token, 400);
  assert.equal((await admin(adminPath)).applications[0].status, 'activated');
  await admin(invitePath, 409, 'POST');
  const response = await request('/api/oturum', 200, { email: lead.email, password });
  const { user } = await response.json();
  assert.equal(user.name, lead.name);
  assert.equal(user.email, lead.email);
  assert.equal(user.roleCode, 'firma_yoneticisi');
  assert.equal(user.onboardingPending, true);
  const cookie = response.headers.get('set-cookie').split(';')[0];
  const firms = await fetch(apiBase + '/api/firmalar', { headers: { Cookie: cookie } });
  assert.deepEqual(await firms.json(), { firms: [] });
  destroySession(decodeURIComponent(cookie.slice('hf_session='.length)));

  const customer = { name: 'Yönetici Kaydı', firm: 'Örnek Firma', email: 'manual-account@example.invalid' };
  await request('/api/pilot-basvurular', 202, customer);
  await member('/api/kullanicilar', 403, 'POST', customer);
  const direct = await admin('/api/kullanicilar', 201, 'POST', { ...customer, roleCode: 'sistem_yoneticisi' });
  await admin('/api/kullanicilar', 409, 'POST', { ...customer, email: customer.email.toUpperCase() });
  const userList = await admin('/api/kullanicilar');
  assert.equal(userList.users.find((account) => account.email === customer.email).roleCode, 'firma_yoneticisi');
  const allLeads = await admin(adminPath);
  assert.equal(allLeads.applications.find((lead) => lead.email === customer.email).status, 'activated');
  const setupToken = new URL(direct.resetPath, apiBase).hash.slice('#token='.length);
  await request('/api/oturum/ilk-parola', 200, { token: setupToken, newPassword: password });
  await request('/api/oturum/ilk-parola', 400, { token: setupToken, newPassword: password });
  const customerLogin = await request('/api/oturum', 200, { email: customer.email, password });
  const customerToken = customerLogin.headers.get('set-cookie').split(';')[0];
  const { user: newUser } = await customerLogin.json();
  assert.equal(newUser.roleCode, 'firma_yoneticisi');
  assert.equal(newUser.onboardingPending, true);
  const initialFirms = await fetch(apiBase + '/api/firmalar', { headers: { Cookie: customerToken } });
  assert.deepEqual(await initialFirms.json(), { firms: [] });
  const tourPath = '/api/hesap/baslangic-turu';
  await request(tourPath, 401, {});
  const tourHeaders = { Cookie: customerToken, Origin: apiBase, 'X-HF-Request': '1' };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const completed = await fetch(apiBase + tourPath, { method: 'POST', headers: tourHeaders });
    assert.equal(completed.status, 200);
    assert.deepEqual(await completed.json(), { onboardingPending: false });
  }
  const completedUser = await fetch(apiBase + '/api/oturum', { headers: { Cookie: customerToken } });
  assert.equal((await completedUser.json()).user.onboardingPending, false);
  const { rows: stillPending } = await db.query('SELECT baslangic_turu_bekliyor FROM kullanici WHERE id = $1', [user.id]);
  assert.equal(stillPending[0].baslangic_turu_bekliyor, true);
  const userPath = `/api/kullanicilar/${newUser.id}`;
  const currentPassword = 'private-smoke-test-password';
  const newPassword = 'new-smoke-test-password';
  await member(userPath, 403, 'DELETE', { currentPassword, confirmDelete: true });
  await admin(userPath + '/parola', 200, 'PUT', { currentPassword, newPassword });
  assert.equal((await fetch(apiBase + '/api/firmalar', { headers: { Cookie: customerToken } })).status, 401);
  await request('/api/oturum', 401, { email: customer.email, password });
  const updated = await request('/api/oturum', 200, { email: customer.email, password: newPassword });
  const updatedCookie = updated.headers.get('set-cookie').split(';')[0];
  await admin(userPath, 400, 'DELETE', { currentPassword });
  await admin(userPath, 200, 'DELETE', { currentPassword, confirmDelete: true });
  assert.equal((await fetch(apiBase + '/api/firmalar', { headers: { Cookie: updatedCookie } })).status, 401);
  assert.ok(!(await admin('/api/kullanicilar')).users.some(account => account.id === newUser.id));
  await request('/api/oturum', 401, { email: customer.email, password: newPassword });
}

// İki normal kullanıcıyla firma ayrımını, fatura yetkilerini ve kontör işlemlerini test eder.
async function checkFirmIsolation(apiBase) {
  const db = await pool.connect();
  const originalQuery = pool.query;
  const originalConnect = pool.connect;
  const tokens = [];
  try {
    // Sadece bu test sürecini bağlantıya özel geçici tablolara yönlendir.
    // API işlemleri gerçek satırları ve kalıcı kimlik dizilerini değiştirmeden tamamlanabilir.
    for (const table of ['kullanici', 'firma', 'firma_kullanici', 'firma_fatura_alani', 'fatura', 'fatura_uyari', 'aktarim', 'islem_kaydi', 'bildirim', 'pilot_basvuru', 'kontor_paket_talebi', 'kontor_hareket', 'kontor_rezervasyon']) {
      await db.query(`CREATE TEMP TABLE ${table} (LIKE public.${table} INCLUDING ALL)`);
    }
    const password = await hashPassword('private-smoke-test-password');
    const { rows: users } = await db.query(`
      INSERT INTO kullanici (kullanici_adi, eposta, parola_ozeti, rol_id)
      VALUES ('smoke-a', 'smoke-a@example.invalid', $1, 'firma_yoneticisi'),
        ('smoke-b', 'smoke-b@example.invalid', $1, 'firma_yoneticisi'),
        ('smoke-admin', 'smoke-admin@example.invalid', $1, 'sistem_yoneticisi')
      RETURNING id
    `, [password]);
    const query = db.query.bind(db);
    pool.query = query;
    pool.connect = async () => ({ query, release() {} });
    const [a, b, admin] = users.map((user) => {
      const { token } = createSession(user, false);
      tokens.push(token);
      return async (path, status = 200, method = 'GET', body) => {
        const response = await fetch(apiBase + path, {
          method,
          headers: { Cookie: `hf_session=${token}`, Origin: apiBase, 'X-HF-Request': '1', 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        assert.equal(response.status, status, `${method} ${path}`);
        return response.json();
      };
    });
    assert.equal((await a('/api/oturum')).user.onboardingPending, false);
    const newFirm = (name, vkn) => ({ name, title: name, vkn, taxOffice: 'Test' });
    const { firm: first } = await a('/api/firmalar', 201, 'POST', newFirm('Örnek A', '0000000001'));
    const { firm: second } = await a('/api/firmalar', 201, 'POST', newFirm('Örnek B', '0000000002'));
    const { firm: foreign } = await b('/api/firmalar', 201, 'POST', newFirm('Örnek C', '0000000003'));
    assert.deepEqual((await a('/api/firmalar')).firms.map(({ id }) => id), [first.id, second.id]);
    assert.deepEqual((await b('/api/firmalar')).firms.map(({ id }) => id), [foreign.id]);
    assert.deepEqual((await a('/api/firmalar?q=0000000003')).firms, []);
    await a(`/api/firmalar/${foreign.id}`, 404, 'PUT', newFirm('Değişiklik', '0000000003'));
    await a(`/api/firmalar/${foreign.id}/alanlar`, 404, 'PUT', { fields: {} });
    await a(`/api/firmalar/${foreign.id}`, 404, 'DELETE');

    const date = '2026-08-19';
    const draft = (issuerKey, firstName) => ({
      issuerKey, issueDate: date, firstName, lastName: 'Örnek', customerType: 'person',
      taxId: '11111111111', total: 120, serviceName: 'Test hizmeti', sourceType: 'sheet-paste',
    });
    const foreignDraft = draft(foreign.id, 'Diğer');
    const { invoices: [other] } = await b('/api/faturalar', 201, 'POST', { invoices: [foreignDraft] });
    const ownDraft = draft(first.id, 'Birinci');
    await a('/api/faturalar', 404, 'POST', { invoices: [ownDraft, foreignDraft] });
    assert.deepEqual((await a('/api/faturalar')).invoices, []);
    const { invoices: [own, another, unassigned] } = await a('/api/faturalar', 201, 'POST', {
      invoices: [ownDraft, draft(second.id, 'İkinci'), draft('', 'Firmasız')],
    });
    assert.deepEqual([own.issuerKey, another.issuerKey, unassigned.issuerKey], [first.id, second.id, '']);
    assert.equal((await a('/api/faturalar')).invoices.length, 3);
    assert.deepEqual((await b('/api/faturalar')).invoices.map(({ id }) => id), [other.id]);
    assert.deepEqual((await a(`/api/faturalar?firmaId=${foreign.id}&q=Diğer`)).invoices, []);
    assert.equal((await a('/api/faturalar/toplu-kontrol')).invoices.length, 3);
    assert.equal((await a(`/api/faturalar/ozet?tarih=${date}`)).today, 3);
    const statistics = `/api/istatistik?baslangic=${date}&bitis=${date}&durum=tumu`;
    assert.equal((await a(`${statistics}&firmaId=${foreign.id}`)).totalCount, 0);
    const firmStatistics = `/api/istatistik?baslangic=${date}&bitis=${date}&gorunum=firma`;
    assert.deepEqual((await a(`${firmStatistics}&firmaId=${foreign.id}`)).firms, []);
    assert.deepEqual((await b(firmStatistics)).firms.map((firm) => firm.id), [foreign.id]);
    await a(`/api/faturalar/${other.id}`, 404);
    await b(`/api/faturalar/${unassigned.id}`, 404);
    await a(`/api/faturalar/${other.id}`, 404, 'PUT', ownDraft);
    await a(`/api/faturalar/${own.id}`, 404, 'PUT', foreignDraft);
    await a(`/api/faturalar/${other.id}`, 404, 'DELETE');
    const { invoice: moved } = await a(`/api/faturalar/${own.id}`, 200, 'PUT', draft(second.id, 'Birinci'));
    assert.equal(moved.issuerKey, second.id);
    await b(`/api/faturalar/${other.id}`, 200, 'DELETE');
    assert.equal((await a('/api/faturalar')).invoices.length, 3);
    const creditPath = '/api/kontor';
    await db.query("UPDATE fatura SET durum_kod = 'hazir' WHERE id = ANY($1::bigint[])", [[own.id, another.id]]);
    const userId = users[0].id;
    await assert.rejects(reserveGibCredit(userId, own.id, second.id), { statusCode: 402 });
    await db.query(`WITH seed AS (INSERT INTO kontor_paket_talebi (kullanici_id, paket, adet, durum)
      VALUES ($1, 'test', 1, 'onaylandi') RETURNING id)
      INSERT INTO kontor_hareket (kullanici_id, miktar, paket_talebi_id) SELECT $1, 1, id FROM seed`, [userId]);
    const firstHold = await reserveGibCredit(userId, own.id, second.id);
    await assert.rejects(reserveGibCredit(userId, another.id, second.id), { statusCode: 402 });
    await releaseGibCredit(userId, own.id, firstHold);
    const hold = await reserveGibCredit(userId, own.id, second.id);
    const ettn = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    const patch = { code: 'gib_taslagi', environment: 'PROD', portalId: ettn, message: 'Test Portal taslağı oluşturuldu', ok: true,
      creditReservation: hold };
    assert.deepEqual(await markInvoiceGib(users[0], own.id, second.id, patch), { charged: true });
    assert.equal((await a(creditPath)).balance, 0);
    await assert.rejects(reserveGibCredit(userId, another.id, second.id), { statusCode: 402 });
    await assert.rejects(markInvoiceGib(users[0], own.id, second.id, patch), { statusCode: 409 });
    await markInvoiceGib(users[0], another.id, second.id, {
      ...patch, code: 'gib_test_taslagi', environment: 'TEST', portalId: 'aaaaaaaa-bbbb-4ccc-8ddd-000000000000',
    });
    const { balance, dailyUsage } = await a(`${creditPath}?detay=1`);
    assert.equal(balance, 0);
    assert.equal(dailyUsage.length, 7);
    assert.equal(dailyUsage[0].used, 1);
    assert.equal((await b(creditPath)).balance, 0);
    const { invoice: portalDraft } = await a(`/api/faturalar/${own.id}`);
    assert.equal(portalDraft.status, 'GİB Taslağı');
    const documentNumber = 'ABC2026000000001';
    assert.deepEqual(await recordOfficialInvoice(portalDraft, documentNumber), { charged: false, documentNumber });
    assert.equal((await a(creditPath)).balance, 0);
    const { invoices: [ready, review, portalReview] } = await a('/api/faturalar', 201, 'POST', {
      invoices: [draft(first.id, 'Alfa'), draft(first.id, 'Beta'), draft(first.id, 'Gama')],
    });
    await db.query("UPDATE fatura SET durum_kod = 'hazir' WHERE id = ANY($1::bigint[])", [[ready.id, portalReview.id]]);
    await db.query("UPDATE fatura SET durum_kod = 'kontrol' WHERE id = $1", [review.id]);
    await markInvoiceGib(users[0], portalReview.id, first.id, {
      code: 'gib_kontrol', environment: 'PROD', message: 'Test kaydı', ok: false,
    });
    const distribution = await a(firmStatistics);
    assert.equal(distribution.totalCount, 5);
    assert.equal(distribution.totalAmount, 600);
    assert.deepEqual(distribution.firms.map((firm) => firm.id), [first.id, second.id, null]);
    const filtered = await a(`${firmStatistics}&firmaId=${first.id}`);
    assert.deepEqual(filtered.firms[0].statuses.toSorted((left, right) => left.code.localeCompare(right.code)), [
      { code: 'hazir', count: 1, amount: 120 }, { code: 'kontrol', count: 2, amount: 240 },
    ]);
    assert.equal(filtered.totalCount, 3);
    assert.deepEqual(distribution.firms[1].statuses, [{ code: 'resmi_kesildi', count: 1, amount: 120 }]);
    const { request: packageRequest } = await a(`${creditPath}/talepler`, 201, 'POST', { packageCode: 'baslangic' });
    await admin(`${creditPath}/talepler/${packageRequest.id}/karar`, 200, 'POST', { decision: 'onay' });
    assert.equal((await a(creditPath)).balance, 100);
    await checkPilotFlow(apiBase, db, admin, b);
  } finally {
    for (const token of tokens) destroySession(token);
    pool.query = originalQuery;
    pool.connect = originalConnect;
    db.release(true);
  }
}

let child, api;
let stage = 'startup';
try {
  // Uygulamanın gerçek başlangıç noktası veritabanını kontrol eder ve gereken şema güncellemelerini çalıştırır.
  child = spawn(process.execPath, ['server.mjs'], {
    env: { ...process.env, PORT: port, APP_ORIGIN: '' }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let started = false;
  child.stdout.on('data', chunk => { if (chunk.toString().includes(base)) started = true; });
  child.stderr.resume();
  for (let i = 0; i < 100 && !started && child.exitCode === null; i++) await delay(200);
  assert(started, 'Application startup failed');
  stage = 'pages';
  const screens = ['account', 'archive', 'bulk', 'davet', 'firms', 'help', 'home', 'login', 'manual', 'reset', 'statistics'];
  for (const path of [
    '/', '/kvkk', '/gizlilik', '/cerezler', '/iletisim', '/robots.txt', '/api/health',
    ...screens.map((name) => `/${name}.html`),
    '/images/brand-mark.svg', '/brand-mark.svg', '/favicon.png', '/js/login.js', '/css/statistics.css', '/js/statistics.js',
  ]) {
    assert.equal((await fetch(base + path)).status, 200, path);
  }
  for (const path of ['/layout.html', '/kvkk.html', '/pages/home.html']) {
    assert.equal((await fetch(base + path)).status, 404, path);
  }
  const asset = await fetch(base + '/vendor/lucide.js');
  const etag = asset.headers.get('etag');
  assert(etag, 'Static assets must have a cache validator');
  await asset.arrayBuffer();
  assert.equal((await fetch(base + '/vendor/lucide.js', { headers: { 'If-None-Match': etag } })).status, 304);

  stage = 'write-permissions';
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Kalıcı satırları veya kimlik dizilerini değiştirmeden yazma izinlerini doğrula.
    for (const table of ['kullanici', 'firma', 'fatura']) {
      const { rows } = await client.query("SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name=$1 AND is_identity='NO' AND is_generated='NEVER' ORDER BY ordinal_position LIMIT 1", [table]);
      const column = '"' + rows[0].column_name.replaceAll('"', '""') + '"';
      await client.query(`UPDATE ${table} SET ${column} = ${column} WHERE false`);
    }
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }

  // Oturum gerektiren API yollarını mevcut bir kullanıcı ve gerçek veritabanıyla dene.
  // Yalnızca test sürecinde açılan oturum, kullanıcının parolasını ve işlem geçmişini korur.
  stage = 'authenticated-reads';
  const user = (await pool.query("SELECT id, rol_id FROM kullanici ORDER BY (rol_id = 'firma_yoneticisi') DESC, id LIMIT 1")).rows[0];
  assert(user, 'Existing user required');
  const session = createSession(user, false);
  api = createServer((req, res) => {
    handleApi(req, res, new URL(req.url, base)).catch(() => { res.statusCode = 500; res.end(); });
  });
  api.listen(0, '127.0.0.1');
  await once(api, 'listening');
  const apiBase = `http://127.0.0.1:${api.address().port}`;
  process.env.PORT = String(api.address().port);
  process.env.APP_ORIGIN = '';
  const invoiceUser = user.rol_id === 'firma_yoneticisi';
  const paths = ['/api/oturum', '/api/kontor', '/api/kontor?detay=1'];
  if (invoiceUser) paths.push('/api/firmalar', '/api/faturalar');
  else paths.push('/api/yonetim/ozet');
  for (const path of paths) {
    const response = await fetch(apiBase + path, { headers: { Cookie: `hf_session=${session.token}` } });
    assert.equal(response.status, 200, path);
    const payload = await response.json();
    if (path.startsWith('/api/kontor')) assert(Number.isSafeInteger(payload.balance));
    if (path.endsWith('detay=1')) assert(payload.packages.length > 0);
  }
  const cookie = { Cookie: `hf_session=${session.token}` };
  const compactPath = '/api/faturalar/toplu-kontrol';
  assert.equal((await fetch(apiBase + compactPath)).status, 401);
  if (invoiceUser) {
    const fullResponse = await fetch(apiBase + '/api/faturalar', { headers: cookie });
    const { invoices } = await fullResponse.json();
    const compactResponse = await fetch(apiBase + compactPath, { headers: cookie });
    assert.equal(compactResponse.status, 200);
    assert.equal(compactResponse.headers.get('cache-control'), 'no-store');
    const { invoices: compact } = await compactResponse.json();
    const columns = ['issuerKey', 'issueDate', 'customerType', 'title', 'firstName', 'lastName', 'taxId', 'plate', 'total', 'localNo', 'sourceType'];
    const original = new Map(invoices.map((invoice) => [invoice.localNo, invoice]));
    assert.equal(compact.length, invoices.length);
    for (const row of compact) {
      const source = original.get(row.localNo);
      assert.deepEqual(row, Object.fromEntries(columns.map((key) => [key, source[key]])));
    }
    if (invoices.length) {
      const response = await fetch(apiBase + `/api/faturalar/${invoices[0].id}`, { headers: cookie });
      assert.equal(response.status, 200);
      assert.deepEqual((await response.json()).invoice, invoices[0]);
    }
  } else {
    assert.equal((await fetch(apiBase + compactPath, { headers: cookie })).status, 403);
  }
  stage = 'firm-isolation-and-pilot';
  await checkFirmIsolation(apiBase);
  console.log(JSON.stringify({ startup: true, pages: true, authenticatedReads: true, writePermissions: true, firmIsolation: true, creditFlow: true, pilotFlow: true, persistedTestChanges: false }));
} catch (error) {
  console.error(JSON.stringify({ failedStage: stage, name: error.name, code: error.code, status: error.statusCode,
    source: error.stack?.split('\n').slice(1, 4), ...(error.code === 'ERR_ASSERTION' ? { assertion: error.message } : {}) }));
  process.exitCode = 1;
} finally {
  if (api) { api.closeAllConnections(); await new Promise(resolve => api.close(resolve)); }
  if (child && child.exitCode === null) { child.kill(); await once(child, 'exit'); }
  await pool.end();
}
