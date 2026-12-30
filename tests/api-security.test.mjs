// HTTP yöntemleri, oturum, yetki ve hatalı API isteklerine verilen yanıtları sınar.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { handleApi } from '../server/api.mjs';
import { sendJson } from '../server/http.mjs';
import { pool } from '../server/db.mjs';
import { createSession, hashPassword, verifyPassword } from '../server/accounts.mjs';

test('HTTP API security flow', async (t) => {
  const oldPort = process.env.PORT;
  const oldOrigin = process.env.APP_ORIGIN;
  delete process.env.APP_ORIGIN;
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
  const base = `http://127.0.0.1:${process.env.PORT}`;
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    if (oldPort === undefined) delete process.env.PORT; else process.env.PORT = oldPort;
    if (oldOrigin === undefined) delete process.env.APP_ORIGIN; else process.env.APP_ORIGIN = oldOrigin;
  });
  const adminHash = await hashPassword('admin-password');
  let actor = { id: '1', kullanici_adi: 'admin', rol_id: 'sistem_yoneticisi', rol_ad: 'Yönetici' };
  t.mock.method(pool, 'query', async (sql, params) => {
    if (sql.includes('WHERE kullanici.id = $1')) return { rows: [{ ...actor, id: String(params[0]) }] };
    if (sql.includes('lower(kullanici.eposta)')) return { rows: [{ ...actor, parola_ozeti: adminHash }] };
    if (sql.startsWith('SELECT parola_ozeti')) return { rows: [{ parola_ozeti: adminHash }] };
    if (sql.includes('FROM yedek_kaydi')) return { rows: [{ durum: 'basarili' }] };
    if (sql.includes('FROM bildirim')) return { rows: [] };
    if (sql.includes('JOIN kullanici k ON k.id = t.kullanici_id')) return { rows: [{ id: '17', durum: 'bekliyor', eposta: 'user@example.test' }] };
    throw new Error('unexpected database query');
  });
  const headers = { 'Content-Type': 'application/json', 'X-HF-Request': '1', Origin: base };
  const post = (path, body, extra = {}) => fetch(base + path, { method: 'POST', headers: { ...headers, ...extra }, body: JSON.stringify(body) });

  await t.test('bilinen yollar desteklenmeyen yöntemlerde 405 ve Allow başlığı döndürür', async () => {
    const session = createSession({ id: 'route-test' }, false);
    for (const [path, allowed] of [
      ['/api/oturum', 'GET, POST, DELETE'],
      ['/api/firmalar', 'GET, POST'],
      ['/api/firmalar/2', 'PUT, DELETE'],
      ['/api/hesap', 'PUT, PATCH'],
      ['/api/kullanicilar/2', 'DELETE'],
      ['/api/kullanicilar/2/parola', 'PUT'],
      ['/api/faturalar', 'GET, POST'],
      ['/api/firmalar/2/alanlar', 'PUT'],
      ['/api/faturalar/ozet', 'GET'],
      ['/api/faturalar/toplu-kontrol', 'GET'],
      ['/api/faturalar/17', 'GET, PUT, DELETE'],
      ['/api/faturalar/9223372036854775807', 'GET, PUT, DELETE'],
      ['/api/bildirimler/3/okundu', 'PATCH'],
      ['/api/destek-talepleri', 'GET, POST'],
      ['/api/destek-talepleri/3', 'GET'],
      ['/api/destek-talepleri/3/yanit', 'POST'],
      ['/api/yonetim/ozet', 'GET'],
      ['/api/kontor/gecmis', 'GET'],
      ['/api/gib/drafts', 'POST'],
    ]) {
      const response = await fetch(base + path, { method: 'OPTIONS', headers: { Cookie: `hf_session=${session.token}` } });
      assert.equal(response.status, 405, path);
      assert.equal(response.headers.get('allow'), allowed, path);
      assert.match(response.headers.get('content-type'), /^application\/json\b/i);
      assert.ok((await response.json()).error);
    }
    const missing = await fetch(base + '/api/faturalar/17/olmayan', { headers: { Cookie: `hf_session=${session.token}` } });
    assert.equal(missing.status, 404);
    assert.equal(missing.headers.get('allow'), null);
    for (const path of [
      '/api/faturalar/9223372036854775808',
      '/api/firmalar/10000000000000000000',
      '/api/firmalar/9223372036854775808/alanlar',
      '/api/bildirimler/9223372036854775808/okundu',
    ]) {
      const response = await fetch(base + path, { headers: { Cookie: `hf_session=${session.token}` } });
      assert.equal(response.status, 404, path);
      assert.equal(response.headers.get('allow'), null);
      assert.ok((await response.json()).error);
    }
  });
  await t.test('forged origins, missing headers and wrong body types are rejected', async () => {
    assert.equal((await post('/api/oturum', {}, { Origin: 'https://attacker.example' })).status, 403);
    assert.equal((await post('/api/oturum', {}, { 'X-HF-Request': '' })).status, 403);
    assert.equal((await post('/api/oturum', {}, { 'Content-Type': 'text/plain' })).status, 415);
    assert.equal((await post('/api/oturum', null)).status, 400);
  });
  await t.test('giriş hatalı e-posta biçimini reddeder', async () => {
    const response = await post('/api/oturum', { email: 'admin@example', password: 'admin-password' });
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /e-posta/);
  });
  await t.test('giriş alanlarında yanlış veri türleri oturum oluşturmaz', async () => {
    const data = { email: 'admin@example.test', password: 'admin-password' };
    for (const field of [{ email: [data.email] }, { password: [data.password] }, { remember: 'false' }]) {
      const response = await post('/api/oturum', { ...data, ...field });
      assert.equal(response.status, 400);
      assert.equal(response.headers.get('set-cookie'), null);
    }
  });
  await t.test('eski parola sıfırlama uçları kaldırıldı', async () => {
    const session = createSession({ id: '1' }, false);
    for (const path of ['/api/oturum/sifre-unuttum', '/api/oturum/sifre-sifirla', '/api/kullanicilar/sifre-sifirlama']) {
      assert.equal((await post(path, {}, { Cookie: `hf_session=${session.token}` })).status, 404);
    }
  });
  await t.test('unsupported roles cannot sign in or use an existing session', async () => {
    const previous = actor;
    const session = createSession({ id: 'unsupported' }, false);
    actor = { ...actor, rol_id: 'unknown' };
    try {
      const login = await post('/api/oturum', { email: 'admin@example.test', password: 'admin-password' });
      assert.equal(login.status, 401);
      const response = await fetch(base + '/api/hesap/oturumlar', { headers: { Cookie: `hf_session=${session.token}` } });
      assert.equal(response.status, 401);
    } finally {
      actor = previous;
    }
  });
  const manage = (id, method, body, session) => fetch(base + '/api/kullanicilar/' + id + (method === 'PUT' ? '/parola' : ''), {
    method, headers: { ...headers, ...(session ? { Cookie: 'hf_session=' + session.token } : {}) }, body: JSON.stringify(body),
  });
  await t.test('oturumsuz ve normal kullanıcılar başka hesapları yönetemez', async () => {
    const session = createSession({ id: '3' }, false);
    actor = { ...actor, rol_id: 'firma_yoneticisi' };
    try {
      for (const method of ['PUT', 'DELETE']) {
        assert.equal((await manage('2', method, {})).status, 401);
        assert.equal((await manage('2', method, {}, session)).status, 403);
      }
    } finally {
      actor = { ...actor, rol_id: 'sistem_yoneticisi' };
    }
  });
  await t.test('normal kullanıcı yönetici işlemlerine ve yedek durumuna erişemez', async () => {
    const session = createSession({ id: '1' }, false);
    const auth = { Cookie: `hf_session=${session.token}` };
    actor = { ...actor, rol_id: 'firma_yoneticisi' };
    try {
      for (const path of ['/api/yedek', '/api/kullanicilar', '/api/yonetim/basvurular', '/api/kontor/talepler', '/api/kontor/gecmis', '/api/yonetim/ozet']) {
        assert.equal((await fetch(base + path, { headers: auth })).status, 403, path);
      }
      for (const path of ['/api/yedek', '/api/kullanicilar', '/api/yonetim/basvurular/1/davet', '/api/kontor/talepler/1/karar', '/api/destek-talepleri/1/yanit']) {
        assert.equal((await post(path, { decision: 'onay' }, auth)).status, 403, path);
      }
    } finally {
      actor = { ...actor, rol_id: 'sistem_yoneticisi' };
    }
    const result = await fetch(base + '/api/yedek', { headers: auth });
    assert.equal(result.status, 200);
    assert.equal((await result.json()).backup.status, 'basarili');
    const pending = await fetch(base + '/api/kontor/talepler', { headers: auth });
    assert.equal(pending.status, 200);
    assert.deepEqual((await pending.json()).pending.map(({ id }) => id), ['17']);
  });

  await t.test('sistem yöneticisi firma ve fatura işlemlerine erişemez', async () => {
    const session = createSession({ id: 'admin-management' }, false);
    const auth = { Cookie: `hf_session=${session.token}` };
    for (const path of ['/api/firmalar', '/api/faturalar', '/api/faturalar/17', '/api/faturalar/ozet', '/api/faturalar/toplu-kontrol', '/api/istatistik']) {
      assert.equal((await fetch(base + path, { headers: auth })).status, 403, path);
    }
    for (const path of ['/api/firmalar', '/api/faturalar', '/api/gib/drafts', '/api/gib/issuance-check', '/api/kontor/talepler']) {
      assert.equal((await post(path, {}, auth)).status, 403, path);
    }
    for (const [method, path] of [['PUT', '/api/firmalar/2/alanlar'], ['PUT', '/api/faturalar/17'], ['DELETE', '/api/faturalar/17']]) {
      const response = await fetch(base + path, { method, headers: { ...headers, ...auth }, body: '{}' });
      assert.equal(response.status, 403, path);
    }
    assert.equal((await fetch(base + '/api/gib/status', { headers: auth })).status, 200);
  });
  await t.test('yönetici yalnız seçilen hesabın parolasını değiştirebilir veya onayla silebilir', async t => {
    const session = createSession({ id: '1' }, false);
    const body = { currentPassword: 'admin-password', newPassword: 'new-password' };
    const writes = [];
    t.mock.method(pool, 'connect', async () => ({
      release() {},
      async query(sql, params) {
        if (sql.includes('FOR UPDATE')) {
          assert.match(sql, /rol_id = 'firma_yoneticisi' AND silinme_zamani IS NULL/);
          return { rows: params[0] === '2' ? [{ id: '2' }] : [] };
        }
        if (sql.includes('UPDATE kullanici')) writes.push({ sql, params });
        return { rows: [] };
      },
    }));
    assert.equal((await manage('1', 'DELETE', { ...body, confirmDelete: true }, session)).status, 403);
    assert.equal((await manage('2', 'PUT', { ...body, currentPassword: 'wrong' }, session)).status, 403);
    assert.equal((await manage('2', 'DELETE', body, session)).status, 400);
    assert.equal((await manage('2', 'PUT', { ...body, newPassword: 'short' }, session)).status, 400);
    assert.equal((await manage('99', 'DELETE', { ...body, confirmDelete: true }, session)).status, 404);
    assert.equal(writes.length, 0);
    for (const method of ['PUT', 'DELETE']) {
      const target = createSession({ id: '2' }, true);
      const response = await manage('2', method, { ...body, confirmDelete: true }, session);
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { ok: true });
      const current = await fetch(base + '/api/oturum', { headers: { Cookie: 'hf_session=' + target.token } });
      assert.equal((await current.json()).user, null);
    }
    assert.deepEqual(writes.map(w => w.params[0]), ['2', '2']);
    assert.ok(await verifyPassword(body.newPassword, writes[0].params[1]));
    assert.match(writes[0].sql, /sifre_sifirlama_jetonu = NULL/);
    assert.match(writes[1].sql, /silinme_zamani = now\(\)/);
    assert.match(writes[1].sql, /eposta = NULL/);
  });

  await t.test('active session API requires authentication and isolates users', async () => {
    assert.equal((await fetch(base + '/api/hesap/oturumlar')).status, 401);
    const own = createSession({ id: '90' }, false, { ipAddress: '192.0.2.90' });
    const other = createSession({ id: '91' }, false, { ipAddress: '192.0.2.91' });
    // Sorgu parametresi ile başka bir kullanıcının oturumları getirilememelidir.
    const response = await fetch(base + '/api/hesap/oturumlar?userId=91', { headers: { Cookie: `hf_session=${own.token}` } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const payload = await response.json();
    assert.equal(payload.sessions.length, 1);
    assert.equal(payload.sessions[0].ipAddress, '192.0.2.90');
    assert.equal(payload.sessions[0].current, true);
    assert.ok(!JSON.stringify(payload).includes(own.token));
    const others = await fetch(base + '/api/hesap/oturumlar', { headers: { Cookie: `hf_session=${other.token}` } });
    assert.equal((await others.json()).sessions[0].ipAddress, '192.0.2.91');
  });

  await t.test('arka planda bildirim okumak oturumun boşta kalma süresini uzatmaz', async (t) => {
    let timestamp = Date.now();
    t.mock.method(Date, 'now', () => timestamp);
    const { token } = createSession({ id: 'passive-notifications' }, true);
    const headers = { Cookie: `hf_session=${token}` };
    timestamp += 29 * 60_000;
    assert.equal((await fetch(base + '/api/bildirimler?arkaPlan=1', { headers })).status, 200);
    timestamp += 60_000;
    assert.equal((await fetch(base + '/api/bildirimler?arkaPlan=1', { headers })).status, 401);
  });

  await t.test('login records browser metadata and logout removes that session', async () => {
    const login = await post('/api/oturum', { email: 'admin@example.test', password: 'admin-password' }, {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0 Safari/537.36',
      'X-Forwarded-For': 'attacker-controlled-address',
    });
    assert.equal(login.status, 200);
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const getSessions = () => fetch(base + '/api/hesap/oturumlar', { headers: { Cookie: cookie } });
    const payload = await (await getSessions()).json();
    assert.equal(payload.sessions[0].device, 'Chrome · Windows');
    assert.equal(payload.sessions[0].ipAddress, '127.0.0.1');
    const logout = await fetch(base + '/api/oturum', { method: 'DELETE', headers: { ...headers, Cookie: cookie } });
    assert.equal(logout.status, 200);
    assert.equal((await getSessions()).status, 401);
    const repeated = await fetch(base + '/api/oturum', { method: 'DELETE', headers: { ...headers, Cookie: cookie } });
    assert.deepEqual(await repeated.json(), { ok: true });
  });

  const sessionList = async (session) => {
    const response = await fetch(base + '/api/hesap/oturumlar', { headers: { Cookie: `hf_session=${session.token}` } });
    return (await response.json()).sessions;
  };
  const removeSession = (session, path, extra = {}) => fetch(base + path, {
    method: 'DELETE', headers: { ...headers, Cookie: `hf_session=${session.token}`, ...extra },
  });

  await t.test('session revocation requires authentication and CSRF protection', async () => {
    const current = createSession({ id: 'revoke-api-owner' }, false);
    const [row] = await sessionList(current);
    const path = `/api/hesap/oturumlar/${row.id}`;
    assert.equal((await fetch(base + path, { method: 'DELETE', headers })).status, 401);
    assert.equal((await fetch(base + '/api/hesap/oturumlar', { method: 'DELETE', headers })).status, 401);
    assert.equal((await removeSession(current, path, { 'X-HF-Request': '' })).status, 403);
    assert.equal((await removeSession(current, '/api/hesap/oturumlar', { Origin: 'https://attacker.example' })).status, 403);
    assert.equal((await sessionList(current)).length, 1);
  });

  await t.test('single revocation cannot affect another user and invalidates the chosen cookie', async () => {
    const current = createSession({ id: 'single-api-owner' }, false);
    const target = createSession({ id: 'single-api-owner' }, true);
    const foreign = createSession({ id: 'single-api-foreign' }, false);
    const [foreignRow] = await sessionList(foreign);
    assert.equal((await removeSession(current, `/api/hesap/oturumlar/${foreignRow.id}`)).status, 404);
    assert.equal((await removeSession(current, `/api/hesap/oturumlar/${target.token}`)).status, 404);
    const rows = await sessionList(current);
    const targetRow = rows.find((row) => !row.current);
    const closed = await removeSession(current, `/api/hesap/oturumlar/${targetRow.id}`);
    assert.equal(closed.status, 200);
    assert.equal(closed.headers.get('set-cookie'), null);
    assert.deepEqual(await closed.json(), { ok: true, current: false });
    const revoked = await fetch(base + '/api/hesap/oturumlar', { headers: { Cookie: `hf_session=${target.token}` } });
    assert.equal(revoked.status, 401);
    assert.equal((await sessionList(current)).length, 1);
    assert.equal((await sessionList(foreign)).length, 1);
    assert.equal((await removeSession(current, `/api/hesap/oturumlar/${targetRow.id}`)).status, 404);
    const self = await removeSession(current, `/api/hesap/oturumlar/${rows.find((row) => row.current).id}`);
    assert.equal(self.status, 200);
    assert.match(self.headers.get('set-cookie'), /hf_session=;.*Max-Age=0/);
    assert.equal((await self.json()).current, true);
    assert.equal((await removeSession(current, '/api/hesap/oturumlar')).status, 401);
  });

  await t.test('bulk revocation keeps the current session and other users signed in', async () => {
    const current = createSession({ id: 'bulk-api-owner' }, false);
    const target = createSession({ id: 'bulk-api-owner' }, true);
    createSession({ id: 'bulk-api-owner' }, false);
    const foreign = createSession({ id: 'bulk-api-foreign' }, false);
    actor = { ...actor, rol_id: 'firma_yoneticisi' };
    const response = await removeSession(current, '/api/hesap/oturumlar');
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('set-cookie'), null);
    assert.deepEqual(await response.json(), { ok: true, closedCount: 2 });
    const remaining = await sessionList(current);
    assert.equal(remaining.length, 1);
    assert.equal(remaining[0].current, true);
    assert.equal((await sessionList(foreign)).length, 1);
    const revoked = await fetch(base + '/api/hesap/oturumlar', { headers: { Cookie: `hf_session=${target.token}` } });
    assert.equal(revoked.status, 401);
    const repeated = await removeSession(current, '/api/hesap/oturumlar');
    assert.deepEqual(await repeated.json(), { ok: true, closedCount: 0 });
    actor = { ...actor, rol_id: 'sistem_yoneticisi' };
  });
});
