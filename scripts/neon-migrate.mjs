// Veritabanı taşıma sürecinde şema, veri ve kimlik dizilerini karşılaştırır.
// Bağlantı bilgileri Git dışında tutulan dosyalardan okunur ve komut satırı argümanı olarak verilmez.
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, constants } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { parseEnv } from 'node:util';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import pg from 'pg';
import { connectionEnv, resolvePgTool } from '../server/pg-tools.mjs';

const quote = value => '"' + value.replaceAll('"', '""') + '"';
const hash = value => createHash('sha256').update(value).digest('hex');
const envPath = resolve('.env');
const localEnv = parseEnv(readFileSync(envPath, 'utf8'));
const clients = [];
class MigrationError extends Error {}
function assert(ok, message) { if (!ok) throw new MigrationError(message); }
async function connect(connectionString) {
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 20000 });
  clients.push(client);
  await client.connect();
  await client.query("SET TIME ZONE 'UTC'");
  return client;
}
function run(tool, args, url) {
  const result = spawnSync(resolvePgTool(tool), args, {
    env: { ...process.env, ...connectionEnv(url) }, windowsHide: true,
    encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
  });
  // Bağlantı bilgileri veya veri içerebileceğinden sunucu tanılama çıktısını yazdırma.
  assert(result.status === 0, `${tool} başarısız; gizli ayrıntılar çıktıya yazılmadı.`);
  return result.stdout;
}
// Kaynak ve hedef veritabanlarının tablo, veri ve sıra bilgilerini karşılaştırmak için envanter çıkarır.
async function inventory(client) {
  const tables = (await client.query("SELECT schemaname, tablename FROM pg_tables WHERE schemaname NOT IN ('pg_catalog','information_schema') ORDER BY 1,2")).rows;
  const result = [];
  for (const { schemaname, tablename } of tables) {
    const rows = (await client.query(`SELECT row_to_json(t)::text AS value FROM ${quote(schemaname)}.${quote(tablename)} t`)).rows.map(r => r.value).sort();
    result.push({ schema: schemaname, table: tablename, count: rows.length, sha256: hash(JSON.stringify(rows)) });
  }
  const sequences = [];
  for (const row of (await client.query("SELECT schemaname AS sequence_schema, sequencename AS sequence_name FROM pg_sequences WHERE schemaname NOT IN ('pg_catalog','information_schema') ORDER BY 1,2")).rows) {
    const state = (await client.query(`SELECT last_value::text, is_called FROM ${quote(row.sequence_schema)}.${quote(row.sequence_name)}`)).rows[0];
    sequences.push({ ...row, ...state });
  }
  // pg_sequences, information_schema görünümünde yer almayan kimlik dizilerini de içerir.
  const identity = (await client.query("SELECT schemaname, sequencename, last_value::text FROM pg_sequences WHERE schemaname NOT IN ('pg_catalog','information_schema') ORDER BY 1,2")).rows;
  return { tables: result, sequences, identity };
}

try {
  const mode = process.argv[2];
  assert(['backup', 'restore'].includes(mode), 'Kullanım: node scripts/neon-migrate.mjs backup | restore backups/<yedek>.dump');
  if (mode === 'backup') {
    const url = new URL(localEnv.DATABASE_URL);
    assert(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname), 'Kaynak yerel PostgreSQL olmalı.');
    const client = await connect(localEnv.DATABASE_URL);
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const snapshot = (await client.query('SELECT pg_export_snapshot() AS snapshot')).rows[0].snapshot;
    const version = (await client.query('SHOW server_version_num')).rows[0].server_version_num;
    mkdirSync('backups', { recursive: true });
    const path = resolve('backups', `pre-neon-${new Date().toISOString().replace(/[:.]/g, '-')}.dump`);
    run('pg_dump', ['--format=custom', '--no-password', '--snapshot', snapshot, '--file', path], localEnv.DATABASE_URL);
    const contents = await inventory(client);
    await client.query('COMMIT');
    run('pg_restore', ['--list', path], localEnv.DATABASE_URL);
    copyFileSync(envPath, `${path}.env.local`, constants.COPYFILE_EXCL);
    writeFileSync(`${path}.json`, JSON.stringify({ version, sha256: hash(readFileSync(path)), ...contents }, null, 2), { flag: 'wx' });
    console.log(JSON.stringify({ backup: path, tables: contents.tables.map(({ table, count }) => ({ table, count })), archiveVerified: true }));
  } else {
    const path = resolve(process.argv[3] || '');
    const manifest = JSON.parse(readFileSync(`${path}.json`, 'utf8'));
    assert(hash(readFileSync(path)) === manifest.sha256, 'Yedek özeti eşleşmiyor.');
    const target = parseEnv(readFileSync('.env.neon', 'utf8')).NEON_DATABASE_URL;
    const url = new URL(target);
    assert(url.hostname.endsWith('.neon.tech') && !url.hostname.includes('-pooler.'), 'Doğrudan Neon bağlantısı gerekli.');
    assert(['require', 'verify-full'].includes(url.searchParams.get('sslmode')), 'Neon TLS bağlantısı gerekli.');
    const client = await connect(target);
    const version = (await client.query('SHOW server_version_num')).rows[0].server_version_num;
    assert(Math.floor(Number(version) / 10000) >= Math.floor(Number(manifest.version) / 10000), 'Hedef PostgreSQL sürümü kaynak sürümden eski.');
    const objects = await client.query("SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%' AND c.relkind IN ('r','p','v','m','S','f') LIMIT 1");
    assert(objects.rowCount === 0, 'Hedef boş değil; mevcut verilere dokunulmadı.');
    run('pg_restore', ['--no-password', '--no-owner', '--no-privileges', '--exit-on-error', '--single-transaction', '--dbname', decodeURIComponent(url.pathname.slice(1)), path], target);
    const actual = await inventory(client);
    for (const key of ['tables', 'sequences', 'identity']) assert(JSON.stringify(actual[key]) === JSON.stringify(manifest[key]), `Aktarım doğrulaması başarısız: ${key}; .env değiştirilmedi.`);
    const sourceUrl = parseEnv(readFileSync(`${path}.env.local`, 'utf8')).DATABASE_URL;
    const source = await connect(sourceUrl);
    const currentSource = await inventory(source);
    assert(JSON.stringify(currentSource) === JSON.stringify(actual), 'Yerel veriler yedekten sonra değişti; .env değiştirilmedi. Yeni yedek ve boş hedef ile tekrar taşıyın.');
    const currentEnv = readFileSync(envPath, 'utf8');
    copyFileSync(envPath, join(dirname(path), 'before-neon-switch.env'), constants.COPYFILE_EXCL);
    assert(/^DATABASE_URL=.*$/m.test(currentEnv), '.env DATABASE_URL satırı bulunamadı.');
    writeFileSync(envPath, currentEnv.replace(/^DATABASE_URL=.*$/m, () => `DATABASE_URL=${JSON.stringify(target)}`));
    writeFileSync(`${path}.verified.json`, JSON.stringify({ verifiedAt: new Date().toISOString(), ...actual }, null, 2));
    console.log(JSON.stringify({ restored: true, tableCount: actual.tables.length, rowsAndSequencesMatch: true, localDatabasePreserved: true, connectionUpdated: true }));
  }
} catch (error) {
  console.error(error instanceof MigrationError ? error.message : `İşlem tamamlanamadı (${error.code || error.name}); bağlantı bilgileri gizlendi.`);
  process.exitCode = 1;
} finally {
  await Promise.allSettled(clients.map(client => client.end()));
}
