// HTTP sunucusunu başlatır, istekleri API veya sayfa dosyalarına yönlendirir.
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { ensureProfileColumn, initializeAccounts } from "./server/accounts.mjs";
import { handleApi } from "./server/api.mjs";
import { pool } from "./server/db.mjs";
import { securityHeaders, sendJson } from "./server/http.mjs";
import { allowedOrigins } from './server/security.mjs';
import { ensureAppSchema } from "./server/schema.mjs";
import { servePublicSite, validatePublicSiteConfig } from "./server/public-site.mjs";

const host = process.env.APP_HOST || "127.0.0.1";
const port = Number(process.env.PORT || 8787);
const projectRoot = import.meta.dirname;
const publicRoot = resolve(projectRoot, "public");
const pagesRoot = resolve(projectRoot, "pages");
const appPages = new Set(["account", "archive", "bulk", "davet", "firms", "help", "home", "login", "manual", "reset", "statistics"]
  .map((name) => `/${name}.html`));
const brandMark = resolve(publicRoot, "images", "brand-mark.svg");
const extraFiles = new Map([
  ["/brand-mark.svg", brandMark],
  ["/favicon.png", brandMark],
  ["/sheet-mapper.mjs", resolve(projectRoot, "server", "sheet-mapper.mjs")],
  ["/vendor/html2pdf.js", resolve(projectRoot, "node_modules", "html2pdf.js", "dist", "html2pdf.bundle.min.js")],
  ["/vendor/lucide.js", resolve(projectRoot, "node_modules", "lucide", "dist", "umd", "lucide.min.js")],
]);

const mimeTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

// Yalnızca izin verilen sayfa ve public klasöründeki dosyaların sunulmasını sağlar.
function fileForRequest(pathname) {
  if (extraFiles.has(pathname)) return extraFiles.get(pathname);
  let decoded = pathname;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return "";
  }
  if (decoded.includes("\0")) return "";
  if (appPages.has(decoded)) return resolve(pagesRoot, decoded.slice(1));
  const filePath = resolve(publicRoot, `.${decoded}`);
  if (filePath !== publicRoot && !filePath.startsWith(`${publicRoot}${sep}`)) return "";
  return filePath;
}

// Dosya türünü ve ETag değerini belirleyerek tarayıcıya uygun HTTP yanıtını gönderir.
async function serveStatic(pathname, request, response) {
  const filePath = fileForRequest(pathname);
  if (!filePath) {
    response.writeHead(404, securityHeaders("text/plain; charset=utf-8"));
    response.end("Bulunamadı.");
    return;
  }
  try {
    const metadata = await stat(filePath);
    if (!metadata.isFile()) throw new Error("Not a file");
    const etag = `W/"${metadata.size}-${metadata.mtimeMs}"`;
    const fileType = extname(filePath).toLowerCase();
    const headers = {
      ...securityHeaders(mimeTypes[fileType] || "application/octet-stream"),
      "Cache-Control": "private, no-cache",
      ETag: etag,
      ...(fileType === ".html" ? { "X-Robots-Tag": "noindex" } : {}),
    };
    const matching = String(request.headers["if-none-match"] || "").split(/\s*,\s*/);
    if (["GET", "HEAD"].includes(request.method) && (matching.includes(etag) || matching.includes("*"))) {
      response.writeHead(304, headers);
      response.end();
      return;
    }
    const content = request.method === "HEAD" ? undefined : await readFile(filePath);
    response.writeHead(200, headers);
    response.end(content);
  } catch {
    response.writeHead(404, securityHeaders("text/plain; charset=utf-8"));
    response.end("Bulunamadı.");
  }
}

// API yolları, herkese açık site ve statik dosyalar sırayla kontrol edilir.
const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url || "/", `http://${host}:${port}`);
    if (await handleApi(request, response, url)) return;
    if (await servePublicSite(request, response, url, pagesRoot)) return;
    await serveStatic(url.pathname, request, response);
  } catch (error) {
    console.error('İstek tamamlanamadı.', error.code || error.name);
    if (!response.headersSent) sendJson(response, error.statusCode || (error instanceof URIError ? 400 : 500), { error: 'İstek tamamlanamadı.' });
    else response.end();
  }
});

allowedOrigins();
validatePublicSiteConfig();
server.requestTimeout = 30_000;
server.headersTimeout = 10_000;

// Sunucu dinlemeye başlamadan önce veritabanı bağlantısı ve hesap kurulumu tamamlanır.
await pool.query("SELECT 1");
await ensureAppSchema();
const seeded = await initializeAccounts();
if (seeded) console.log("Sistem yöneticisi hesabı oluşturuldu.");
await ensureProfileColumn();

server.listen(port, host, () => {
  console.log(`HızlıFatura http://${host}:${port} adresinde çalışıyor.`);
});
