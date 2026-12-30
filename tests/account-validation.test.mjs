// Ad, e-posta ve parola doğrulama kurallarını geçerli ve hatalı girdilerle sınar.
import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanEmail, cleanName, emailError, nameError, newPasswordError } from '../public/js/account-validation.js';
import { changePassword, createCustomerAccount, manageCustomerAccount, updateDisplayName } from '../server/accounts.mjs';
import { acceptPilotInvite, createPilotApplication } from '../server/pilot.mjs';
import { setInitialPassword } from '../server/password-recovery.mjs';
import { pool } from '../server/db.mjs';

test('ad ve firma uzunlukları boşluklar temizlendikten sonra kontrol edilir', () => {
  assert.equal(cleanName('  Elif   Kara  '), 'Elif Kara');
  for (const value of ['   ', ' A ', '\t\n', null]) assert.ok(nameError(value));
  for (const [firm, max] of [[false, 120], [true, 160]]) {
    assert.equal(nameError('AB', firm), '');
    assert.equal(nameError('A'.repeat(max), firm), '');
    assert.ok(nameError('A'.repeat(max + 1), firm));
  }
});

test('e-posta biçimi ve uzunluğu denetlenir', () => {
  assert.equal(cleanEmail('  Elif+1@EXAMPLE.COM '), 'elif+1@example.com');
  assert.equal(emailError('Elif+1@example.com.tr'), '');
  assert.equal(emailError('elif@hizlifatura.local'), '');
  const address = 'a@' + ['a'.repeat(63), 'b'.repeat(63), 'c'.repeat(63), 'd'.repeat(60)].join('.');
  assert.equal(emailError(address), '');
  for (const value of [address + 'a', 'a@b', 'a@.com', 'a@@b.com', 'a@-b.com', 'a b@c.com', 'a@b..com', '']) {
    assert.ok(emailError(value));
  }
});

test('yeni parolalarda yalnızca boşluk kullanılamaz, anlamlı boşluklar korunur', () => {
  for (const value of ['1234567', ' '.repeat(8), '\t'.repeat(10), 'a'.repeat(1025), null]) {
    assert.ok(newPasswordError(value));
  }
  assert.equal(newPasswordError(' abcdef '), '');
  assert.equal(newPasswordError('a'.repeat(1024)), '');
});

test('geçersiz hesap ve başvuru verileri veritabanına ulaşmaz', async t => {
  const query = t.mock.method(pool, 'query', () => assert.fail('Beklenmeyen sorgu'));
  const connect = t.mock.method(pool, 'connect', () => assert.fail('Beklenmeyen bağlantı'));
  const admin = { id: '1', roleCode: 'sistem_yoneticisi' };
  const token = 'a'.repeat(43);
  const blank = ' '.repeat(8);
  const invalid = { statusCode: 400 };
  await assert.rejects(updateDisplayName('1', blank), invalid);
  await assert.rejects(createCustomerAccount(admin, { name: blank, email: 'a@b.com' }), invalid);
  await assert.rejects(createPilotApplication({ name: 'Elif', firm: blank, email: 'a@b.com' }), invalid);
  await assert.rejects(manageCustomerAccount(admin, '2', 'password', { newPassword: blank }), invalid);
  await assert.rejects(changePassword('1', 'password', blank), invalid);
  await assert.rejects(setInitialPassword(token, blank), invalid);
  await assert.rejects(acceptPilotInvite(token, blank), invalid);
  assert.equal(query.mock.callCount() + connect.mock.callCount(), 0);
});
