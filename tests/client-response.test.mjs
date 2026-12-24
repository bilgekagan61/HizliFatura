// İstemcinin eksik, hatalı veya doğrulanamayan sunucu yanıtlarına tepkisini sınar.
import test from 'node:test';
import assert from 'node:assert/strict';
import { api, requireSession } from '../public/js/common.js';

test('firma ve fatura silme işlemleri açık başarı onayı gerektirir', async t => {
  const request = t.mock.method(globalThis, 'fetch');
  for (const path of ['/api/firmalar/12', '/api/faturalar/12']) {
    for (const value of [{ error: 'Silinemedi' }, { ok: 'false' }]) {
      request.mock.mockImplementation(async () => Response.json(value));
      await assert.rejects(api(path, { method: 'DELETE' }), /doğrulanamadı/);
    }
    request.mock.mockImplementation(async () => Response.json({ ok: true }));
    assert.deepEqual(await api(path, { method: 'DELETE' }), { ok: true });
  }
});

test('düzenleme için yalnız istenen fatura kabul edilir', async t => {
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json({ invoice: { id: 15 } }));
  await assert.rejects(api('/api/faturalar/12'), /doğrulanamadı/);
  request.mock.mockImplementation(async () => Response.json({ invoice: { id: '12' } }));
  assert.equal((await api('/api/faturalar/12')).invoice.id, '12');
});

test('okunamayan yanıt ve eksik liste reddedilir, gerçek boş liste kabul edilir', async t => {
  const request = t.mock.method(globalThis, 'fetch', async () => new Response('<html>'));
  const path = '/api/faturalar?durum=hazir';
  await assert.rejects(api(path), /doğrulanamadı/);
  for (const value of [null, [], {}, { invoices: null }, { error: 'hata' }]) {
    request.mock.mockImplementation(async () => Response.json(value));
    await assert.rejects(api(path), /doğrulanamadı/);
  }
  request.mock.mockImplementation(async () => Response.json({ invoices: [] }));
  assert.deepEqual(await api(path), { invoices: [] });
  request.mock.mockImplementation(async () => Response.json({ error: 'Firma bulunamadı.' }, { status: 404 }));
  await assert.rejects(api(path), { message: 'Firma bulunamadı.', status: 404 });
});

test('fatura kaydında bağlantı koparsa yeniden göndermeden önce kontrol istenir', async t => {
  t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('offline'); });
  await assert.rejects(api('/api/faturalar', { method: 'POST' }), /Faturalar ekranını kontrol edin/);
  await assert.rejects(api('/api/faturalar/12', { method: 'PUT' }), /Faturalar ekranını kontrol edin/);
});

test('oturum kontrolünde kesinti yeniden denenebilir, yalnızca oturumsuz kullanıcı yönlendirilir', async t => {
  const redirects = [];
  let reloads = 0;
  let notice;
  globalThis.location = { replace: url => redirects.push(url), reload: () => reloads++ };
  globalThis.document = {
    querySelector: () => ({ replaceChildren(node) { notice = node; } }),
    createElement: () => ({
      setAttribute() {}, focus() {},
      append(button) { this.button = button; },
      addEventListener(name, fn) { this[name] = fn; },
    }),
  };
  t.after(() => { delete globalThis.document; delete globalThis.location; });
  const request = t.mock.method(globalThis, 'fetch');
  for (const response of [
    async () => { throw new TypeError('offline'); },
    async () => new Response('', { status: 503 }),
    async () => Response.json({ user: {} }),
    async () => new Response('html'),
  ]) {
    notice = null;
    request.mock.mockImplementation(response);
    assert.equal(await requireSession(), null);
    assert.match(notice.textContent, /Oturum kontrol edilemedi/);
    assert.deepEqual(redirects, []);
  }
  notice.button.click();
  assert.equal(reloads, 1);
  request.mock.mockImplementation(async () => Response.json({ user: null }));
  await requireSession();
  request.mock.mockImplementation(async () => new Response('', { status: 401 }));
  await requireSession();
  assert.deepEqual(redirects, ['login.html', 'login.html']);
});
