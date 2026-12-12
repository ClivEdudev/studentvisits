// The front door. Runs before every request to the site.
// Anyone without a valid access cookie (given out only through personal access links)
// gets a plain "Page not found" for every address — the sign-in page included.
import { verify, getCookie, notFound, cookieNames } from "../../lib/sign.js";

const env = (k) => (globalThis.Netlify ? Netlify.env.get(k) : undefined);

const HEADERS = {
  "content-security-policy": "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; font-src 'self'; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-resource-policy": "same-origin",
  "permissions-policy": "geolocation=(self), camera=(), microphone=(), interest-cohort=()",
  "x-robots-tag": "noindex, nofollow, noarchive",
  "strict-transport-security": "max-age=63072000",
};

export default async (request, context) => {
  const url = new URL(request.url);
  // Access links are checked by the API function (it needs the stored list of links).
  if (url.pathname.startsWith("/api/door/")) return context.next();

  const names = cookieNames(env("SV_INSECURE_DEV") === "1");
  const door = await verify(getCookie(request, names.door), env("SV_DOOR_SECRET")).catch(() => null);
  if (!door || door.t !== "door") return notFound();

  const res = await context.next();
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(HEADERS)) out.headers.set(k, v);
  if (url.pathname === "/" || url.pathname === "/admin" || url.pathname.endsWith(".html")) out.headers.set("cache-control", "no-store");
  return out;
};

export const config = { path: "/*" };
