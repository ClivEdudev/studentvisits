"use strict";
(() => {
  const CENTRE = [40.7836, 72.3445]; // Andijan, near the institute
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));
  const show = (e, on = true) => e.classList.toggle("hidden", !on);
  const SVGNS = "http://www.w3.org/2000/svg";
  const mobile = () => matchMedia("(max-width:640px)").matches;

  function icon(name) {
    const s = document.createElementNS(SVGNS, "svg"), u = document.createElementNS(SVGNS, "use");
    u.setAttribute("href", "/static/icons.svg#i-" + name); s.append(u); s.setAttribute("aria-hidden", "true");
    return s;
  }
  function el(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === "class") e.className = v;
      else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
      else if (v !== null && v !== undefined && v !== false) e.setAttribute(k, v);
    }
    for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) e.append(k instanceof Node ? k : String(k));
    return e;
  }

  let toastTimer;
  function toast(msg) {
    const t = $("#toast"); t.textContent = msg; t.classList.add("show");
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), 3000);
  }

  async function api(method, path, body, isForm) {
    const opt = { method, credentials: "same-origin", headers: { "X-SV": "1" } };
    if (body !== undefined) {
      if (isForm) opt.body = body;
      else { opt.body = JSON.stringify(body); opt.headers["Content-Type"] = "application/json"; }
    }
    const r = await fetch(path, opt);
    let data = null;
    try { data = await r.json(); } catch (_) {}
    if (r.status === 404 && !data) { location.reload(); throw new Error("Access removed"); }
    if (r.status === 401 && !["/api/login", "/api/2fa", "/api/me"].includes(path)) { location.href = "/"; throw new Error("Signed out"); }
    if (!r.ok) throw new Error((data && data.error) || "Something went wrong. Try again.");
    return data;
  }

  // ------------------------------------------------------------ formatting
  const fmtDist = (m) => m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`;
  const DIRS = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"];
  const dirName = (b) => DIRS[Math.round(b / 45) % 8];
  function relTime(t) {
    const d = Math.floor((Date.now() / 1000 - t) / 86400);
    if (d < 1) return "today";
    if (d < 2) return "yesterday";
    if (d < 30) return `${d} days ago`;
    return new Date(t * 1000).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  }
  const fmtTime = (t) => new Date(t * 1000).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  function initials(name) {
    const w = String(name || "?").replace(/\(.*?\)/g, "").trim().split(/\s+/).filter(Boolean);
    return ((w[0] || "?")[0] + (w[1] ? w[1][0] : "")).toUpperCase();
  }
  const HUES = ["#3b5bfd", "#7c5cff", "#0ea5a4", "#e0479e", "#f59e0b", "#12a764", "#f2603d", "#0284c7"];
  const hueFor = (s) => HUES[[...String(s)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % HUES.length];
  function avatar(name, cls, colour) {
    const a = el("span", { class: "avatar " + (cls || "") }, initials(name));
    if (colour) a.style.background = colour;
    return a;
  }

  let ME = null, HAS_MAP = false;

  // ------------------------------------------------------------ sign-in
  function showAuth(which) {
    $$("#topbar, #v-map, #v-admin").forEach((e) => show(e, false));
    show($("#v-login"));
    ["#f-login", "#f-code", "#f-pw"].forEach((f) => show($(f), f === which));
    const first = $(which).querySelector("input:not([type=hidden])"); if (first) setTimeout(() => first.focus(), 50);
  }

  $("#f-login").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const f = ev.target, btn = f.querySelector("button"); $("#e-login").textContent = "";
    btn.disabled = true;
    try {
      const r = await api("POST", "/api/login", { username: f.username.value, password: f.password.value });
      f.password.value = "";
      const enroll = r.next === "enroll";
      show($("#enroll"), enroll);
      $("#code-title").textContent = enroll ? "Set up two-step sign-in" : "Enter your code";
      $("#code-sub").textContent = enroll ? "This keeps your account safe even if someone learns your password." : "Open your authenticator app and type the 6-digit code.";
      if (enroll) { $("#qr").src = r.qr; $("#secret").textContent = r.secret; }
      showAuth("#f-code");
    } catch (e) { $("#e-login").textContent = e.message; }
    finally { btn.disabled = false; }
  });

  const codeInput = $("#f-code").code;
  codeInput.addEventListener("input", () => {
    codeInput.value = codeInput.value.replace(/\D/g, "").slice(0, 6);
    if (codeInput.value.length === 6) $("#f-code").requestSubmit();
  });
  $("#f-code").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const f = ev.target; $("#e-code").textContent = "";
    try {
      const r = await api("POST", "/api/2fa", { code: f.code.value });
      f.code.value = ""; $("#qr").removeAttribute("src"); $("#secret").textContent = "";
      if (r.must_change_pw) showAuth("#f-pw"); else boot();
    } catch (e) { $("#e-code").textContent = e.message; f.code.value = ""; }
  });
  $("#b-back").addEventListener("click", () => showAuth("#f-login"));

  $("#f-pw").new.addEventListener("input", (e) => {
    const v = e.target.value, score = Math.min(4, Math.floor(v.length / 4) + (/[^a-z]/i.test(v) ? 1 : 0));
    const m = $("#pw-meter");
    m.style.width = (score * 25) + "%";
    m.style.background = score < 3 ? "var(--todo)" : "var(--done)";
  });
  $("#f-pw").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const f = ev.target; $("#e-pw").textContent = "";
    if (f.new.value !== f.new2.value) { $("#e-pw").textContent = "The new passwords don't match"; return; }
    try {
      await api("POST", "/api/password", { current: f.current.value, new: f.new.value });
      f.reset(); toast("Password saved"); boot();
    } catch (e) { $("#e-pw").textContent = e.message; }
  });

  $("#b-logout").addEventListener("click", async () => {
    try { await api("POST", "/api/logout"); } catch (_) {}
    location.href = "/";
  });

  // ------------------------------------------------------------ map helpers
  function newMap(id, zoom, opts) {
    const m = L.map(id, Object.assign({ zoomControl: false, attributionControl: true }, opts || {})).setView(CENTRE, zoom || 14);
    m.attributionControl.setPrefix(false);
    if (HAS_MAP && window.protomapsL) {
      const dark = matchMedia("(prefers-color-scheme: dark)").matches;
      protomapsL.leafletLayer({ url: "/map.pmtiles", flavor: dark ? "dark" : "light", lang: "en",
        attribution: "© OpenStreetMap contributors" }).addTo(m);
    } else m.getContainer().classList.add("blank");
    return m;
  }
  function pinIcon(name, done, sel) {
    return L.divIcon({ className: "", iconSize: [34, 34], iconAnchor: [17, 40],
      html: `<div class="pin${done ? " done" : ""}${sel ? " sel" : ""}"><span>${initials(name).replace(/[<>&"]/g, "")}</span></div>` });
  }

  // ------------------------------------------------------------ nearby view
  const N = { map: null, me: null, acc: null, ring: null, markers: {}, layer: null, pos: null, lastFetch: null,
              radius: 1000, watch: null, pick: false, busy: false, current: null, list: [], filter: "all", q: "" };

  function initNearby() {
    show($("#v-map"));
    show($("#nomap"), !HAS_MAP);
    if (!N.map) {
      N.map = newMap("map", 14);
      L.control.zoom({ position: "topright" }).addTo(N.map);
      N.layer = L.layerGroup().addTo(N.map);
      N.map.on("click", (e) => { if (N.pick) setPos(e.latlng.lat, e.latlng.lng, 0, true); });
    }
    setTimeout(() => N.map.invalidateSize(), 50);
    if (!N.pick && N.watch === null) startWatch();
  }

  function setStatus(text, live) { $("#status").textContent = text; $("#loc-dot").classList.toggle("live", !!live); }

  function startWatch() {
    if (!("geolocation" in navigator)) { setStatus("Location isn't available here. Choose a point on the map."); return; }
    setStatus("Finding your location…");
    N.watch = navigator.geolocation.watchPosition(
      (p) => setPos(p.coords.latitude, p.coords.longitude, p.coords.accuracy, false),
      (err) => setStatus(err.code === 1 ? "Location is blocked. Allow it, or choose a point on the map." : "No GPS signal yet. Try outside, or choose a point on the map."),
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 });
  }
  function stopWatch() { if (N.watch !== null) navigator.geolocation.clearWatch(N.watch); N.watch = null; }

  $("#b-locate").addEventListener("click", () => {
    N.pick = false; $("#b-locate").classList.add("on"); $("#b-pick").classList.remove("on"); show($("#pickhint"), false);
    stopWatch(); startWatch();
    if (N.pos && !N.pos.manual) N.map.flyTo([N.pos.lat, N.pos.lon], Math.max(N.map.getZoom(), 15), { duration: .6 });
  });
  $("#b-pick").addEventListener("click", () => {
    N.pick = true; $("#b-pick").classList.add("on"); $("#b-locate").classList.remove("on");
    stopWatch(); show($("#pickhint")); setStatus("Choose a point on the map");
    $("#v-map").classList.remove("full");
  });
  $$(".radius button").forEach((c) => c.addEventListener("click", () => {
    $$(".radius button").forEach((x) => x.classList.toggle("on", x === c));
    N.radius = +c.dataset.r;
    if (N.pos) { drawMe(); fetchNearby(true); N.map.flyToBounds(N.ring.getBounds(), { padding: [30, 30], duration: .6 }); }
  }));
  $$(".filters .tag").forEach((t) => t.addEventListener("click", () => {
    $$(".filters .tag").forEach((x) => x.classList.toggle("on", x === t));
    N.filter = t.dataset.f; renderList();
  }));
  $("#flt").addEventListener("input", (e) => { N.q = e.target.value.trim().toLowerCase(); renderList(); });
  $("#handle").addEventListener("click", () => $("#v-map").classList.toggle("full"));

  function setPos(lat, lon, acc, manual) {
    const first = !N.pos || manual !== N.pos.manual;
    N.pos = { lat, lon, acc, manual };
    drawMe();
    if (manual) { show($("#pickhint"), false); }
    if (first || manual) N.map.flyTo([lat, lon], Math.max(N.map.getZoom(), 15), { duration: .6 });
    fetchNearby(!!manual);
  }

  function drawMe() {
    const ll = [N.pos.lat, N.pos.lon];
    if (!N.me) {
      N.me = L.marker(ll, { icon: L.divIcon({ className: "", html: '<div class="me-wrap"><div class="me-dot"></div></div>', iconSize: [22, 22] }),
                             interactive: false, keyboard: false, zIndexOffset: 1000 }).addTo(N.map);
      N.acc = L.circle(ll, { radius: 1, stroke: false, fillColor: "#3b5bfd", fillOpacity: 0.1, interactive: false }).addTo(N.map);
      N.ring = L.circle(ll, { radius: N.radius, color: "#3b5bfd", weight: 1.5, opacity: .6, dashArray: "6 6", fillColor: "#3b5bfd", fillOpacity: .04, interactive: false }).addTo(N.map);
    }
    N.me.setLatLng(ll); N.acc.setLatLng(ll).setRadius(N.pos.acc || 1); N.ring.setLatLng(ll).setRadius(N.radius);
  }

  function moved(a, b) {
    const dy = (a.lat - b.lat) * 111320, dx = (a.lon - b.lon) * 111320 * Math.cos(a.lat * Math.PI / 180);
    return Math.hypot(dx, dy);
  }

  async function fetchNearby(force) {
    if (N.busy) return;
    if (!force && N.lastFetch && moved(N.pos, N.lastFetch) < 30) {
      setStatus(N.pos.manual ? "Around the chosen point" : `Live · accurate to ${Math.round(N.pos.acc)} m`, !N.pos.manual); return;
    }
    N.busy = true;
    try {
      const p = N.pos;
      const r = await api("GET", `/api/nearby?lat=${p.lat.toFixed(6)}&lon=${p.lon.toFixed(6)}&r=${N.radius}`);
      N.lastFetch = { lat: p.lat, lon: p.lon };
      N.list = r.students;
      setStatus(p.manual ? "Around the chosen point" : `Live · accurate to ${Math.round(p.acc)} m`, !p.manual);
      drawMarkers(); renderList();
      if (N.current) { const s = N.list.find((x) => x.id === N.current.id); if (s) { N.current = s; fillDirection(s); } }
    } catch (e) { setStatus(e.message); }
    finally { N.busy = false; }
  }

  function drawMarkers() {
    N.layer.clearLayers(); N.markers = {};
    for (const s of N.list) {
      const m = L.marker([s.lat, s.lon], { icon: pinIcon(s.full_name, !!s.last_visit, N.current && N.current.id === s.id), riseOnHover: true }).addTo(N.layer);
      m.bindTooltip(s.full_name.replace(/\s*\(demo\)/, ""), { direction: "top", offset: [0, -36] });
      m.on("click", () => openStudent(s));
      N.markers[s.id] = m;
    }
    const todo = N.list.filter((s) => !s.last_visit).length;
    $("#st-in").textContent = N.list.length; $("#st-todo").textContent = todo; $("#st-done").textContent = N.list.length - todo;
  }

  function renderList() {
    const ul = $("#list"); ul.replaceChildren();
    const rows = N.list.filter((s) =>
      (N.filter === "all" || (N.filter === "done") === !!s.last_visit) &&
      (!N.q || [s.full_name, s.group_name, s.address, s.student_no].join(" ").toLowerCase().includes(N.q)));
    if (!rows.length) {
      ul.append(el("li", { class: "empty" }, icon("map-pin"),
        N.list.length ? "No one matches that filter." : (N.pos ? `No students within ${fmtDist(N.radius)}. Try a wider radius.` : "Waiting for a position…")));
      return;
    }
    rows.forEach((s, i) => {
      const arrow = icon("navigation-2"); arrow.style.transform = `rotate(${s.bearing}deg)`;
      const li = el("li", { tabindex: "0", class: N.current && N.current.id === s.id ? "sel" : "",
          onclick: () => openStudent(s), onkeydown: (e) => { if (e.key === "Enter") openStudent(s); },
          onmouseenter: () => N.markers[s.id] && N.markers[s.id].openTooltip(), onmouseleave: () => N.markers[s.id] && N.markers[s.id].closeTooltip() },
        avatar(s.full_name, s.last_visit ? "done" : "todo"),
        el("div", { class: "who" },
          el("div", { class: "name" }, s.full_name),
          el("div", { class: "sub" }, s.last_visit ? `Visited ${relTime(s.last_visit)}` : [s.group_name, s.address].filter(Boolean).join(" · "))),
        el("div", { class: "dist" }, el("b", null, fmtDist(s.distance)), el("span", { class: "dir" }, arrow, dirName(s.bearing))));
      li.style.animationDelay = Math.min(i, 12) * 25 + "ms";
      ul.append(li);
    });
  }

  function fillDirection(s) {
    $("#d-dist").textContent = fmtDist(s.distance) + " away";
    $("#d-dir").textContent = `Head ${dirName(s.bearing)} from ${N.pos && N.pos.manual ? "the chosen point" : "where you are"}`;
    $("#d-arrow").style.transform = `rotate(${s.bearing}deg)`;
  }

  async function openStudent(s) {
    const prev = N.current; N.current = s;
    if (prev && N.markers[prev.id]) N.markers[prev.id].setIcon(pinIcon(prev.full_name, !!prev.last_visit, false));
    if (N.markers[s.id]) N.markers[s.id].setIcon(pinIcon(s.full_name, !!s.last_visit, true));
    try {
      const d = await api("GET", `/api/students/${s.id}`);
      const done = d.visits.length > 0;
      $("#d-avatar").replaceWith(Object.assign(avatar(d.full_name, "xl " + (done ? "done" : "todo")), { id: "d-avatar" }));
      $("#d-name").textContent = d.full_name;
      $("#d-group").textContent = d.group_name || "No group"; $("#d-no").textContent = d.student_no;
      const st = $("#d-status"); st.className = "status-pill " + (done ? "done" : "todo"); st.textContent = done ? "Visited" : "Not visited";
      fillDirection(s);
      $("#d-address").textContent = d.address || "—";
      $("#d-phone").textContent = d.phone || "—";
      $("#d-notes").textContent = d.notes || "—";
      const call = $("#d-call");
      if (d.phone) call.href = "tel:" + d.phone.replace(/[^+\d]/g, ""); else call.removeAttribute("href");
      $("#d-copy").onclick = async () => {
        try { await navigator.clipboard.writeText(d.address); toast("Address copied"); } catch (_) { toast("Couldn't copy on this device"); }
      };
      const ol = $("#d-visits"); ol.replaceChildren();
      if (!d.visits.length) ol.append(el("li", { class: "none" }, el("small", null, "Nobody has visited yet")));
      for (const v of d.visits) ol.append(el("li", null, el("b", null, v.full_name || v.username), el("small", null, fmtTime(v.at)), v.note ? el("p", null, v.note) : null));
      show($("#p-list"), false); show($("#p-detail"));
      $("#p-detail").scrollTop = 0;
      if (mobile()) $("#v-map").classList.add("full");
      else N.map.flyTo([s.lat, s.lon], Math.max(N.map.getZoom(), 16), { duration: .5 });
    } catch (e) { toast(e.message); }
  }
  $("#b-close").addEventListener("click", () => {
    if (N.current && N.markers[N.current.id]) N.markers[N.current.id].setIcon(pinIcon(N.current.full_name, !!N.current.last_visit, false));
    N.current = null; show($("#p-detail"), false); show($("#p-list")); renderList();
  });
  $("#f-visit").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    if (!N.current) return;
    try {
      await api("POST", `/api/students/${N.current.id}/visit`, { note: ev.target.note.value });
      ev.target.reset(); toast("Visit saved");
      N.current.last_visit = Date.now() / 1000;
      await openStudent(N.current); fetchNearby(true);
    } catch (e) { toast(e.message); }
  });

  // ------------------------------------------------------------ admin
  const A = { map: null, pin: null, editing: null, timer: null };
  const ACTIONS = {
    login: "Signed in", login_failed: "Failed sign-in", login_blocked: "Sign-in blocked", "2fa_failed": "Wrong code",
    password_ok: "Password accepted", password_changed: "Changed password", nearby: "Searched nearby",
    view_student: "Opened student", visit: "Logged a visit", import: "Imported file", export: "Exported students",
    student_added: "Added student", student_updated: "Edited student", student_deleted: "Deleted student",
    user_created: "Created account", user_reset: "Reset account", user_disable: "Disabled account",
    user_enable: "Enabled account", setup: "Site set up", access_link_created: "Created access link",
    access_link_used: "Access link opened", access_revoked: "Removed access"
  };
  const actionDot = (a) => /fail|block|delete|disable|revoked/.test(a) ? "warn" : /visit|login$|added/.test(a) ? "ok" : "";

  function initAdmin() { show($("#v-admin")); loadStats(); }

  $$(".side button").forEach((t) => t.addEventListener("click", () => openTab(t.dataset.tab)));
  function openTab(tab) {
    $$(".side button").forEach((x) => x.classList.toggle("on", x.dataset.tab === tab));
    $$(".tabpane").forEach((p) => show(p, p.id === "t-" + tab));
    ({ overview: loadStats, students: loadStudents, users: loadUsers, audit: loadAudit, access: loadInvites })[tab]?.();
  }

  async function loadStats() {
    try {
      const r = await api("GET", "/api/admin/stats");
      $("#o-students").textContent = r.students; $("#o-missing").textContent = r.missing;
      $("#o-week").textContent = r.week_visits; $("#o-staff").textContent = r.staff;
      const placed = r.students - r.missing, pct = r.students ? Math.round(placed / r.students * 100) : 0;
      const vpct = r.students ? Math.round(r.visited / r.students * 100) : 0;
      requestAnimationFrame(() => { $("#o-bar").style.width = pct + "%"; $("#o-bar2").style.width = vpct + "%"; });
      $("#o-cov").textContent = `${placed} of ${r.students} students have a home location (${pct}%).`;
      $("#o-cov2").textContent = `${r.visited} of ${r.students} students (${vpct}%).`;
      const ul = $("#o-recent"); ul.replaceChildren();
      if (!r.recent.length) ul.append(el("li", { class: "muted" }, "Nothing yet"));
      for (const a of r.recent) ul.append(el("li", null, el("span", { class: "dot " + actionDot(a.action) }),
        el("span", null, el("b", null, a.username || "System"), " · ", ACTIONS[a.action] || a.action, a.detail && a.action !== "nearby" ? ` · ${a.detail}` : ""),
        el("span", { class: "when" }, relTime(a.at))));
    } catch (e) { toast(e.message); }
  }

  $("#s-q").addEventListener("input", () => { clearTimeout(A.timer); A.timer = setTimeout(loadStudents, 250); });
  async function loadStudents() {
    try {
      const r = await api("GET", "/api/admin/students?q=" + encodeURIComponent($("#s-q").value));
      $("#s-count").textContent = `${r.total} students · ${r.no_location} without a location`;
      const tb = $("#s-rows"); tb.replaceChildren();
      if (!r.students.length) tb.append(el("tr", null, el("td", { colspan: "5", class: "empty" }, "No students found")));
      for (const s of r.students) {
        tb.append(el("tr", null,
          el("td", null, el("div", { class: "person" }, avatar(s.full_name, "", hueFor(s.group_name || s.full_name)),
            el("div", null, el("b", null, s.full_name), el("small", null, s.student_no)))),
          el("td", null, s.group_name ? el("span", { class: "chip" }, s.group_name) : "—"),
          el("td", { class: "muted" }, s.address || "—"),
          el("td", null, s.lat === null ? el("span", { class: "warn-text" }, icon("map-pin"), "Missing") : el("span", { class: "ok-text" }, icon("check"), "Placed")),
          el("td", { class: "td-actions" }, el("button", { class: "btn sm", onclick: () => editStudent(s) }, icon("pencil"), "Edit"))));
      }
    } catch (e) { toast(e.message); }
  }

  function openDrawer(on) { show($("#scrim"), on); show($("#f-student"), on); }
  function editStudent(s) {
    A.editing = s;
    const f = $("#f-student"); f.reset();
    $("#ed-title").textContent = s ? "Edit student" : "Add student";
    for (const k of ["student_no", "full_name", "group_name", "phone", "address", "lat", "lon", "notes"])
      f[k].value = s && s[k] !== null && s[k] !== undefined ? s[k] : "";
    f.student_no.readOnly = !!s;
    show($("#b-delete"), !!s); $("#e-student").textContent = "";
    openDrawer(true);
    if (!A.map) {
      A.map = newMap("edmap", 13, { zoomControl: true });
      A.map.on("click", (e) => { f.lat.value = e.latlng.lat.toFixed(6); f.lon.value = e.latlng.lng.toFixed(6); placePin(false); });
    }
    setTimeout(() => { A.map.invalidateSize(); placePin(true); }, 60);
    setTimeout(() => (s ? f.full_name : f.student_no).focus(), 80);
  }
  function placePin(centre) {
    const f = $("#f-student"), lat = parseFloat(f.lat.value), lon = parseFloat(f.lon.value);
    if (A.pin) { A.map.removeLayer(A.pin); A.pin = null; }
    if (isFinite(lat) && isFinite(lon)) {
      A.pin = L.marker([lat, lon], { icon: pinIcon(f.full_name.value || "?", false, false) }).addTo(A.map);
      if (centre) A.map.setView([lat, lon], 16);
    } else if (centre) A.map.setView(CENTRE, 13);
  }
  ["lat", "lon"].forEach((k) => $("#f-student")[k].addEventListener("change", () => placePin(true)));
  $("#b-new").addEventListener("click", () => editStudent(null));
  ["#b-cancel", "#b-cancel2", "#scrim"].forEach((s) => $(s).addEventListener("click", () => openDrawer(false)));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#f-student").classList.contains("hidden")) openDrawer(false); });
  $("#f-student").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const f = ev.target, body = {};
    for (const k of ["student_no", "full_name", "group_name", "phone", "address", "lat", "lon", "notes"]) body[k] = f[k].value;
    try {
      const r = await api("POST", "/api/admin/students", body);
      toast(r.result === "added" ? "Student added" : "Changes saved"); openDrawer(false); loadStudents();
    } catch (e) { $("#e-student").textContent = e.message; }
  });
  $("#b-delete").addEventListener("click", async () => {
    if (!A.editing) return;
    const b = $("#b-delete");
    if (b.dataset.confirm !== "1") {
      b.dataset.confirm = "1"; b.lastChild.textContent = "Click again to delete";
      setTimeout(() => { b.dataset.confirm = ""; b.lastChild.textContent = "Delete"; }, 4000); return;
    }
    try {
      await api("DELETE", `/api/admin/students/${A.editing.id}`);
      b.dataset.confirm = ""; b.lastChild.textContent = "Delete";
      toast("Student deleted"); openDrawer(false); loadStudents();
    } catch (e) { toast(e.message); }
  });
  $("#b-export").addEventListener("click", () => { location.href = "/api/admin/export"; });

  $("#b-template").addEventListener("click", () => {
    const csv = "﻿student_no,full_name,group_name,phone,address,lat,lon,notes\nST-001,Karimov Aziz,TL-21,+998 90 123 45 67,\"Bobur shoh ko'chasi, 54\",40.78361,72.34452,\n";
    const a = el("a", { href: URL.createObjectURL(new Blob([csv], { type: "text/csv" })), download: "students-template.csv" });
    document.body.append(a); a.click(); a.remove();
  });
  const drop = $("#drop"), fileIn = $("#i-file");
  fileIn.addEventListener("change", () => { $("#drop-name").textContent = fileIn.files[0] ? fileIn.files[0].name : "Drop a spreadsheet here, or click to choose"; });
  ["dragenter", "dragover"].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add("over"); }));
  ["dragleave", "drop"].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
  drop.addEventListener("drop", (e) => { if (e.dataTransfer.files.length) { fileIn.files = e.dataTransfer.files; fileIn.dispatchEvent(new Event("change")); } });
  function parseCsv(text) {
    const first = text.split(/\r?\n/, 1)[0];
    const delim = [";", "\t", ","].map((d) => [d, first.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
    const rows = []; let row = [], cell = "", q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
      else if (c === '"') q = true;
      else if (c === delim) { row.push(cell); cell = ""; }
      else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
      else cell += c;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }
  function loadScript(src) {
    return new Promise((ok, fail) => { const s = el("script", { src }); s.onload = ok; s.onerror = fail; document.head.append(s); });
  }
  async function readRows(file) {
    if (/\.(xlsx|xlsm)$/i.test(file.name)) {
      if (!window.readXlsxFile) await loadScript("/static/vendor/read-excel-file.min.js");
      let res = await window.readXlsxFile(file);
      if (res.length && !Array.isArray(res[0]) && res[0].data) res = res[0].data;   // newer versions return sheets
      return res.map((r) => r.map((v) => (v instanceof Date ? v.toISOString().slice(0, 10) : v)));
    }
    return parseCsv((await file.text()).replace(/^\ufeff/, ""));
  }
  $("#b-import").addEventListener("click", async () => {
    const file = fileIn.files[0], out = $("#i-result");
    if (!file) { toast("Choose a file first"); return; }
    if (file.size > 10e6) { toast("That file is larger than 10 MB"); return; }
    try {
      const rows = await readRows(file);
      const r = await api("POST", "/api/admin/import", { filename: file.name, rows });
      out.replaceChildren(...[el("b", null, `${r.added} added · ${r.updated} updated · ${r.error_count} with problems`),
        r.errors.length ? el("ul", null, r.errors.map((x) => el("li", null, x))) : null].filter(Boolean));
      show(out); toast("Import finished");
    } catch (e) { out.replaceChildren(el("span", { class: "err" }, e.message || "Couldn't read that file. Use .xlsx or .csv.")); show(out); }
  });

  // access links
  $("#f-invite").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    try {
      const r = await api("POST", "/api/admin/invites", { label: f.label.value, hours: +f.hours.value });
      const box = $("#inv-msg"), input = el("input", { value: r.link, readonly: "readonly", class: "linkbox" });
      box.replaceChildren(el("b", null, `Access link for ${f.label.value.trim()}`),
        el("div", { class: "row" }, input, el("button", { class: "btn primary", type: "button", onclick: async () => {
          try { await navigator.clipboard.writeText(r.link); toast("Link copied"); } catch (_) { input.select(); } } }, icon("copy"), "Copy")),
        el("p", { class: "muted" }, `Send it privately to that person. It works once, on one device, within ${r.hours} hours. After that it shows "Page not found" like every other address. It won't be shown again.`));
      show(box); f.reset(); loadInvites();
    } catch (e) { toast(e.message); }
  });
  async function loadInvites() {
    try {
      const r = await api("GET", "/api/admin/invites"), tb = $("#inv-rows"); tb.replaceChildren();
      for (const x of r.invites) {
        const expired = x.pending && x.expires < Date.now() / 1000;
        const status = x.revoked ? el("span", { class: "warn-text" }, icon("ban"), "Revoked")
          : x.used_at ? el("span", { class: "ok-text" }, icon("shield-check"), `In use since ${relTime(x.used_at)}`)
          : expired ? el("span", { class: "muted" }, "Expired, never opened")
          : el("span", { class: "muted" }, `Not opened yet · expires ${fmtTime(x.expires)}`);
        tb.append(el("tr", null, el("td", null, el("b", null, x.label), el("br"), el("small", { class: "muted" }, `by ${x.by} · ${fmtTime(x.created)}`)),
          el("td", null, status),
          el("td", { class: "td-actions" }, x.revoked || expired ? null : el("button", { class: "btn sm", onclick: async () => {
            try { await api("POST", `/api/admin/invites/${x.id}/revoke`); toast("Access removed"); loadInvites(); } catch (e) { toast(e.message); } } }, icon("ban"), "Revoke"))));
      }
    } catch (e) { toast(e.message); }
  }

  function showTempPassword(username, pw) {
    const m = $("#u-msg");
    m.replaceChildren(el("b", null, `Temporary password for ${username}`), el("br"), el("code", null, pw),
      el("p", { class: "muted" }, "Give it to them in person. At first sign-in they'll link an authenticator app and choose their own password. It won't be shown again."));
    show(m);
  }
  $("#f-user").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    try {
      const r = await api("POST", "/api/admin/users", { username: f.username.value, full_name: f.full_name.value, role: f.role.value });
      showTempPassword(f.username.value.trim().toLowerCase(), r.temp_password); f.reset(); loadUsers();
    } catch (e) { toast(e.message); }
  });
  async function loadUsers() {
    try {
      const r = await api("GET", "/api/admin/users"), tb = $("#u-rows"); tb.replaceChildren();
      for (const u of r.users) {
        const act = (action, label, ic) => el("button", { class: "btn sm", onclick: async () => {
          try { const x = await api("POST", `/api/admin/users/${u.id}/${action}`); if (x.temp_password) showTempPassword(u.username, x.temp_password); else toast("Done"); loadUsers(); }
          catch (e) { toast(e.message); } } }, icon(ic), label);
        const status = !u.active ? el("span", { class: "warn-text" }, icon("ban"), "Disabled")
          : !u.totp_on ? el("span", { class: "muted" }, "Waiting for first sign-in")
          : el("span", { class: "ok-text" }, icon("shield-check"), "Active");
        tb.append(el("tr", null,
          el("td", null, el("div", { class: "person" }, avatar(u.full_name || u.username, "", hueFor(u.username)),
            el("div", null, el("b", null, u.full_name || u.username), el("small", null, u.username)))),
          el("td", null, el("span", { class: "chip" }, u.role)), el("td", null, status),
          el("td", { class: "td-actions" }, el("div", { class: "row end" },
            act("reset", "Reset", "rotate-ccw"), u.active ? act("disable", "Disable", "ban") : act("enable", "Enable", "check")))));
      }
    } catch (e) { toast(e.message); }
  }
  $("#b-audit").addEventListener("click", loadAudit);
  async function loadAudit() {
    try {
      const r = await api("GET", "/api/admin/audit"), tb = $("#a-rows"); tb.replaceChildren();
      for (const a of r.audit) tb.append(el("tr", null, el("td", { class: "muted" }, fmtTime(a.at)), el("td", null, el("b", null, a.username || "—")),
        el("td", null, el("span", { class: "row" }, el("span", { class: "dot " + actionDot(a.action) }), ACTIONS[a.action] || a.action)),
        el("td", { class: "muted" }, a.detail), el("td", { class: "muted" }, a.ip || "")));
    } catch (e) { toast(e.message); }
  }

  // ------------------------------------------------------------ start
  async function boot() {
    let me;
    try { me = await api("GET", "/api/me"); } catch (_) { showAuth("#f-login"); return; }
    ME = me;
    try { HAS_MAP = (await fetch("/map.pmtiles", { method: "HEAD", credentials: "same-origin" })).ok; } catch (_) {}
    $$(".app-name").forEach((e) => (e.textContent = me.app_name));
    document.title = me.app_name;
    if (me.must_change_pw) { showAuth("#f-pw"); return; }
    show($("#v-login"), false); show($("#topbar"));
    $("#me-avatar").replaceWith(Object.assign(avatar(me.full_name || me.username, "", hueFor(me.username)), { id: "me-avatar" }));
    $("#me-name").textContent = me.full_name || me.username; $("#me-role").textContent = me.role;
    show($("#n-admin"), me.role === "admin");
    const isAdmin = location.pathname === "/admin" && me.role === "admin";
    $("#n-map").classList.toggle("on", !isAdmin); $("#n-admin").classList.toggle("on", isAdmin);
    if (isAdmin) initAdmin(); else initNearby();
  }
  boot();
})();
