// PostgreSQL komut satırı araçları için bağlantı ortamını ve araç yolunu hazırlar.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export function connectionEnv(databaseUrl) {
  const url = new URL(databaseUrl);
  return {
    PGHOST: url.hostname,
    PGPORT: url.port || '5432',
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
    PGSSLMODE: url.searchParams.get('sslmode') || 'prefer',
    PGCHANNELBINDING: url.searchParams.get('channel_binding') || 'prefer',
    ...(url.searchParams.get('sslrootcert') ? { PGSSLROOTCERT: url.searchParams.get('sslrootcert') }
      : url.searchParams.get('sslmode') === 'verify-full' ? { PGSSLROOTCERT: 'system' } : {}),
    PGCONNECT_TIMEOUT: '20',
  };
}

export function resolvePgTool(tool) {
  if (process.platform !== 'win32') return tool;
  const found = [];
  for (const base of [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean)) {
    const root = join(base, 'PostgreSQL');
    if (!existsSync(root)) continue;
    for (const version of readdirSync(root)) {
      const path = join(root, version, 'bin', `${tool}.exe`);
      if (existsSync(path)) found.push({ version, path });
    }
  }
  found.sort((a, b) => a.version.localeCompare(b.version, undefined, { numeric: true }));
  return found.at(-1)?.path || tool;
}
