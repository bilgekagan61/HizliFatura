// İstatistik tarih filtrelerinin ve Türkiye saat diliminin doğruluğunu sınar.
import test from 'node:test';
import assert from 'node:assert/strict';
import { statisticsDateError, statisticsToday } from '../public/js/statistics-dates.js';
import { invoiceStatistics } from '../server/records.mjs';
import { pool } from '../server/db.mjs';

test('istatistiklerde gün Türkiye saatiyle gece yarısında değişir', () => {
  assert.equal(statisticsToday(new Date('2026-12-13T20:59:59Z')), '2026-12-13');
  assert.equal(statisticsToday(new Date('2026-12-13T21:00:00Z')), '2026-12-14');
});

test('bugün dahil geçmiş tarihler kabul edilir, yarın ve hatalı tarihler reddedilir', () => {
  const today = '2026-12-14';
  assert.equal(statisticsDateError(today, today, today), '');
  assert.equal(statisticsDateError('', '2024-02-29', today), '');
  assert.equal(statisticsDateError('', '2026-12-15', today), 'Bitiş tarihi bugünden sonra olamaz.');
  assert.match(statisticsDateError(today, '2026-12-13', today), /Başlangıç tarihi/);
  assert.match(statisticsDateError('', '2026-02-29', today), /Geçerli/);
});

test('sunucu geçersiz aralıklar için sorgu çalıştırmaz ve boş bitişi bugüne ayarlar', async t => {
  const query = t.mock.method(pool, 'query', async () => ({ rows: [] }));
  const load = params => invoiceStatistics({ id: '1' }, new URL('http://localhost/api/istatistik?gorunum=firma&' + params));
  for (const params of ['bitis=9999-12-31', 'baslangic=9999-12-31', 'bitis=2024-02-31',
    'baslangic=2024-06-03&bitis=2024-06-01']) {
    await assert.rejects(load(params), { statusCode: 400 });
  }
  assert.equal(query.mock.callCount(), 0);
  assert.equal((await load('baslangic=2024-01-01')).end, statisticsToday());
  assert.equal((await load('bitis=2024-05-20')).start, '2024-05-01');
  assert.equal(query.mock.callCount(), 2);
});
