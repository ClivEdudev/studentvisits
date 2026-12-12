// Encrypted key-value storage. On Netlify this is Netlify Blobs; for local testing
// (SV_LOCAL_DIR set) it is a folder of files. Values are always encrypted first.
import { encrypt, decrypt } from "./secure.mjs";
import fs from "node:fs/promises";
import path from "node:path";

let blobStore;
async function blobs() {
  if (!blobStore) {
    const { getStore } = await import("@netlify/blobs");
    blobStore = getStore({ name: "student-visits", consistency: "strong" });
  }
  return blobStore;
}
const local = () => process.env.SV_LOCAL_DIR;
const file = (k) => path.join(local(), encodeURIComponent(k));

async function rawGet(k) {
  if (local()) {
    try { return { data: await fs.readFile(file(k), "utf8"), etag: null }; } catch { return { data: null, etag: null }; }
  }
  const r = await (await blobs()).getWithMetadata(k, { type: "text" });
  return r ? { data: r.data, etag: r.etag } : { data: null, etag: null };
}
async function rawSet(k, v, etag) {
  if (local()) { await fs.mkdir(local(), { recursive: true }); await fs.writeFile(file(k), v); return true; }
  const s = await blobs();
  if (etag === undefined) { await s.set(k, v); return true; }
  const opt = etag === null ? { onlyIfNew: true } : { onlyIfMatch: etag };
  const r = await s.set(k, v, opt);
  return r ? r.modified !== false : true;
}

export async function get(k, fallback = null) {
  const { data } = await rawGet(k);
  return data === null ? fallback : decrypt(data, k);
}
export async function set(k, value) { await rawSet(k, encrypt(value, k)); }
export async function del(k) {
  if (local()) { await fs.rm(file(k), { force: true }); return; }
  await (await blobs()).delete(k);
}
export async function list(prefix) {
  if (local()) {
    try {
      return (await fs.readdir(local())).map(decodeURIComponent).filter((k) => k.startsWith(prefix)).sort();
    } catch { return []; }
  }
  const { blobs: items } = await (await blobs()).list({ prefix });
  return items.map((b) => b.key).sort();
}

// Read-change-write with a check that nobody else wrote in between (retries if they did).
export async function update(k, fallback, change) {
  for (let i = 0; i < 6; i++) {
    const { data, etag } = await rawGet(k);
    const value = data === null ? structuredClone(fallback) : decrypt(data, k);
    const result = await change(value);
    if (await rawSet(k, encrypt(value, k), data === null ? null : etag)) return result;
    await new Promise((r) => setTimeout(r, 40 * (i + 1) + Math.random() * 60));
  }
  throw new Error("The server is busy. Try again.");
}
