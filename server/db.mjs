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

export function query(text, params = []) {
  return pool.query(text, params);
}
