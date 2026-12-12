// Local test server that behaves like Netlify: Edge gate -> static files or the API function.
// Data goes to ./.local-data (encrypted). Uses plain http, so cookies drop their "Secure" flag.
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
process.env.SV_LOCAL_DIR ||= path.join(root, ".local-data");
process.env.SV_INSECURE_DEV = "1";
process.env.SV_DATA_KEY ||= crypto.createHash("sha256").update("local-dev-only").digest("base64");
process.env.SV_SESSION_SECRET ||= "local-dev-session-secret-0123456789abcdef";
process.env.SV_DOOR_SECRET ||= "local-dev-door-secret-0123456789abcdefghij";
process.env.SV_SETUP_KEY ||= "local-setup-key-0123456789abcdef";
globalThis.Netlify = { env: { get: (k) => process.env[k] } };

const gate = (await import("../netlify/edge-functions/gate.js")).default;
const api = (await import("../netlify/functions/api.mjs")).default;
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".png": "image/png", ".pmtiles": "application/octet-stream" };

async function staticFile(url) {
  let p = url.pathname === "/" || url.pathname === "/admin" ? "/index.html" : url.pathname;
  const f = path.join(root, "public", path.normalize(p));
  if (!f.startsWith(path.join(root, "public"))) return new Response("Not found", { status: 404 });
  try { return new Response(await fs.readFile(f), { headers: { "content-type": TYPES[path.extname(f)] || "application/octet-stream" } }); }
  catch { return new Response("Not found", { status: 404 }); }
}

const port = +(process.env.PORT || 8888);
http.createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c);
  const url = new URL(req.url, `http://${req.headers.host}`);
  const request = new Request(url, { method: req.method, headers: req.headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : Buffer.concat(chunks) });
  const ctx = { ip: req.socket.remoteAddress };
  const r = await gate(request, { ...ctx, next: async () => url.pathname.startsWith("/api/") ? api(request, ctx) : staticFile(url) });
  const headers = {}; r.headers.forEach((v, k) => { headers[k] = k === "set-cookie" ? r.headers.getSetCookie() : v; });
  res.writeHead(r.status, headers);
  res.end(Buffer.from(await r.arrayBuffer()));
}).listen(port, () => console.log(`Local test server: http://localhost:${port}/api/door/${process.env.SV_SETUP_KEY}  (first-run setup link)`));
