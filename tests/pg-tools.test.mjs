// PostgreSQL araçları için bağlantı bilgilerinin hazırlanmasını sınar.
import test from 'node:test';
import assert from 'node:assert/strict';
import { connectionEnv } from '../server/pg-tools.mjs';

test('Neon backup keeps TLS and channel binding without credentials in arguments', () => {
  const env = connectionEnv('postgresql://test:p%40ss@ep-example.neon.tech/neondb?sslmode=verify-full&channel_binding=require');
  assert.equal(env.PGPASSWORD, 'p@ss');
  assert.equal(env.PGDATABASE, 'neondb');
  assert.equal(env.PGSSLMODE, 'verify-full');
  assert.equal(env.PGCHANNELBINDING, 'require');
  assert.equal(env.PGSSLROOTCERT, 'system');
  assert.equal(env.PGHOST, 'ep-example.neon.tech');
});

test('local database backup still works without requiring TLS', () => {
  const env = connectionEnv('postgresql://postgres@127.0.0.1:5432/hizlifatura');
  assert.equal(env.PGSSLMODE, 'prefer');
  assert.equal(env.PGPORT, '5432');
  assert.equal(env.PGDATABASE, 'hizlifatura');
});
