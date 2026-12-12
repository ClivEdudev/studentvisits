// The whole back end: sign-in, authenticator codes, students, nearby search, visits,
// imports, staff accounts, access links and the activity log.
import QRCode from "qrcode";
import * as db from "../../lib/store.mjs";
import { sign, verify, getCookie, notFound, cookieNames } from "../../lib/sign.js";
import { hashPassword, checkPassword, DUMMY_HASH, tempPassword, randomId, sha256,
         newTotpSecret, checkTotp, totpUri } from "../../lib/secure.mjs";

const E = (k) => process.env[k];
const APP_NAME = () => E("SV_APP_NAME") || "Student visits";
const IDLE = 30 * 60, ABSOLUTE = 12 * 3600, PENDING = 5 * 60, DOOR_DAYS = 180, MAX_RADIUS = 5000;
const now = () => Date.now() / 1000;

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...headers } });

function names() { return cookieNames(E("SV_INSECURE_DEV") === "1"); }
function cookie(name, value, maxAge, sameSite = "Strict") {
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly${names().secure}; SameSite=${sameSite}; Max-Age=${maxAge}`;
}
function secret(k) {
  const v = E(k);
  if (!v || v.length < 32) throw new Error(`${k} is not set (needs 32+ characters)`);
  return v;
}

// ---------------------------------------------------------------- activity log (one encrypted blob per day)
function dayKey(t = Date.now()) { return "audit/" + new Date(t).toISOString().slice(0, 10).replace(/-/g, ""); }
async function audit(ctx, user, action, detail = "") {
  const entry = { at: now(), username: user ? user.username : null, action, detail: String(detail).slice(0, 300), ip: ctx.ip || null };
  try { await db.update(dayKey(), { list: [] }, (d) => { d.list.push(entry); }); } catch (_) { /* never block the request */ }
}

// ---------------------------------------------------------------- failed attempts (rate limiting)
async function tooMany(key, limit = 5, windowS = 900) {
  const d = await db.get("fail/" + sha256(key), { t: [] });
  return d.t.filter((t) => t > now() - windowS).length >= limit;
}
async function addFail(key) {
  await db.update("fail/" + sha256(key), { t: [] }, (d) => { d.t = d.t.filter((t) => t > now() - 3600).concat(now()); });
}

// ---------------------------------------------------------------- users + sessions
const users = () => db.get("users", { next: 1, list: [] });
const publicUser = (u) => ({ id: u.id, username: u.username, full_name: u.full_name, role: u.role, active: u.active,
  totp_on: u.totp_on, must_change_pw: u.must_change, created: u.created });

async function sessionCookie(u, stage, door, issued) {
  const t = now();
  const tok = await sign({ t: "s", u: u.id, v: u.sv, st: stage, d: door, i: issued || t, l: t,
    e: Math.floor(t + (stage === "ok" ? ABSOLUTE : PENDING)) }, secret("SV_SESSION_SECRET"));
  return cookie(names().session, tok, stage === "ok" ? ABSOLUTE : PENDING);
}

// Checks the access cookie on every API call (the Edge gate checks its signature; here we
// also check that the access link behind it hasn't been revoked).
async function doorOf(req) {
  const d = await verify(getCookie(req, names().door), secret("SV_DOOR_SECRET"));
  if (!d || d.t !== "door") return null;
  const inv = (await db.get("invites", { list: [] })).list.find((x) => x.id === d.k);
  return inv && !inv.revoked ? d : null;
}

async function load(req, ctx, needStage = "ok") {
  const s = await verify(getCookie(req, names().session), secret("SV_SESSION_SECRET"));
  if (!s || s.t !== "s" || s.st !== needStage) return null;
  const limit = needStage === "ok" ? IDLE : PENDING;
  if (now() - s.l > limit || now() - s.i > ABSOLUTE) return null;
  if (s.d !== ctx.door.k) return null;                       // session only works with the access cookie it started with
  const u = (await users()).list.find((x) => x.id === s.u);
  if (!u || !u.active || u.sv !== s.v) return null;            // disabled, reset or password changed elsewhere
  return { user: u, s };
}

// ---------------------------------------------------------------- geometry
function distBearing(lat1, lon1, lat2, lon2) {
  const R = 6371000, r = Math.PI / 180;
  const p1 = lat1 * r, p2 = lat2 * r, dp = p2 - p1, dl = (lon2 - lon1) * r;
  const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  const d = 2 * R * Math.asin(Math.sqrt(a));
  const y = Math.sin(dl) * Math.cos(p2), x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return [d, ((Math.atan2(y, x) / r) + 360) % 360];
}

// ---------------------------------------------------------------- students: validation + import mapping
const FIELDS = ["student_no", "full_name", "group_name", "phone", "address", "lat", "lon", "notes"];
function cleanStudent(d) {
  const s = {};
  for (const k of ["student_no", "full_name", "group_name", "phone", "address", "notes"]) s[k] = String(d[k] ?? "").trim().slice(0, 500);
  if (!s.student_no || !s.full_name) throw new HttpError(400, "Student number and full name are required");
  for (const k of ["lat", "lon"]) {
    const v = d[k];
    s[k] = v === null || v === undefined || String(v).trim() === "" ? null : Number(String(v).replace(",", "."));
    if (s[k] !== null && !Number.isFinite(s[k])) throw new HttpError(400, `${k === "lat" ? "Latitude" : "Longitude"} isn't a number`);
  }
  if ((s.lat === null) !== (s.lon === null)) throw new HttpError(400, "Give both latitude and longitude, or neither");
  if (s.lat !== null && (Math.abs(s.lat) > 90 || Math.abs(s.lon) > 180)) throw new HttpError(400, "Coordinates out of range");
  return s;
}
function upsert(store, s) {
  const cur = store.list.find((x) => x.student_no === s.student_no);
  if (cur) { Object.assign(cur, s, { updated: now() }); return ["updated", cur.id]; }
  const id = store.next++;
  store.list.push({ id, ...s, updated: now() });
  return ["added", id];
}
const ALIASES = {
  student_no: ["student_no", "student number", "student id", "id", "no", "talaba id", "id raqam", "номер"],
  full_name: ["full_name", "full name", "name", "fio", "f.i.o", "ism familiya", "фио", "ism"],
  group_name: ["group_name", "group", "guruh", "группа"],
  phone: ["phone", "telefon", "tel", "телефон"],
  address: ["address", "manzil", "адрес"],
  lat: ["lat", "latitude", "kenglik", "широта"],
  lon: ["lon", "lng", "long", "longitude", "uzunlik", "долгота"],
  notes: ["notes", "note", "izoh", "примечание"],
};
function mapHeader(header) {
  const m = {};
  header.forEach((h, i) => {
    const key = String(h ?? "").trim().toLowerCase();
    for (const [f, list] of Object.entries(ALIASES)) if (list.includes(key) && !(f in m)) m[f] = i;
  });
  return m;
}
const csvCell = (v) => { const s = v === null || v === undefined ? "" : String(v); return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

// ---------------------------------------------------------------- access links
async function redeemDoor(req, ctx, token) {
  const ip = ctx.ip || "?";
  if (await tooMany("door:" + ip, 10, 3600)) return notFound();
  const setupKey = E("SV_SETUP_KEY");
  const n = names();

  // First run: the secret setup link creates the first admin, only while there are no accounts.
  if (setupKey && setupKey.length >= 24 && token === setupKey) {
    const u = await users();
    if (u.list.length) return notFound();
    const pw = tempPassword(), inviteId = randomId();
    await db.update("users", { next: 1, list: [] }, (d) => {
      if (d.list.length) throw new HttpError(404, "exists");
      d.list.push({ id: d.next++, username: "admin", full_name: "Administrator", pw: hashPassword(pw), must_change: true,
        totp: null, totp_on: false, last_step: 0, role: "admin", active: true, sv: 1, created: now() });
    });
    await db.update("invites", { list: [] }, (d) => { d.list.push({ id: inviteId, label: "First admin (setup link)", created: now(), used_at: now(), revoked: false, by: "setup" }); });
    await audit(ctx, null, "setup", "first admin created");
    const door = await sign({ t: "door", k: inviteId, n: "setup", e: Math.floor(now() + DOOR_DAYS * 86400) }, secret("SV_DOOR_SECRET"));
    const html = `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><meta name=robots content=noindex><title>Setup</title>
<link rel=stylesheet href="/static/app.css"><main class="auth-side setup"><div class="auth-form"><h2>First admin created</h2>
<p class="muted">Username: <code>admin</code></p><p class="muted">Temporary password (shown once):</p><p><code>${pw}</code></p>
<p class="muted">This device can now open the site. Remove SV_SETUP_KEY from the Netlify settings so the link stops working for good.</p>
<a class="btn primary block" href="/">Go to sign-in</a></div></main>`;
    return new Response(html, {
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex", "referrer-policy": "no-referrer",
        "content-security-policy": "default-src 'self'; style-src 'self'; font-src 'self'; script-src 'none'",
        "set-cookie": cookie(n.door, door, DOOR_DAYS * 86400, "Lax") } });
  }

  const h = sha256(token);
  let inv = null;
  try {
    inv = await db.update("invites", { list: [] }, (d) => {
      const x = d.list.find((i) => i.token_hash === h);
      if (!x || x.revoked || x.used_at || x.expires < now()) return null;
      x.used_at = now(); x.used_ip = ip; delete x.token_hash;     // single use: the link stops working now
      return { ...x };
    });
  } catch (_) { inv = null; }
  if (!inv) { await addFail("door:" + ip); return notFound(); }
  await audit(ctx, null, "access_link_used", inv.label);
  const door = await sign({ t: "door", k: inv.id, n: inv.label, e: Math.floor(now() + DOOR_DAYS * 86400) }, secret("SV_DOOR_SECRET"));
  return new Response(null, { status: 302, headers: { location: "/", "cache-control": "no-store", "referrer-policy": "no-referrer",
    "set-cookie": cookie(n.door, door, DOOR_DAYS * 86400, "Lax") } });
}

