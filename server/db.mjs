// PostgreSQL bağlantı havuzunu, parametreli sorguları ve veritabanı işlemlerini sağlar.
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import pg from "pg";

const envPath = resolve(process.cwd(), ".env");
if (existsSync(envPath) && typeof process.loadEnvFile === "function") {
  process.loadEnvFile(envPath);
}

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error("DATABASE_URL tanımlı değil. Bağlantı dizesini .env dosyasına yazın.");
}

export const pool = new pg.Pool({ connectionString, idleTimeoutMillis: 60_000 });

// Sorgu metni ile kullanıcıdan gelen değerleri ayrı parametreler olarak sürücüye iletir.
export function query(text, params = []) {
  return pool.query(text, params);
}

// İşlemleri tek bağlantıda tamamlar. Hata oluşursa değişiklikleri geri alır.
export async function withTransaction(work) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
