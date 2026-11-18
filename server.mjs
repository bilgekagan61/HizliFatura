import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { ensureProfileColumn, seedBootstrapUsers } from "./server/accounts.mjs";
import { handleApi } from "./server/api.mjs";
import { pool } from "./server/db.mjs";
import { securityHeaders } from "./server/http.mjs";
import { ensureAppSchema } from "./server/schema.mjs";

const host = "127.0.0.1";
const port = Number(process.env.PORT || 8787);
const publicRoot = resolve(process.cwd(), "public");
const extraFiles = new Map([
  ["/sheet-mapper.mjs", resolve(process.cwd(), "server", "sheet-mapper.mjs")],
  ["/vendor/html2pdf.js", resolve(process.cwd(), "node_modules", "html2pdf.js", "dist", "html2pdf.bundle.min.js")],
  ["/vendor/lucide.js", resolve(process.cwd(), "node_modules", "lucide", "dist", "umd", "lucide.min.js")],
  ["/statistics.html", resolve(publicRoot, "statistics.html")],
  ["/css/statistics.css", resolve(publicRoot, "css", "statistics.css")],
  ["/js/statistics.js", resolve(publicRoot, "js", "statistics.js")],
]);

const mimeTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
};

function fileForRequest(pathname) {
  if (extraFiles.has(pathname)) return extraFiles.get(pathname);
  let decoded = pathname;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return "";
  }
  if (decoded.includes("\0")) return "";
  const filePath = resolve(publicRoot, `.${decoded}`);
  if (filePath !== publicRoot && !filePath.startsWith(`${publicRoot}${sep}`)) return "";
  return filePath;
}

async function serveStatic(pathname, response) {
  const filePath = fileForRequest(pathname);
  if (!filePath) {
    response.writeHead(404, securityHeaders("text/plain; charset=utf-8"));
    response.end("Bulunamadı.");
    return;
  }
  try {
    const content = await readFile(filePath);
    response.writeHead(200, securityHeaders(mimeTypes[extname(filePath)] || "application/octet-stream"));
    response.end(content);
  } catch {
    response.writeHead(404, securityHeaders("text/plain; charset=utf-8"));
    response.end("Bulunamadı.");
  }
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url || "/", `http://${host}:${port}`);
  if (await handleApi(request, response, url)) return;
  const pathname = url.pathname === "/" ? "/login.html" : url.pathname;
  await serveStatic(pathname, response);
});

await pool.query("SELECT 1");
const seeded = await seedBootstrapUsers();
if (seeded) console.log("İlk yönetici hesapları oluşturuldu.");
await ensureProfileColumn();
await ensureAppSchema();

server.listen(port, host, () => {
  console.log(`HızlıFatura http://${host}:${port} adresinde çalışıyor.`);
});