// ---------------------------------------------------------------- router
export default async (req, context) => {
  const ctx = { ip: context && context.ip };
  const url = new URL(req.url);
  const p = url.pathname.replace(/\/+$/, "");
  const m = req.method;
  try {
    if (p.startsWith("/api/door/") && m === "GET") return await redeemDoor(req, ctx, decodeURIComponent(p.slice(10)));

    ctx.door = await doorOf(req);
    if (!ctx.door) {
      // Revoked or forged access: forget it on this device, so every page shows "Page not found" from now on.
      const r = notFound();
      if (getCookie(req, names().door)) { r.headers.append("set-cookie", cookie(names().door, "", 0, "Lax")); r.headers.append("set-cookie", cookie(names().session, "", 0)); }
      return r;
    }
    if (m !== "GET") {
      // Changes must come from this site's own page: blocks cross-site request forgery.
      const origin = req.headers.get("origin");
      if (req.headers.get("x-sv") !== "1" || (origin && new URL(origin).host !== url.host)) throw new HttpError(400, "Bad request");
    }
    const body = m === "POST" ? await req.json().catch(() => ({})) : {};
    const n = names();

    // ------------------------------------------------ sign-in
    if (p === "/api/login" && m === "POST") {
      const username = String(body.username || "").trim().toLowerCase(), password = String(body.password || "");
      if (await tooMany("u:" + username) || await tooMany("ip:" + ctx.ip, 15)) {
        await audit(ctx, null, "login_blocked", username); throw new HttpError(429, "Too many attempts. Wait 15 minutes.");
      }
      const u = (await users()).list.find((x) => x.username === username && x.active);
      const ok = checkPassword(password, u ? u.pw : DUMMY_HASH) && !!u;
      if (!ok) {
        await addFail("u:" + username); await addFail("ip:" + ctx.ip);
        await audit(ctx, null, "login_failed", username); throw new HttpError(401, "Wrong username or password");
      }
      let out = { next: "code" };
      if (!u.totp_on) {
        const sec = newTotpSecret();
        await db.update("users", null, (d) => { d.list.find((x) => x.id === u.id).totp = sec; });
        out = { next: "enroll", secret: sec, qr: await QRCode.toDataURL(totpUri(sec, u.username, APP_NAME()), { margin: 1, width: 240 }) };
      }
      await audit(ctx, u, "password_ok");
      return json(out, 200, { "set-cookie": await sessionCookie(u, "pending", ctx.door.k) });
    }

    if (p === "/api/2fa" && m === "POST") {
      const sess = await load(req, ctx, "pending");
      if (!sess) throw new HttpError(401, "Start again from the password step");
      const u = sess.user;
      if (await tooMany("2fa:" + u.id)) throw new HttpError(429, "Too many attempts. Wait 15 minutes.");
      const step = checkTotp(u.totp, String(body.code || "").replace(/\s/g, ""));
      if (step === null || step <= (u.last_step || 0)) {
        await addFail("2fa:" + u.id); await audit(ctx, u, "2fa_failed");
        throw new HttpError(401, "That code didn't work. Check your phone's clock and try again.");
      }
      await db.update("users", null, (d) => { const x = d.list.find((y) => y.id === u.id); x.totp_on = true; x.last_step = step; });
      await audit(ctx, u, "login", ctx.door.n || "");
      return json({ ok: true, must_change_pw: !!u.must_change }, 200, { "set-cookie": await sessionCookie(u, "ok", ctx.door.k) });
    }

    if (p === "/api/logout" && m === "POST") return json({ ok: true }, 200, { "set-cookie": cookie(n.session, "", 0) });

    // everything below needs a full sign-in
    const sess = await load(req, ctx);
    if (!sess) throw new HttpError(401, "Sign in again");
    const me = sess.user;
    const refresh = { "set-cookie": await sessionCookie(me, "ok", ctx.door.k, sess.s.i) }; // sliding idle timeout
    const reply = (data, status = 200) => json(data, status, refresh);
    const isAdmin = me.role === "admin";
    const needAdmin = () => { if (!isAdmin) throw new HttpError(403, "Admins only"); };

    if (p === "/api/me" && m === "GET")
      return reply({ username: me.username, full_name: me.full_name, role: me.role, must_change_pw: !!me.must_change, app_name: APP_NAME() });

    if (p === "/api/password" && m === "POST") {
      if (!checkPassword(String(body.current || ""), me.pw)) throw new HttpError(400, "Current password is wrong");
      const nw = String(body.new || "");
      if (nw.length < 10) throw new HttpError(400, "Use at least 10 characters");
      if (nw === String(body.current)) throw new HttpError(400, "Choose a password different from the temporary one");
      let fresh;
      await db.update("users", null, (d) => { const x = d.list.find((y) => y.id === me.id); x.pw = hashPassword(nw); x.must_change = false; x.sv++; fresh = { ...x }; });
      await audit(ctx, me, "password_changed");
      return json({ ok: true }, 200, { "set-cookie": await sessionCookie(fresh, "ok", ctx.door.k) }); // other devices are signed out
    }
    if (me.must_change) throw new HttpError(403, "Change your password first");

    // ------------------------------------------------ staff: nearby + students
    if (p === "/api/nearby" && m === "GET") {
      const lat = Number(url.searchParams.get("lat")), lon = Number(url.searchParams.get("lon"));
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new HttpError(400, "Bad position");
      const r = Math.max(50, Math.min(MAX_RADIUS, Number(url.searchParams.get("r")) || 1000));
      const [st, vs] = await Promise.all([db.get("students", { next: 1, list: [] }), db.get("visits", { next: 1, list: [] })]);
      const last = {};
      for (const v of vs.list) if (!last[v.student_id] || v.at > last[v.student_id]) last[v.student_id] = v.at;
      const out = [];
      for (const s of st.list) {
        if (s.lat === null) continue;
        const [d, b] = distBearing(lat, lon, s.lat, s.lon);
        if (d <= r) out.push({ id: s.id, student_no: s.student_no, full_name: s.full_name, group_name: s.group_name, address: s.address,
          lat: s.lat, lon: s.lon, distance: Math.round(d), bearing: Math.round(b), last_visit: last[s.id] || null });
      }
      out.sort((a, b) => a.distance - b.distance);
      await audit(ctx, me, "nearby", `radius ${r} m, ${out.length} results`); // the staff member's position is not stored
      return reply({ students: out, radius: r });
    }

    let mm;
    if ((mm = p.match(/^\/api\/students\/(\d+)$/)) && m === "GET") {
      const id = +mm[1];
      const [st, vs, us] = await Promise.all([db.get("students", { list: [] }), db.get("visits", { list: [] }), users()]);
      const s = st.list.find((x) => x.id === id);
      if (!s) throw new HttpError(404, "Not found");
      const visits = vs.list.filter((v) => v.student_id === id).sort((a, b) => b.at - a.at).slice(0, 20).map((v) => {
        const u = us.list.find((x) => x.id === v.user_id) || {};
        return { at: v.at, note: v.note, full_name: u.full_name, username: u.username };
      });
      await audit(ctx, me, "view_student", s.student_no);
      return reply({ ...s, visits });
    }
    if ((mm = p.match(/^\/api\/students\/(\d+)\/visit$/)) && m === "POST") {
      const id = +mm[1];
      const s = (await db.get("students", { list: [] })).list.find((x) => x.id === id);
      if (!s) throw new HttpError(404, "Not found");
      await db.update("visits", { next: 1, list: [] }, (d) => { d.list.push({ id: d.next++, student_id: id, user_id: me.id, at: now(), note: String(body.note || "").slice(0, 1000) }); });
      await audit(ctx, me, "visit", s.student_no);
      return reply({ ok: true });
    }

    // ------------------------------------------------ admin
    if (!p.startsWith("/api/admin/")) throw new HttpError(404, "Not found");
    needAdmin();

    if (p === "/api/admin/stats" && m === "GET") {
      const [st, vs, us] = await Promise.all([db.get("students", { list: [] }), db.get("visits", { list: [] }), users()]);
      const week = now() - 7 * 86400;
      const recent = [];
      for (let i = 0; i < 14 && recent.length < 8; i++) recent.push(...(await db.get(dayKey(Date.now() - i * 86400000), { list: [] })).list.reverse());
      return reply({ students: st.list.length, missing: st.list.filter((s) => s.lat === null).length,
        visited: new Set(vs.list.map((v) => v.student_id)).size, week_visits: vs.list.filter((v) => v.at > week).length,
        staff: us.list.filter((u) => u.active).length, recent: recent.slice(0, 8) });
    }
    if (p === "/api/admin/students" && m === "GET") {
      const q = (url.searchParams.get("q") || "").trim().toLowerCase();
      const st = await db.get("students", { list: [] });
      const rows = st.list.filter((s) => !q || [s.student_no, s.full_name, s.group_name, s.address].join(" ").toLowerCase().includes(q))
        .sort((a, b) => (a.group_name + a.full_name).localeCompare(b.group_name + b.full_name)).slice(0, 500);
      return reply({ students: rows, total: st.list.length, no_location: st.list.filter((s) => s.lat === null).length });
    }
    if (p === "/api/admin/students" && m === "POST") {
      const s = cleanStudent(body);
      const [what, id] = await db.update("students", { next: 1, list: [] }, (d) => upsert(d, s));
      await audit(ctx, me, "student_" + what, s.student_no);
      return reply({ ok: true, id, result: what });
    }
    if ((mm = p.match(/^\/api\/admin\/students\/(\d+)$/)) && m === "DELETE") {
      const id = +mm[1];
      const gone = await db.update("students", { next: 1, list: [] }, (d) => {
        const i = d.list.findIndex((x) => x.id === id); if (i < 0) return null; return d.list.splice(i, 1)[0];
      });
      if (!gone) throw new HttpError(404, "Not found");
      await db.update("visits", { next: 1, list: [] }, (d) => { d.list = d.list.filter((v) => v.student_id !== id); });
      await audit(ctx, me, "student_deleted", gone.student_no);
      return reply({ ok: true });
    }
    if (p === "/api/admin/import" && m === "POST") {
      const rows = Array.isArray(body.rows) ? body.rows : [];
      if (rows.length < 2) throw new HttpError(400, "The file has no rows under the header");
      if (rows.length > 20001) throw new HttpError(400, "Import at most 20,000 rows at a time");
      const map = mapHeader(rows[0]);
      if (!("student_no" in map) || !("full_name" in map)) throw new HttpError(400, "The first row needs columns for student number and full name");
      let added = 0, updated = 0; const errors = [];
      await db.update("students", { next: 1, list: [] }, (d) => {
        added = 0; updated = 0; errors.length = 0;
        rows.slice(1).forEach((row, i) => {
          if (!Array.isArray(row) || !row.some((v) => v !== null && v !== "")) return;
          const rec = {}; for (const [f, idx] of Object.entries(map)) rec[f] = row[idx];
          try { const [w] = upsert(d, cleanStudent(rec)); w === "added" ? added++ : updated++; }
          catch (e) { errors.push(`Row ${i + 2}: ${e.message}`); }
        });
      });
      await audit(ctx, me, "import", `${String(body.filename || "file").slice(0, 80)}: ${added} added, ${updated} updated, ${errors.length} errors`);
      return reply({ added, updated, errors: errors.slice(0, 50), error_count: errors.length });
    }
    if (p === "/api/admin/export" && m === "GET") {
      const st = await db.get("students", { list: [] });
      const csv = "﻿" + [FIELDS.join(","), ...st.list.map((s) => FIELDS.map((f) => csvCell(s[f])).join(","))].join("\n");
      await audit(ctx, me, "export", "all students");
      return new Response(csv, { headers: { ...refresh, "content-type": "text/csv; charset=utf-8", "cache-control": "no-store",
        "content-disposition": 'attachment; filename="students.csv"' } });
    }
    if (p === "/api/admin/users" && m === "GET") return reply({ users: (await users()).list.map(publicUser) });
    if (p === "/api/admin/users" && m === "POST") {
      const username = String(body.username || "").trim().toLowerCase(), role = body.role === "admin" ? "admin" : "staff";
      if (!/^[a-z0-9._]{3,40}$/.test(username)) throw new HttpError(400, "Username: 3–40 letters, digits, dots or underscores");
      const pw = tempPassword();
      await db.update("users", { next: 1, list: [] }, (d) => {
        if (d.list.some((x) => x.username === username)) throw new HttpError(400, "That username is taken");
        d.list.push({ id: d.next++, username, full_name: String(body.full_name || "").slice(0, 100), pw: hashPassword(pw), must_change: true,
          totp: null, totp_on: false, last_step: 0, role, active: true, sv: 1, created: now() });
      });
      await audit(ctx, me, "user_created", `${username} (${role})`);
      return reply({ ok: true, temp_password: pw });
    }
    if ((mm = p.match(/^\/api\/admin\/users\/(\d+)\/(reset|disable|enable)$/)) && m === "POST") {
      const id = +mm[1], action = mm[2];
      if (id === me.id && action !== "enable") throw new HttpError(400, "You can't do that to your own account");
      const pw = action === "reset" ? tempPassword() : null;
      const target = await db.update("users", null, (d) => {
        const x = d.list.find((y) => y.id === id); if (!x) return null;
        if (action === "reset") Object.assign(x, { pw: hashPassword(pw), must_change: true, totp: null, totp_on: false, last_step: 0 });
        if (action === "disable") x.active = false;
        if (action === "enable") x.active = true;
        x.sv++;                                                    // signs them out everywhere
        return x.username;
      });
      if (!target) throw new HttpError(404, "Not found");
      await audit(ctx, me, "user_" + action, target);
      return reply(pw ? { ok: true, temp_password: pw } : { ok: true });
    }
    if (p === "/api/admin/audit" && m === "GET") {
      const out = [];
      for (let i = 0; i < 60 && out.length < 300; i++) out.push(...(await db.get(dayKey(Date.now() - i * 86400000), { list: [] })).list.reverse());
      return reply({ audit: out.slice(0, 300) });
    }
    if (p === "/api/admin/invites" && m === "GET") {
      const inv = await db.get("invites", { list: [] });
      return reply({ invites: inv.list.map(({ token_hash, ...x }) => ({ ...x, pending: !!token_hash })).reverse() });
    }
    if (p === "/api/admin/invites" && m === "POST") {
      const label = String(body.label || "").trim().slice(0, 80);
      if (!label) throw new HttpError(400, "Say who the link is for");
      const hours = Math.max(1, Math.min(168, Number(body.hours) || 48));
      const token = randomId(24);
      await db.update("invites", { list: [] }, (d) => {
        d.list.push({ id: randomId(), label, token_hash: sha256(token), created: now(), expires: now() + hours * 3600, used_at: null, revoked: false, by: me.username });
      });
      await audit(ctx, me, "access_link_created", label);
      return reply({ ok: true, link: `${url.origin}/api/door/${token}`, hours });
    }
    if ((mm = p.match(/^\/api\/admin\/invites\/([\w-]+)\/revoke$/)) && m === "POST") {
      if (mm[1] === ctx.door.k) throw new HttpError(400, "That's the access you're using right now");
      const label = await db.update("invites", { list: [] }, (d) => {
        const x = d.list.find((y) => y.id === mm[1]); if (!x) return null; x.revoked = true; delete x.token_hash; return x.label;
      });
      if (!label) throw new HttpError(404, "Not found");
      await audit(ctx, me, "access_revoked", label);
      return reply({ ok: true });
    }
    throw new HttpError(404, "Not found");
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    console.error(e);
    return json({ error: "Something went wrong on the server. Try again." }, 500);
  }
};

export const config = { path: "/api/*" };
