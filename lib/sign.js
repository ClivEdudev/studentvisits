// Signed tokens using only Web Crypto, so the same code runs in the Edge gate (Deno)
// and in the API function (Node). Format: base64url(json).base64url(hmac-sha256)

const enc = new TextEncoder();
const keyCache = new Map();

function b64u(bytes) {
  let s = "";
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function unb64u(str) {
  const s = atob(str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

async function hmacKey(secret) {
  if (!secret || secret.length < 32) throw new Error("Signing secret missing or shorter than 32 characters");
  if (!keyCache.has(secret)) {
    keyCache.set(secret, await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]));
  }
  return keyCache.get(secret);
}

export async function sign(payload, secret) {
  const body = b64u(enc.encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(secret), enc.encode(body));
  return body + "." + b64u(sig);
}

// Returns the payload, or null if the signature is wrong or it has expired (field "e", seconds).
export async function verify(token, secret) {
  if (typeof token !== "string" || token.length > 2048) return null;
  const i = token.indexOf(".");
  if (i < 1) return null;
  const body = token.slice(0, i);
  let sig;
  try { sig = unb64u(token.slice(i + 1)); } catch { return null; }
  const ok = await crypto.subtle.verify("HMAC", await hmacKey(secret), sig, enc.encode(body));
  if (!ok) return null;
  try {
    const p = JSON.parse(new TextDecoder().decode(unb64u(body)));
    if (typeof p.e === "number" && p.e < Date.now() / 1000) return null;
    return p;
  } catch { return null; }
}

export function getCookie(request, name) {
  const h = request.headers.get("cookie") || "";
  for (const part of h.split(/;\s*/)) {
    const j = part.indexOf("=");
    if (j > 0 && part.slice(0, j) === name) return decodeURIComponent(part.slice(j + 1));
  }
  return null;
}

// "__Host-" cookies can only be set over HTTPS, for this exact site, never by a subdomain.
// Local testing over plain http uses the same names without the prefix.
export function cookieNames(devInsecure) {
  return devInsecure ? { door: "sv_door", session: "sv_session", secure: "" }
                     : { door: "__Host-sv_door", session: "__Host-sv_session", secure: "; Secure" };
}

// The page every outsider sees, for every address. It says nothing about what is here.
export function notFound() {
  return new Response("<!doctype html><meta charset=utf-8><title>Page not found</title><meta name=robots content=noindex><p>Page not found</p>", {
    status: 404,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex, nofollow, noarchive", "referrer-policy": "no-referrer" },
  });
}
