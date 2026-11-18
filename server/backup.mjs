import { spawn } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { query } from "./db.mjs";
import { createNotification } from "./notifications.mjs";

function httpError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

export function presentBackup(row) {
  if (!row) return null;
  return {
    startedAt: row.basladi_at,
    finishedAt: row.bitti_at,
    status: row.durum,
    summary: row.ozet || "",
  };
}

export async function latestBackup() {
  const result = await query(`
    SELECT basladi_at, bitti_at, durum, ozet
    FROM yedek_kaydi
    ORDER BY basladi_at DESC, id DESC
    LIMIT 1
  `);
  return presentBackup(result.rows[0]);
}

function safeDumpError(error) {
  if (error?.code === "ENOENT") return "pg_dump bulunamadı.";
  const text = String(error?.message || "");
  if (/ENOENT|not found|bulunamad/i.test(text)) return "pg_dump bulunamadı.";
  return "Yedek alınamadı.";
}

async function createBackupNotification(user, tur, baslik, mesaj) {
  try {
    await createNotification({
      userId: user.id,
      tur,
      baslik,
      mesaj,
      baglanti: "home.html",
    });
  } catch (error) {
    console.error("Yedek bildirimi oluşturulamadı.", error);
  }
}

function connectionEnv(databaseUrl) {
  const url = new URL(databaseUrl);
  return {
    PGHOST: url.hostname,
    PGPORT: url.port || "5432",
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGDATABASE: decodeURIComponent(url.pathname.replace(/^\//, "").split("?")[0]),
  };
}

function resolvePgDump() {
  if (process.platform !== "win32") return "pg_dump";
  const roots = [process.env.ProgramFiles, process.env["ProgramFiles(x86)"]]
    .filter(Boolean)
    .map((root) => join(root, "PostgreSQL"));
  const found = [];
  for (const root of roots) {
    if (!existsSync(root)) continue;
    for (const version of readdirSync(root)) {
      const candidate = join(root, version, "bin", "pg_dump.exe");
      if (existsSync(candidate)) found.push(candidate);
    }
  }
  found.sort();
  return found.at(-1) || "pg_dump";
}

function runDump(filePath) {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) return Promise.reject(new Error("Yedek alınamadı."));
  let extra;
  try {
    extra = connectionEnv(databaseUrl);
  } catch {
    return Promise.reject(new Error("Yedek alınamadı."));
  }
  return new Promise((resolvePromise, reject) => {
    const child = spawn(resolvePgDump(), ["--format=custom", "--file", filePath, "--no-password"], {
      env: { ...process.env, ...extra },
      windowsHide: true,
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolvePromise();
      else reject(new Error("Yedek alınamadı."));
    });
  });
}

export async function createBackup(user) {
  if (user?.roleCode !== "sistem_yoneticisi") {
    throw httpError(403, "Yedek almak yalnız sistem yöneticisine açıktır.");
  }
  const inserted = await query(`
    INSERT INTO yedek_kaydi (durum, baslatan_kullanici_id)
    VALUES ('suruyor', $1)
    RETURNING id
  `, [user.id]);
  const id = inserted.rows[0].id;
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const directory = resolve(process.cwd(), "backups");
  const filePath = resolve(directory, `hizlifatura-${stamp}.dump`);
  try {
    await mkdir(directory, { recursive: true });
    await runDump(filePath);
    await query(`
      UPDATE yedek_kaydi
      SET bitti_at = now(), durum = 'basarili', ozet = $2
      WHERE id = $1
    `, [id, "Yedek alındı."]);
    await createBackupNotification(user, "basari", "Yedek alındı", "Veritabanı yedeği başarıyla oluşturuldu.");
  } catch (error) {
    const summary = safeDumpError(error);
    await query(`
      UPDATE yedek_kaydi
      SET bitti_at = now(), durum = 'basarisiz', ozet = $2
      WHERE id = $1
    `, [id, summary]);
    await createBackupNotification(user, "hata", "Yedek alınamadı", summary);
    throw httpError(500, summary);
  }
  const result = await query(`
    SELECT basladi_at, bitti_at, durum, ozet
    FROM yedek_kaydi
    WHERE id = $1
  `, [id]);
  return presentBackup(result.rows[0]);
}
