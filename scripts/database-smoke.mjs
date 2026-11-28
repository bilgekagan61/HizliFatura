import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { pool } from '../server/db.mjs';
import { createSession } from '../server/accounts.mjs';
import { handleApi } from '../server/api.mjs';

const port = '18787';
const base = `http://127.0.0.1:${port}`;
let child, api;
let stage = 'startup';
try {
  // The real entry point checks the database and runs startup schema updates.
  child = spawn(process.execPath, ['server.mjs'], {
    env: { ...process.env, PORT: port, APP_ORIGIN: '' }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let started = false;
  child.stdout.on('data', chunk => { if (chunk.toString().includes(base)) started = true; });
  child.stderr.resume();
  for (let i = 0; i < 100 && !started && child.exitCode === null; i++) await delay(200);
  assert(started, 'Application startup failed');
  stage = 'pages';
  for (const path of ['/', '/api/health', '/js/login.js', '/statistics.html', '/css/statistics.css', '/js/statistics.js']) {
    assert.equal((await fetch(base + path)).status, 200, path);
  }

  stage = 'write-permissions';
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Validate write permissions without changing rows or advancing sequences.
    for (const table of ['kullanici', 'firma', 'fatura']) {
      const { rows } = await client.query("SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name=$1 AND is_identity='NO' AND is_generated='NEVER' ORDER BY ordinal_position LIMIT 1", [table]);
      const column = '"' + rows[0].column_name.replaceAll('"', '""') + '"';
      await client.query(`UPDATE ${table} SET ${column} = ${column} WHERE false`);
    }
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }

  // Exercise authenticated routes with a real existing user and real database.
  // A process-local test session avoids changing the user's password or audit data.
  stage = 'authenticated-reads';
  const user = (await pool.query('SELECT id FROM kullanici ORDER BY id LIMIT 1')).rows[0];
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
  for (const path of ['/api/oturum', '/api/firmalar', '/api/faturalar', '/api/kontor', '/api/kontor?detay=1']) {
    const response = await fetch(apiBase + path, { headers: { Cookie: `hf_session=${session.token}` } });
    assert.equal(response.status, 200, path);
    const payload = await response.json();
    if (path.startsWith('/api/kontor')) assert(Number.isSafeInteger(payload.balance));
    if (path.endsWith('detay=1')) assert(payload.packages.length > 0);
  }
  console.log(JSON.stringify({ startup: true, pages: true, authenticatedReads: true, writePermissions: true, persistedTestChanges: false }));
} catch (error) {
  console.error(JSON.stringify({ failedStage: stage, code: error.code, actualStatus: error.actual }));
  process.exitCode = 1;
} finally {
  if (api) { api.closeAllConnections(); await new Promise(resolve => api.close(resolve)); }
  if (child && child.exitCode === null) { child.kill(); await once(child, 'exit'); }
  await pool.end();
}
