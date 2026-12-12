// Node-side security helpers: encryption at rest, password hashing, authenticator codes.
import crypto from "node:crypto";

// ---------------------------------------------------------------- encryption (AES-256-GCM)
// Every record stored in Netlify Blobs is encrypted with SV_DATA_KEY before it leaves the
// function. Someone who could read the storage directly would see only random bytes.
let dataKey;
function key() {
  if (!dataKey) {
    const raw = Buffer.from(process.env.SV_DATA_KEY || "", "base64");
    if (raw.length !== 32) throw new Error("SV_DATA_KEY must be 32 random bytes, base64-encoded");
    dataKey = raw;
  }
  return dataKey;
}
export function encrypt(obj, label) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key(), iv);
  c.setAAD(Buffer.from(label));  // ties the ciphertext to its storage key, so blobs can't be swapped
  const data = Buffer.concat([c.update(JSON.stringify(obj), "utf8"), c.final()]);
  return Buffer.concat([Buffer.from([1]), iv, c.getAuthTag(), data]).toString("base64");
}
export function decrypt(text, label) {
  const buf = Buffer.from(text, "base64");
  if (buf[0] !== 1) throw new Error("Unknown data format");
  const d = crypto.createDecipheriv("aes-256-gcm", key(), buf.subarray(1, 13));
  d.setAAD(Buffer.from(label));
  d.setAuthTag(buf.subarray(13, 29));
  return JSON.parse(Buffer.concat([d.update(buf.subarray(29)), d.final()]).toString("utf8"));
}

// ---------------------------------------------------------------- passwords (scrypt)
const SCRYPT = { N: 32768, r: 8, p: 1, maxmem: 96 * 1024 * 1024 };
export function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const h = crypto.scryptSync(String(pw).normalize("NFKC"), salt, 32, SCRYPT);
  return `scrypt$${salt.toString("base64")}$${h.toString("base64")}`;
}
export function checkPassword(pw, stored) {
  const [alg, salt, hash] = String(stored || "").split("$");
  const want = hash ? Buffer.from(hash, "base64") : Buffer.alloc(32);
  const got = crypto.scryptSync(String(pw).normalize("NFKC"), salt ? Buffer.from(salt, "base64") : Buffer.alloc(16), 32, SCRYPT);
  return alg === "scrypt" && crypto.timingSafeEqual(got, want);
}
export const DUMMY_HASH = hashPassword(crypto.randomBytes(12).toString("hex")); // equal timing for unknown users

export function tempPassword() {
  return [0, 1, 2].map(() => crypto.randomBytes(3).toString("hex")).join("-");
}
export function randomId(bytes = 12) {
  return crypto.randomBytes(bytes).toString("base64url");
}
export function sha256(s) {
  return crypto.createHash("sha256").update(s).digest("base64url");
}

// ---------------------------------------------------------------- authenticator codes (TOTP, RFC 6238)
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export function newTotpSecret() {
  const bytes = crypto.randomBytes(20);
  let bits = "", out = "";
  for (const b of bytes) bits += b.toString(2).padStart(8, "0");
  for (let i = 0; i + 5 <= bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5), 2)];
  return out;
}
function b32decode(s) {
  let bits = "";
  for (const ch of s.replace(/=+$/, "").toUpperCase()) {
    const v = B32.indexOf(ch);
    if (v < 0) throw new Error("bad base32");
    bits += v.toString(2).padStart(5, "0");
  }
  const out = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(out);
}
function hotp(secret, counter) {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac("sha1", b32decode(secret)).update(buf).digest();
  const o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, "0");
}
// Returns the time step the code belongs to (so each code can be used only once), or null.
export function checkTotp(secret, code, now = Date.now()) {
  if (!/^\d{6}$/.test(code || "")) return null;
  const step = Math.floor(now / 30000);
  for (const d of [0, -1, 1]) {
    const want = hotp(secret, step + d);
    if (crypto.timingSafeEqual(Buffer.from(want), Buffer.from(code))) return step + d;
  }
  return null;
}
export function totpUri(secret, account, issuer) {
  return `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&period=30&digits=6&algorithm=SHA1`;
}
export function totpNow(secret) { return hotp(secret, Math.floor(Date.now() / 30000)); } // used by tests only
