// Festival Seva — single-page app (static) backed by Supabase.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import * as WV from "./waivers.js?v=26";
import * as RR from "./recipe-rules.js?v=30";

const C = window.FS_CONFIG || {};
const configured = !!(C.supabaseUrl && C.supabaseAnonKey);
const remembering = () => { try { return localStorage.getItem("fs_remember") !== "0"; } catch { return true; } };
const authStorage = {
  getItem: (k) => { try { return localStorage.getItem(k) ?? sessionStorage.getItem(k); } catch { return null; } },
  setItem: (k, v) => { try { const keep = remembering(); (keep ? localStorage : sessionStorage).setItem(k, v); (keep ? sessionStorage : localStorage).removeItem(k); } catch {} },
  removeItem: (k) => { try { localStorage.removeItem(k); sessionStorage.removeItem(k); } catch {} },
};
const sb = configured ? createClient(C.supabaseUrl, C.supabaseAnonKey, { auth: { flowType: "pkce", detectSessionInUrl: true, persistSession: true, autoRefreshToken: true, storage: authStorage } }) : null;
// Profiles used on this device, so people choose who signs in instead of being signed in automatically.
const getProfiles = () => { try { return JSON.parse(localStorage.getItem("fs_profiles") || "[]"); } catch { return []; } };
const setProfiles = (l) => { try { localStorage.setItem("fs_profiles", JSON.stringify(l.slice(0, 6))); } catch {} };
function rememberProfile(user, profile) {
  if (!user || !remembering()) return;
  const m = user.app_metadata?.provider || (user.identities?.[0]?.provider) || "email";
  const p = { id: user.id, email: user.email, name: profile?.name || user.user_metadata?.full_name || user.email, avatar: user.user_metadata?.avatar_url || null, method: m === "google" ? "google" : "email" };
  setProfiles([p, ...getProfiles().filter((x) => x.id !== user.id)]);
}
const gisOff = () => { try { window.google?.accounts?.id?.disableAutoSelect(); } catch {} };
// Remember where to return after an emailed link or Google redirect, without putting anything in the link itself.
const AUTH_BACK = () => location.origin + "/";
const rememberReturn = (hash) => { try { localStorage.setItem("fs_return", hash || location.hash || "#/"); } catch {} };
// Never leave sign-in codes or keys in the address bar, where they could be copied or shared.
function scrubAuthFromUrl() {
  const q = new URLSearchParams(location.search), hasQ = ["code", "error", "error_description", "token_hash", "type"].some((k) => q.has(k));
  const hasHash = /access_token=|refresh_token=|provider_token=|error_description=/.test(location.hash);
  if (!hasQ && !hasHash) return;
  ["code", "error", "error_code", "error_description", "token_hash", "type"].forEach((k) => q.delete(k));
  let ret = "#/"; try { ret = localStorage.getItem("fs_return") || "#/"; localStorage.removeItem("fs_return"); } catch {}
  const qs = q.toString();
  history.replaceState(null, "", location.pathname + (qs ? "?" + qs : "") + (hasHash ? ret : (location.hash || ret)));
}
const app = document.getElementById("app");
const S = { user: null, profile: null, orgs: [], festivals: new Set(), appAdmin: false, logAdmin: false, live: [] };

// ---------- tiny helpers ----------
// Let append/replaceChildren skip empty slots (null, undefined, false) so optional parts never print "null".
for (const m of ["append", "prepend", "replaceChildren"]) { const o = Element.prototype[m]; Element.prototype[m] = function (...k) { return o.apply(this, k.flat().filter((x) => x != null && x !== false)); }; }
const h = (t, a = {}, ...kids) => {
  const e = document.createElement(t);
  for (const [k, v] of Object.entries(a || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k === "text") e.textContent = v;
    else if (k === "value") e.value = v;
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const c of kids.flat()) { if (c == null || c === false) continue; e.append(c.nodeType ? c : document.createTextNode(String(c))); }
  return e;
};
const toast = (m) => { const t = h("div", { class: "toast", role: "status", text: m }); document.body.append(t); setTimeout(() => t.remove(), 3400); };
const run = async (p) => { const { data, error } = await p; if (error) throw error; return data; };
const friendly = (m) => /coerce the result to a single JSON object|0 rows/i.test(m || "") ? "That item isn't available to your account. You may need an invite to the group, or it was removed." : /row-level security|permission denied/i.test(m || "") ? "Your role in this group doesn't allow that. Ask a group admin." : m;
const oops = (e) => { console.error(e); toast(e?.message ? "Sorry: " + friendly(e.message) : "Something went wrong"); };
const fold = (s) => String(s || "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const num = (v) => { const n = parseFloat(String(v ?? "").replace(",", ".")); return isFinite(n) ? n : 0; };
const fmtN = (n, d = 0) => (Math.round(n * 10 ** d) / 10 ** d).toLocaleString();
const fmtDate = (s, opt = { weekday: "short", month: "short", day: "numeric", year: "numeric" }) => s ? new Date(s).toLocaleDateString(undefined, opt) : "Date not set";
const fmtTime = (s) => s ? new Date(s).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : "";
const go = (hash) => { if (location.hash === hash) render(); else location.hash = hash; };
const field = (label, input, hint) => h("label", {}, label, input, hint ? h("span", { class: "note", text: hint }) : null);
const inp = (attrs) => h("input", { type: "text", ...attrs });
const sel = (opts, value, attrs = {}) => { const s = h("select", attrs); for (const o of opts) { const [v, l] = Array.isArray(o) ? o : [o, o]; s.append(h("option", { value: v, text: l, selected: String(v) === String(value) || null })); } return s; };
const empty = (title, text, ...actions) => h("div", { class: "empty" }, h("h3", { text: title }), text ? h("p", { class: "note", text }) : null, h("div", { class: "row" }, actions));
const myRole = (orgId) => S.orgs.find((o) => o.id === orgId)?.role || null;
const isLeader = (orgId) => ["admin", "leader"].includes(myRole(orgId));
// Who may run one program: the group's leaders, that festival's own admins, and the two site admin accounts.
const canRun = (ev) => isLeader(ev.org_id) || S.festivals.has(ev.id) || S.logAdmin;
const canDelete = (ev) => myRole(ev.org_id) === "admin" || S.logAdmin;
const inGroup = (ev) => S.orgs.some((o) => o.id === ev.org_id);
const cleanup = () => { for (const ch of S.live) try { sb.removeChannel(ch); } catch {} S.live = []; };
const publicUrl = (path) => path ? (/^https?:/.test(path) ? path : sb.storage.from("media").getPublicUrl(path).data.publicUrl) : null;
async function upload(file) {
  if (!S.user) throw new Error("Sign in to upload");
  if (file.size > 8 * 1024 * 1024) throw new Error("Please choose a picture under 8 MB");
  const path = `${S.user.id}/${Date.now()}-${file.name.replace(/[^\w.-]+/g, "_")}`;
  await run(sb.storage.from("media").upload(path, file, { upsert: false, contentType: file.type }));
  return path;
}
const copy = async (text) => { try { await navigator.clipboard.writeText(text); toast("Copied"); } catch { prompt("Copy this:", text); } };
const wa = (text) => "https://wa.me/?text=" + encodeURIComponent(text);

// ---------- event knowledge ----------
const KINDS = [
  ["Sunday Feast", "Weekly program with kirtan, class and feast"],
  ["Janmashtami", "Appearance of Lord Krishna"],
  ["Radhastami", "Appearance of Srimati Radharani"],
  ["Gaura Purnima", "Appearance of Sri Caitanya Mahaprabhu"],
  ["Govardhan Puja", "Annakuta, hill of prasadam"],
  ["Ratha Yatra", "Chariot festival, parade and fair"],
  ["Nrsimha Caturdasi", "Appearance of Lord Nrsimhadeva"],
  ["Diwali", "Festival of lights, Damodara month"],
  ["Bhakti Vriksha", "Kirtan, class and prasadam together"],
  ["Home program", "Kirtan and prasadam at a devotee's home"],
  ["Kirtan festival", "Extended kirtan program"],
  ["Book festival", "Book table, distribution and outreach"],
  ["Other", "Any other program"],
];
// Book festivals link out to sankirtan.net, the full book distribution app.
const bookLink = (kind) => kind !== "Book festival" ? null : h("div", { class: "info book-link" }, h("p", {}, h("strong", { text: "Book distribution: " }), "sankirtan.net has the tools for going out with books, counting them and making reports."),
  h("a", { class: "btn blue small", href: "https://www.sankirtan.net", target: "_blank", rel: "noopener" }, "Open sankirtan.net ↗"));
const FASTING = {
  "Janmashtami": "Traditionally devotees fast until midnight, then the feast is served after the midnight arati. Plan a light fast-day menu (no grains or beans) for anyone who needs to eat earlier.",
  "Radhastami": "Traditionally devotees fast until noon. Serve the feast after the noon arati.",
  "Gaura Purnima": "Traditionally devotees fast until moonrise. Plan the feast for after moonrise in your location.",
  "Nrsimha Caturdasi": "Traditionally devotees fast until dusk. Plan the feast for after sunset.",
  "Ekadasi": "No grains or beans on Ekadasi. Break the fast the next day within the local break-fast window.",
};

// Calculation engine: headcount x per-person rate x adjustments. Defaults are editable per event in settings.
function calc(ev) {
  const s = ev.settings || {};
  const N = Math.max(0, Math.round(num(ev.expected)));
  const kids = Math.round(N * num(ev.kids_pct ?? 15) / 100), adults = N - kids;
  const hours = num(ev.hours) || 3;
  const buffer = num(s.buffer ?? (ev.kind === "Sunday Feast" ? 15 : 10)) / 100;
  const plates = Math.ceil((adults + 0.5 * kids) * (1 + buffer));
  const hot = !!s.hot;
  const waterGal = N * hours / 8 * (hot ? 1.5 : 1);
  const perCar = ev.setting === "rural" ? 1.75 : ev.setting === "urban" ? 3 : 2.75;
  const cars = Math.ceil(N / perCar);
  const toilets = N < 50 ? (N >= 20 ? 1 : 0) : Math.ceil(N / 50);
  const accessible = toilets ? Math.max(1, Math.ceil(toilets * 0.05)) : 0;
  const vol = {
    Kitchen: Math.max(1, Math.ceil(plates / 40)),
    Serving: Math.max(1, Math.ceil(N / 50)),
    Greeting: Math.max(1, Math.ceil(N / 100)),
    Parking: cars > 20 ? Math.ceil(cars / 75) : 0,
    Cleanup: Math.max(1, Math.ceil(N / 75)),
  };
  return {
    N, kids, adults, plates, hours, buffer, cars, acres: cars / 150, toilets, accessible,
    waterGal, waterCases: Math.ceil(waterGal * 128 / 16.9 / 24),
    riceKg: plates * 0.065, sabjiKg: plates * 0.113, dalL: plates * 0.27,
    plateSets: Math.ceil(plates * 1.1), trashBags: Math.ceil(N / 25) + 2,
    vol, volTotal: Object.values(vol).reduce((a, b) => a + b, 0),
  };
}

function starterTasks(ev) {
  const n = num(ev.expected), big = n > 200, pub = ev.visibility === "public";
  const T = [
    ["Logistics", "Confirm venue and access times", -30],
    ["Logistics", "Plan parking and signs", -14, n > 40],
    ["Logistics", "Drinking water and containers", -7],
    ["Logistics", "Restrooms: count and accessible unit", -14, n > 50],
    ["Logistics", "Sound system, kirtan instruments, lights", -7],
    ["Logistics", "City permits (park, street, food, noise)", -45, big || ev.kind === "Ratha Yatra"],
    ["Logistics", "Insurance certificate for the venue", -30, big],
    ["Logistics", "First aid kit and emergency contacts", -3],
    ["Prasadam", "Choose the menu", -21],
    ["Prasadam", "Shopping list and orders", -7],
    ["Prasadam", "Cooking schedule and cooks", -7],
    ["Prasadam", "Plates, cups, spoons, napkins, serving tables", -5],
    ["Deities", "Garlands and flowers ordered", -5],
    ["Deities", "Altar decoration and arati schedule", -3],
    ["People", "Choose team leaders and assistants", -21],
    ["People", "Volunteer call", -14],
    ["Outreach", "Flyer or invitation", -21],
    ["Outreach", "Post the guest page and RSVP link", -14, ev.visibility !== "private"],
    ["Outreach", "Book table and distributors", -7, n > 30],
    ["Clean-up", "Clean-up crew and trash plan", -3],
  ];
  const d = ev.starts_at ? new Date(ev.starts_at) : null;
  return T.filter((t) => t[3] !== false).map((t, i) => ({
    event_id: ev.id, area: t[0], title: t[1], sort: i,
    due: d ? new Date(d.getTime() + t[2] * 864e5).toISOString().slice(0, 10) : null,
  }));
}
const starterTeams = (ev) => {
  const c = calc(ev);
  return Object.entries(c.vol).filter(([, v]) => v > 0).map(([k, v]) => ({ event_id: ev.id, name: k, notes: `About ${v} volunteer${v > 1 ? "s" : ""} suggested` }));
};

// ---------- RSVP helpers ----------
const people = (r) => num(r.adults) + num(r.kids);
function rsvpTotals(rs) {
  const t = { going: 0, maybe: 0, no: 0, adults: 0, kids: 0, checked: 0, replies: rs.length, recent: 0 };
  const day = Date.now() - 864e5;
  for (const r of rs) {
    const st = r.status || "going";
    if (st === "going") { t.going += people(r); t.adults += num(r.adults); t.kids += num(r.kids); }
    else if (st === "maybe") t.maybe += people(r); else t.no += people(r);
    if (r.checked_in) t.checked += people(r);
    if (new Date(r.created_at).getTime() > day) t.recent++;
  }
  return t;
}
const STATUS = { going: ["Going", "ok"], maybe: ["Maybe", ""], no: ["Can't come", "red"] };
const bar = (val, max) => h("div", { style: "height:10px;border-radius:99px;background:var(--line);overflow:hidden", role: "img", "aria-label": `${val} of ${max}` }, h("div", { style: `height:100%;width:${Math.min(100, max ? val / max * 100 : 0)}%;background:var(--saf2)` }));
function quickRsvpForm(ev, onDone) {
  const name = inp({ required: true, placeholder: "Name", "aria-label": "Name" }), det = detailInputs();
  const adults = inp({ type: "number", min: 0, value: 1, "aria-label": "Adults", style: "width:80px" }), kids = inp({ type: "number", min: 0, value: 0, "aria-label": "Children", style: "width:80px" });
  const st = sel([["going", "Going"], ["maybe", "Maybe"], ["no", "Can't come"]], "going", { "aria-label": "Status", style: "width:auto" });
  const here = h("input", { type: "checkbox" }), arr = arrivalInput(ev, null);
  return h("form", { class: "f", onsubmit: async (e) => {
    e.preventDefault();
    try { await run(sb.from("rsvps").insert({ event_id: ev.id, name: name.value.trim(), ...det.get(), contact: joinContact(det.get().phone, det.get().email), adults: Math.round(num(adults.value)), kids: Math.round(num(kids.value)), status: st.value, arrives_at: arr.get(), checked_in: here.checked, source: "organizer" }));
      toast("RSVP added"); name.value = ""; det.clear(); arr.el.value = ""; onDone && onDone(); } catch (er) { oops(er); }
  } }, field("Name", name), ...det.el,
    h("div", { class: "row" }, h("label", { class: "row", style: "font-weight:500" }, "Adults", adults), h("label", { class: "row", style: "font-weight:500" }, "Children", kids), st, h("label", { class: "row", style: "font-weight:500" }, "Arriving", h("div", { style: "width:170px" }, arr.el)), h("label", { class: "check" }, here, "Here now"), h("button", { class: "btn primary small", type: "submit" }, "Add RSVP")));
}

// ---------- weather and places (Open-Meteo, free, no key) ----------
async function geocode(q) {
  if (!q) return null;
  const r = await fetch("https://geocoding-api.open-meteo.com/v1/search?count=1&language=en&name=" + encodeURIComponent(q.split(",")[0].trim()));
  const j = await r.json();
  const g = j.results?.[0];
  return g ? { lat: g.latitude, lng: g.longitude, label: [g.name, g.admin1, g.country_code].filter(Boolean).join(", ") } : null;
}
const WX = { 0: "Clear", 1: "Mostly clear", 2: "Partly cloudy", 3: "Cloudy", 45: "Fog", 48: "Fog", 51: "Drizzle", 53: "Drizzle", 55: "Drizzle", 61: "Rain", 63: "Rain", 65: "Heavy rain", 71: "Snow", 73: "Snow", 75: "Heavy snow", 80: "Showers", 81: "Showers", 82: "Storms", 95: "Thunderstorm", 96: "Thunderstorm", 99: "Thunderstorm" };
async function weatherBox(lat, lng, dateISO) {
  const box = h("div", { class: "stack" }, h("p", { class: "note", text: "Checking the forecast…" }));
  if (lat == null || lng == null) { box.replaceChildren(h("p", { class: "note", text: "Add a city or address to see the weather." })); return box; }
  try {
    const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&daily=weathercode,temperature_2m_max,temperature_2m_min,precipitation_probability_max&forecast_days=16&timezone=auto&temperature_unit=fahrenheit`);
    const j = await r.json();
    const day = dateISO ? dateISO.slice(0, 10) : null;
    const strip = h("div", { class: "wx" });
    let hit = null;
    j.daily.time.forEach((t, i) => {
      const d = { t, code: j.daily.weathercode[i], hi: j.daily.temperature_2m_max[i], lo: j.daily.temperature_2m_min[i], rain: j.daily.precipitation_probability_max[i] };
      if (t === day) hit = d;
      strip.append(h("div", { class: t === day ? "hit" : null }, fmtDate(t + "T12:00", { weekday: "short", month: "short", day: "numeric" }), h("b", { text: `${Math.round(d.hi)}° / ${Math.round(d.lo)}°` }), WX[d.code] || "", h("span", { style: "display:block", text: `${d.rain ?? 0}% rain` })));
    });
    const msg = hit
      ? h("p", { class: hit.rain >= 40 || hit.hi >= 92 ? "caution" : "info" }, `Event day: ${WX[hit.code] || "Weather"}, ${Math.round(hit.hi)}°F high, ${hit.rain}% chance of rain.`, hit.rain >= 40 ? " Plan tents or an indoor fallback." : "", hit.hi >= 92 ? " Hot day: plan extra water and shade." : "")
      : h("p", { class: "note", text: day ? "The event is more than 16 days away. The forecast will appear here closer to the day." : "Showing the next 16 days." });
    box.replaceChildren(msg, strip, h("p", { class: "note", text: "Forecast from Open-Meteo. Weather can change; check again the day before." }));
  } catch { box.replaceChildren(h("p", { class: "note", text: "The forecast could not be loaded right now." })); }
  return box;
}

// ---------- auth and profile ----------
async function loadMe() {
  if (!sb) return;
  const { data } = await sb.auth.getSession();
  S.user = data.session?.user || null;
  if (!S.user) { S.profile = null; S.orgs = []; S.festivals = new Set(); S.appAdmin = false; S.logAdmin = false; return; }
  const [prof, mem, adm, logAdm, fests] = await Promise.all([
    sb.from("profiles").select("*").eq("id", S.user.id).maybeSingle(),
    sb.from("org_members").select("role, orgs(*)").eq("user_id", S.user.id),
    sb.from("app_admins").select("user_id").eq("user_id", S.user.id).maybeSingle(),
    sb.rpc("is_log_admin"),
    sb.rpc("my_festivals"),
  ]);
  S.profile = prof.data || { id: S.user.id, name: S.user.email, status: "online", plan: "free" };
  rememberProfile(S.user, S.profile);
  S.orgs = (mem.data || []).filter((m) => m.orgs).map((m) => ({ ...m.orgs, role: m.role }));
  S.appAdmin = !!adm.data;
  S.logAdmin = logAdm.data === true;
  S.festivals = new Set(Array.isArray(fests.data) ? fests.data : []);
}
const presence = (p) => {
  if (!p) return ["away", "Away"];
  const fresh = p.last_seen && Date.now() - new Date(p.last_seen).getTime() < 6 * 60e3;
  if (p.status === "hidden" || !fresh) return ["away", "Away"];
  if (p.status === "busy") return ["busy", p.busy_minutes ? `Busy, replies in about ${p.busy_minutes} min` : "Busy"];
  if (p.status === "away") return ["away", "Away"];
  return ["online", "Online"];
};
async function setStatus(status, busy) {
  try {
    await run(sb.from("profiles").update({ status, busy_minutes: busy || null, last_seen: new Date().toISOString() }).eq("id", S.user.id));
    S.profile.status = status; S.profile.busy_minutes = busy || null; drawWho(); toast("Status updated");
  } catch (e) { oops(e); }
}
function drawWho() {
  const who = document.getElementById("who");
  who.replaceChildren();
  if (!sb) return;
  if (!S.user) { who.append(h("a", { class: "btn small ghost on-blue", href: "#/signin" }, "Sign in"), h("a", { class: "btn small primary", href: "#/signup" }, "Create account")); return; }
  const [cls] = presence({ ...S.profile, last_seen: new Date().toISOString() });
  const s = sel([["online", "Online"], ["busy", "Busy"], ["away", "Away"], ["hidden", "Hide my status"]], S.profile.status, { "aria-label": "My status", class: "small", style: "min-height:38px;width:auto;background:#fffdf8;color:#3b2a20" });
  s.onchange = () => {
    if (s.value === "busy") { const m = prompt("About how many minutes until you can reply?", "30"); setStatus("busy", Math.max(1, Math.round(num(m))) || 30); }
    else setStatus(s.value);
  };
  if (S.orgs.length) {
    const cur = (location.hash.match(/#\/org\/([^/]+)/) || [])[1] || "";
    const g = sel([["", S.orgs.length > 1 ? "Switch group…" : "My group…"], ...S.orgs.map((o) => [o.id, o.name])], cur, { "aria-label": "Switch group", style: "min-height:38px;width:auto;max-width:200px;background:#fffdf8;color:#3b2a20" });
    g.onchange = () => { if (g.value) go("#/org/" + g.value); };
    who.append(g);
  }
  if (S.logAdmin) who.append(h("a", { href: "#/rsvps", class: "btn small ghost on-blue", title: "Edit RSVPs in any program" }, "RSVPs"), h("a", { href: "#/activity", class: "btn small ghost on-blue", title: "Visitors, sign-ins and sign-ups" }, "Activity log"));
  who.append(h("a", { href: "#/account", style: "color:#fffdf8;font-weight:600;text-decoration:none", title: "My account" }, (S.profile?.name || "Account").split(" ")[0]), h("span", { class: "dot " + cls, title: "My status" }), s, h("button", { class: "btn small ghost on-blue", onclick: async () => { gisOff(); await sb.auth.signOut(); S.user = null; drawWho(); go("#/signin"); } }, "Sign out"));
}
setInterval(() => { if (S.user && sb) sb.from("profiles").update({ last_seen: new Date().toISOString() }).eq("id", S.user.id).then(() => {}); }, 120e3);

async function acceptInvite() {
  const code = localStorage.getItem("fs_invite"); localStorage.removeItem("fs_invite");
  if (!code) return go("#/");
  try { const id = await run(sb.rpc("join_invite", { code })); await loadMe(); drawWho(); toast("Welcome! You've joined " + (S.orgs.find((o) => o.id === id)?.name || "the group")); go("#/org/" + id); }
  catch (e) { app.replaceChildren(h("div", { class: "pad" }, empty("Couldn't join", e.message, h("a", { class: "btn primary", href: "#/" }, "Go home")))); }
}

// ---------- router ----------
function parse() {
  const raw = location.hash.replace(/^#\/?/, "");
  const [path, qs] = raw.split("?");
  return { parts: path.split("/").filter(Boolean).map(decodeURIComponent), q: new URLSearchParams(qs || "") };
}
// Draw the current page. Refreshing the same page keeps your place; if a slow page finishes after
// you have already moved on, the page you moved to is drawn again so the two never mix.
let drawSeq = 0, drawnHash = null, latestDone = false;
async function render() {
  const mine = ++drawSeq, hash = location.hash, y = hash === drawnHash ? window.scrollY : 0;
  if (hash !== drawnHash) window.scrollTo(0, 0);
  drawnHash = hash; latestDone = false; S.typing = false;
  await drawPage();
  if (mine !== drawSeq) { if (latestDone && hash !== location.hash) render(); return; }
  latestDone = true;
  const jump = { pics: "pictures", disclaimer: "signoff" }, to = Object.keys(jump).find((k) => parse().q.get(k) === "1");
  if (to && !y) document.getElementById(jump[to])?.scrollIntoView({ block: "start" });
  if (y) window.scrollTo(0, y);
  const tab = app.querySelector(".tabs [aria-current=page]"), bar = tab?.parentElement;
  if (bar) bar.scrollLeft = tab.offsetLeft - bar.offsetLeft - (bar.clientWidth - tab.offsetWidth) / 2;
}
// A reply arriving live never wipes a form someone is filling in.
const liveRefresh = () => { if (!S.typing) render(); };
async function drawPage() {
  cleanup();
  const { parts, q } = parse();
  const top = parts[0] || "";
  document.querySelectorAll("#nav a").forEach((a) => a.setAttribute("aria-current", (a.getAttribute("href") === "#/" + top || (top === "" && a.getAttribute("href") === "#/")) ? "page" : "false"));
  if (!sb) return renderSetup();
  try {
    if (top === "e") return await renderGuest(parts[1], q);
    if (/^recipe-?|^eggs$/.test(top)) document.querySelector('#nav a[href="#/recipes"]')?.setAttribute("aria-current", "page");
    if (top === "recipes") return await renderRecipes(q);
    if (top === "recipe") return await renderRecipe(parts[1], q);
    if (top === "eggs") return renderEggs();
    if (top === "recipe-tweak") return await renderRecipeForm(parts[1], true, q);
    if (top === "recipe-new") return await renderRecipeForm(null);
    if (top === "recipe-edit") return await renderRecipeForm(parts[1]);
    if (top === "calendar") return await renderCalendar();
    if (top === "support") return renderSupport();
    if (top === "archive-file") return renderArchiveFile();
    if (top === "signup" || top === "signin") { if (S.user) return go("#/"); return renderSignIn(top === "signup" ? "create" : "signin"); }
    if (top === "join") { localStorage.setItem("fs_invite", parts[1] || ""); if (!S.user) return renderSignIn(); return await acceptInvite(); }
    if (!S.user) return renderSignIn();
    if (localStorage.getItem("fs_invite")) return await acceptInvite();
    if (top === "org-new") return renderOrgNew();
    if (top === "org") return await renderOrg(parts[1], parts[2] || "events");
    if (top === "event-new") return await renderEventForm(parts[1], null);
    if (top === "event") return await renderEvent(parts[1], parts[2] || "plan");
    if (top === "save") return await renderSave(q);
    if (top === "inbox") return await renderInbox();
    if (top === "archive") return await renderArchive();
    if (top === "account") return await renderAccount(q);
    if (top === "rsvps") return await renderRsvpAdmin(parts[1], q);
    if (top === "activity") return await renderActivity(q);
    return await renderHome();
  } catch (e) {
    oops(e);
    app.replaceChildren(h("div", { class: "pad" }, empty("This page could not open", friendly(e.message) || "Please try again.", h("a", { class: "btn primary", href: "#/" }, "Go home"))));
  }
}

function renderSetup() {
  app.replaceChildren(h("div", { class: "head" }, h("h1", { text: "Festival Seva is almost ready" }), h("p", { class: "note", text: "The database connection is not set yet. Add the Supabase project URL and anon key to config.js, then reload." })));
}

// Google's own sign-in button: the Google screen shows festival.launchfield.app, not the database address.
let gisLoading = null;
const loadGis = () => gisLoading ||= new Promise((res, rej) => { const sc = document.createElement("script"); sc.src = "https://accounts.google.com/gsi/client"; sc.async = true; sc.onload = res; sc.onerror = rej; document.head.append(sc); });
const sha256hex = async (t) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)))].map((x) => x.toString(16).padStart(2, "0")).join("");
// One Google setup per page; every Google button on the page shares it (and its one-time nonce).
let gisState = null;
async function gisInit(hint) {
  await loadGis();
  if (!gisState) { const raw = crypto.randomUUID() + crypto.randomUUID(); gisState = { raw, hashed: await sha256hex(raw) }; }
  window.google.accounts.id.initialize({ client_id: C.googleClientId, nonce: gisState.hashed, ux_mode: "popup", itp_support: true, auto_select: false, cancel_on_tap_outside: true, use_fedcm_for_button: false, use_fedcm_for_prompt: true, ...(hint ? { login_hint: hint } : {}),
    callback: async (r) => { const raw = gisState.raw; gisState = null; try { await run(sb.auth.signInWithIdToken({ provider: "google", token: r.credential, nonce: raw })); toast("Signed in with Google"); } catch (e) { oops(e); } } });
  gisOff();
}
function googleButton(text, fallback) {
  const box = h("div", { style: "display:flex;justify-content:center;min-height:44px" });
  (async () => {
    try { await gisInit(); window.google.accounts.id.renderButton(box, { theme: "outline", size: "large", shape: "pill", text, logo_alignment: "left", width: Math.min(340, Math.max(220, box.clientWidth || 300)) }); }
    catch { box.replaceChildren(fallback()); }
  })();
  return box;
}
// Continue as a remembered Google profile: Google asks to confirm that account, nothing happens silently.
async function googleAs(email) {
  try { await gisInit(email); window.google.accounts.id.prompt((n) => { if (n.isNotDisplayed?.() || n.isSkippedMoment?.()) toast("Use the Google button below and pick " + email); }); }
  catch { toast("Use the Google button below and pick " + email); }
}
const PROVIDERS = { google: "Continue with Google", github: "Continue with GitHub", azure: "Continue with Microsoft", apple: "Continue with Apple", facebook: "Continue with Facebook" };
function renderSignIn(startMode) {
  const pending = localStorage.getItem("fs_invite");
  let mode = startMode || (parse().parts[0] === "signup" ? "create" : "signin");
  const back = AUTH_BACK();
  rememberReturn(location.hash.startsWith("#/signup") || location.hash.startsWith("#/signin") ? "#/" : location.hash);
  const card = h("div", { class: "panel" });
  const oauthButtons = (verb) => (C.providers || []).filter((p) => PROVIDERS[p]).map((p) => p === "google" && C.googleClientId ? googleButton(verb === "Sign up" ? "signup_with" : "continue_with", () => h("button", { type: "button", class: "btn ghost", style: "width:100%", onclick: async () => { try { await run(sb.auth.signInWithOAuth({ provider: p, options: { redirectTo: back } })); } catch (e) { oops(e); } } }, PROVIDERS[p].replace("Continue", verb))) : h("button", { type: "button", class: "btn ghost", style: "width:100%", onclick: async () => {
    try { await run(sb.auth.signInWithOAuth({ provider: p, options: { redirectTo: back } })); } catch (e) { oops(e); }
  } }, PROVIDERS[p].replace("Continue", verb)));
  const draw = () => {
    const out = h("div");
    const tabs = h("div", { class: "dtabs", role: "tablist", style: "margin:-4px 0 4px" }, [["signin", "Sign in"], ["create", "Create account"]].map(([k, l]) => h("button", { type: "button", role: "tab", "aria-selected": mode === k ? "true" : "false", onclick: () => { mode = k; draw(); } }, l)));
    const oauth = oauthButtons(mode === "create" ? "Sign up" : "Continue");
    const or = oauth.length ? h("p", { class: "note", style: "text-align:center", text: "or with your email" }) : null;
    const invite = pending ? h("p", { class: "info", text: "You've been invited to a group. Sign in or create your account to join." }) : null;
    const keep = h("input", { type: "checkbox", checked: remembering() || null });
    keep.onchange = () => { try { localStorage.setItem("fs_remember", keep.checked ? "1" : "0"); } catch {} };
    const keepBox = h("label", { class: "check", style: "font-size:14px" }, keep, "Keep me signed in on this device (untick on shared computers)");
    const profs = mode === "signin" ? getProfiles() : [];
    const chooser = profs.length ? h("div", { class: "stack", style: "gap:8px" }, h("strong", { text: "Profiles on this device" }),
      ...profs.map((p) => h("div", { class: "card", style: "padding:10px 12px;display:flex;gap:10px;align-items:center" },
        p.avatar ? h("img", { src: p.avatar, alt: "", width: 36, height: 36, style: "border-radius:50%", referrerpolicy: "no-referrer" }) : h("span", { style: "width:36px;height:36px;border-radius:50%;background:var(--tint);display:grid;place-items:center;font-weight:700", text: (p.name || "?").slice(0, 1).toUpperCase() }),
        h("div", { class: "grow", style: "flex:1" }, h("strong", { text: p.name }), h("span", { class: "note", style: "display:block", text: `${p.email} · ${p.method === "google" ? "Google" : "Email"}` })),
        p.method === "google" && C.googleClientId ? h("button", { type: "button", class: "btn ghost small", onclick: () => googleAs(p.email) }, "Continue") : h("button", { type: "button", class: "btn ghost small", onclick: () => { const e = card.querySelector('input[type=email]'); if (e) { e.value = p.email; card.querySelector('input[type=password]')?.focus(); } } }, "Use this profile"),
        h("button", { type: "button", class: "btn ghost small", "aria-label": "Remove " + p.name + " from this device", title: "Remove from this device", onclick: () => { setProfiles(getProfiles().filter((x) => x.id !== p.id)); draw(); } }, "×"))),
      h("p", { class: "note", text: "Or use another account below." })) : null;
    const email = inp({ type: "email", required: true, autocomplete: "email", placeholder: "you@example.com" });
    if (mode === "create") {
      const name = inp({ required: true, autocomplete: "name", placeholder: "Your name (e.g., Radha Devi Dasi)" });
      const pw = h("input", { type: "password", required: true, minlength: 8, autocomplete: "new-password" });
      const pw2 = h("input", { type: "password", required: true, minlength: 8, autocomplete: "new-password" });
      const agree = h("input", { type: "checkbox", required: true });
      const btn = h("button", { class: "btn primary", type: "submit" }, "Create my account");
      card.replaceChildren(tabs, h("h2", { text: "Create your account" }), invite, ...oauth, or,
        h("form", { class: "f", onsubmit: async (e) => {
          e.preventDefault();
          if (pw.value !== pw2.value) { toast("The passwords don't match"); return; }
          btn.disabled = true;
          try {
            const r = await run(sb.auth.signUp({ email: email.value.trim(), password: pw.value, options: { data: { full_name: name.value.trim() }, emailRedirectTo: back } }));
            if (r.user && Array.isArray(r.user.identities) && r.user.identities.length === 0) { out.replaceChildren(h("p", { class: "caution", text: "An account with this email already exists. Please sign in instead, or use Forgot password." })); return; }
            if (r.session) { toast("Welcome to Festival Seva!"); return; }
            out.replaceChildren(h("p", { class: "info", text: `Almost done! We sent a confirmation link to ${email.value.trim()}. Click it to open your new account.` }));
          } catch (er) { oops(er); } finally { btn.disabled = false; }
        } }, field("Full name", name), field("Email", email), h("div", { class: "two" }, field("Password", pw, "At least 8 characters"), field("Password again", pw2)),
          h("label", { class: "check" }, agree, "I'll use Festival Seva kindly and keep guests' details private"), keepBox, btn, out),
        h("p", { class: "note", text: "One account per email. If you later use Google with the same email, it opens this same account." }));
    } else {
      const pw = h("input", { type: "password", autocomplete: "current-password" });
      const btn = h("button", { class: "btn primary", type: "submit" }, "Sign in");
      card.replaceChildren(tabs, h("h2", { text: "Welcome back" }), invite, chooser, ...oauth, or,
        h("form", { class: "f", onsubmit: async (e) => {
          e.preventDefault(); btn.disabled = true;
          try {
            if (pw.value) { await run(sb.auth.signInWithPassword({ email: email.value.trim(), password: pw.value })); toast("Signed in"); }
            else { await run(sb.auth.signInWithOtp({ email: email.value.trim(), options: { emailRedirectTo: back, shouldCreateUser: false } })); out.replaceChildren(h("p", { class: "info", text: "Check your email for a sign-in link." })); }
          } catch (er) { out.replaceChildren(h("p", { class: "caution", text: /invalid/i.test(er.message) ? "That email and password don't match. Try again, use Forgot password, or leave the password empty to get a sign-in link." : /signups not allowed|not found/i.test(er.message) ? "No account with that email yet. Choose Create account." : er.message })); } finally { btn.disabled = false; }
        } }, field("Email", email), field("Password", pw, "Leave empty to get a sign-in link by email instead"), btn,
          h("button", { type: "button", class: "btn ghost small", onclick: async () => {
            if (!email.value.trim()) { toast("Type your email first"); return; }
            try { rememberReturn("#/account?reset=1"); await run(sb.auth.resetPasswordForEmail(email.value.trim(), { redirectTo: AUTH_BACK() })); out.replaceChildren(h("p", { class: "info", text: "If that email has an account, a reset link is on its way." })); } catch (er) { oops(er); }
          } }, "Forgot password"), keepBox, out));
    }
  };
  draw();
  const f = card;
  app.replaceChildren(
    h("div", { class: "head" }, h("h1", { text: "Plan festivals with ease and devotion" }), h("p", { class: "sub", text: "From a Bhakti Vriksha gathering of ten to a Janmashtami for thousands: prasadam, teams, guests, chat and donations in one place." })),
    h("div", { class: "cols" }, f, h("div", { class: "stack" },
      feature("Prasadam that adds up", "Menus, recipes and shopping lists scaled to your headcount."),
      feature("Teams and seva", "Leaders, assistants, tasks and who is online or busy."),
      feature("Guests welcomed", "A guest page with RSVP, a question helper and ways to give."),
      feature("Free for simple programs", "Supporters keep it growing for $1.99 a month."))));
  sb.from("events").select("title,kind,starts_at,city,venue,slug").eq("visibility", "public").gte("starts_at", new Date(Date.now() - 864e5).toISOString()).order("starts_at").limit(6).then(({ data }) => {
    if (!data?.length) return;
    app.append(h("section", { class: "stack", style: "margin-top:28px" }, h("h2", { text: "Coming programs" }), h("div", { class: "grid" }, data.map((e) => h("div", { class: "card" }, h("span", { class: "kick", text: e.kind }), h("h3", { text: e.title }),
      h("span", { class: "note", text: `${fmtDate(e.starts_at)} · ${fmtTime(e.starts_at)}` }), h("span", { class: "note", text: [e.venue, e.city].filter(Boolean).join(", ") }),
      h("a", { class: "btn primary small", href: "#/e/" + e.slug }, "RSVP"))))));
  });
}
const feature = (t, d) => h("div", { class: "card" }, h("h3", { text: t }), h("p", { class: "note", text: d }));

// ---------- home ----------
async function renderHome() {
  const ids = S.orgs.map((o) => o.id);
  const evs = ids.length ? await run(sb.from("events").select("*").in("org_id", ids).order("starts_at", { ascending: true })) : [];
  // Programs of other groups where this person was made a festival admin.
  const extra = [...S.festivals].filter((id) => !evs.some((e) => e.id === id));
  if (extra.length) { evs.push(...await run(sb.from("events").select("*").in("id", extra))); evs.sort((a, b) => String(a.starts_at || "9").localeCompare(String(b.starts_at || "9"))); }
  const now = Date.now() - 864e5;
  const upcoming = evs.filter((e) => !e.archived_at).filter((e) => !e.starts_at || new Date(e.starts_at).getTime() >= now);
  const name = S.profile?.name || "";
  const upIds = upcoming.map((e) => e.id);
  const [rs, gq] = upIds.length ? await Promise.all([
    run(sb.from("rsvps").select("id,event_id,name,adults,kids,status,checked_in,created_at").in("event_id", upIds).order("created_at", { ascending: false })),
    run(sb.from("guest_questions").select("id,event_id,answer").in("event_id", upIds).is("answer", null)),
  ]) : [[], []];
  const due = await rentalsDue();
  S.rsvpCount = {};
  for (const e of upcoming) S.rsvpCount[e.id] = rsvpTotals(rs.filter((r) => r.event_id === e.id)).going;
  S.status = await loadStatus(upcoming);
  app.replaceChildren(
    h("div", { class: "head" }, h("h1", { text: `Hare Krishna${name ? ", " + name.split(" ")[0] : ""}` }), h("p", { class: "sub", text: "Your groups and coming programs." })),
    !S.orgs.length && !S.festivals.size ? empty("Start with your group", "A group is your temple, centre or Bhakti Vriksha. Create one, or join with an invite code from your organizer.", h("a", { class: "btn primary", href: "#/org-new" }, "Create a group"), joinBox()) :
    h("div", { class: "stack" },
      due,
      upcoming.length ? rsvpHome(upcoming.slice(0, 6), rs, gq) : null,
      h("section", { class: "stack" }, h("div", { class: "spread" }, h("h2", { text: "Coming up" }), S.orgs.some((o) => isLeader(o.id)) ? h("a", { class: "btn primary", href: "#/event-new/" + (S.orgs.find((o) => isLeader(o.id))).id }, "+ New program") : null),
        upcoming.length ? h("div", { class: "grid" }, upcoming.map(eventCard)) : h("p", { class: "note", text: "No programs planned yet." })),
      h("section", { class: "stack" }, h("div", { class: "spread" }, h("h2", { text: "My groups" }), h("div", { class: "row" }, h("a", { class: "btn ghost", href: "#/org-new" }, "+ New group"), joinBox())),
        h("div", { class: "grid" }, S.orgs.map((o) => h("a", { class: "card", href: "#/org/" + o.id }, h("span", { class: "kick", text: o.tradition || "Group" }), h("h3", { text: o.name }), h("span", { class: "note", text: [o.city, o.role === "admin" ? "You are an admin" : o.role === "leader" ? "You are a leader" : "Member"].filter(Boolean).join(" · ") }))))),
      h("section", { class: "cols3" },
        h("a", { class: "card", href: "#/recipes" }, h("h3", { text: "Prasadam recipes" }), h("p", { class: "note", text: "Shared, rated and scaled for festivals." })),
        h("a", { class: "card", href: "#/save" }, h("h3", { text: "Smart save" }), h("p", { class: "note", text: "Save a link or note from any app or AI chat, filed where it belongs." })),
        h("a", { class: "card", href: "#/archive" }, h("h3", { text: "Festival archive" }), h("p", { class: "note", text: "Past programs, saved files, and reuse as a template." })),
        h("a", { class: "card", href: "#/calendar" }, h("h3", { text: "Festival calendar" }), h("p", { class: "note", text: "Public programs nearby and Vaishnava calendar links." })),
        S.appAdmin ? h("a", { class: "card", href: "#/inbox" }, h("h3", { text: "Feedback inbox" }), h("p", { class: "note", text: "Requests and ideas from users." })) : null)));
}
function rsvpHome(evs, rs, gq) {
  const sec = h("section", { class: "stack" }, h("div", { class: "spread" }, h("h2", { text: "RSVPs and guests" }), h("span", { class: "note", text: "Updates live as guests reply" })));
  const grid = h("div", { class: "grid", style: "grid-template-columns:repeat(auto-fill,minmax(min(100%,320px),1fr))" });
  for (const ev of evs) {
    const list = rs.filter((r) => r.event_id === ev.id), t = rsvpTotals(list), qn = gq.filter((q) => q.event_id === ev.id).length;
    const exp = num(ev.expected), open = ev.visibility === "public" || ev.visibility === "unlisted";
    const addBox = h("div", { hidden: true });
    const card = h("div", { class: "card", style: "gap:10px" },
      h("div", { class: "spread" }, h("a", { href: `#/event/${ev.id}/guests`, style: "text-decoration:none;color:inherit" }, h("h3", { text: ev.title })), h("span", { class: "note", text: ev.starts_at ? fmtDate(ev.starts_at, { month: "short", day: "numeric" }) : "No date" })),
      h("div", { class: "row", style: "align-items:baseline" }, h("b", { style: "font-family:Marcellus,serif;font-size:34px;font-weight:400;color:var(--blue);line-height:1", text: String(t.going) }), h("span", { class: "note", text: `going of ${exp} expected` })),
      bar(t.going, exp),
      h("div", { class: "row" }, h("span", { class: "badge ok", text: `${t.adults} adults · ${t.kids} children` }), t.maybe ? h("span", { class: "badge", text: `${t.maybe} maybe` }) : null, t.no ? h("span", { class: "badge red", text: `${t.no} can't come` }) : null,
        t.recent ? h("span", { class: "badge sky", text: `${t.recent} new today` }) : null, qn ? h("a", { class: "badge red", href: `#/event/${ev.id}/guests`, text: `${qn} question${qn > 1 ? "s" : ""} waiting` }) : null),
      list.length ? h("p", { class: "note", text: "Latest: " + list.slice(0, 3).map((r) => `${r.name}${people(r) > 1 ? " +" + (people(r) - 1) : ""}`).join(", ") }) : h("p", { class: "note", text: open ? "No replies yet. Share the guest page to collect RSVPs." : "No replies yet. Add RSVPs yourself, or make the program public or unlisted to share a guest page." }),
      h("div", { class: "row" }, h("a", { class: "btn ghost small", href: `#/event/${ev.id}/guests` }, "Guest list"), h("button", { class: "btn ghost small", onclick: () => { addBox.hidden = !addBox.hidden; } }, "+ Add RSVP"),
        open ? h("button", { class: "btn ghost small", onclick: () => copy(guestLink(ev)) }, "Copy link") : null,
        open ? h("a", { class: "btn ghost small", href: wa(`Hare Krishna! You're invited: ${ev.title}, ${guestWhen(ev)}. Please RSVP: ${guestLink(ev)}`), target: "_blank", rel: "noopener" }, "WhatsApp") : null,
        h("a", { class: "btn ghost small", href: `#/event/${ev.id}/guests?checkin=1` }, "Check-in")),
      addBox);
    addBox.append(quickRsvpForm(ev, () => render()));
    grid.append(card);
  }
  sec.append(grid);
  const ch = sb.channel("home-rsvps").on("postgres_changes", { event: "INSERT", schema: "public", table: "rsvps" }, (p) => { if (evs.some((e) => e.id === p.new.event_id)) { toast(`New RSVP: ${p.new.name}`); liveRefresh(); } }).subscribe();
  S.live.push(ch);
  return sec;
}
// Archive, restore and delete a program from anywhere (dashboard, group page, archive).
async function setArchived(ev, on) {
  try { await run(sb.from("events").update({ archived_at: on ? new Date().toISOString() : null }).eq("id", ev.id)); toast(on ? `"${ev.title}" moved to the archive` : `"${ev.title}" is back in active programs`); render(); }
  catch (e) { oops(e); }
}
async function deleteEvent(ev, after) {
  if (!confirm(`Delete "${ev.title}" for good?\n\nIts checklist, teams, menu, RSVPs and chat will be removed and can't be brought back.\n\nTip: choose Cancel and use Archive instead to keep it for next year.`)) return;
  try {
    const gone = await run(sb.from("events").delete().eq("id", ev.id).select("id"));
    if (!gone.length) { toast("Only a group admin can delete programs. You can archive it instead."); return; }
    toast(`"${ev.title}" deleted`); after ? after() : render();
  } catch (e) { oops(e); }
}
const programActions = (e) => {
  if (!canRun(e)) return null;
  const stop = (fn) => (x) => { x.preventDefault(); x.stopPropagation(); fn(); };
  return h("div", { class: "row", style: "gap:6px;margin-top:4px" },
    h("a", { class: "btn ghost small", href: `#/event/${e.id}/settings` }, "Edit"),
    e.archived_at
      ? h("button", { class: "btn ghost small", onclick: stop(() => setArchived(e, false)) }, "Restore")
      : h("button", { class: "btn ghost small", onclick: stop(() => setArchived(e, true)) }, "Archive"),
    canDelete(e) ? h("button", { class: "btn ghost small danger", onclick: stop(() => deleteEvent(e)) }, "Delete") : null);
};
const eventCard = (e) => {
  const org = S.orgs.find((o) => o.id === e.org_id);
  return h("div", { class: "card" }, h("span", { class: "kick", text: e.kind }), h("a", { href: "#/event/" + e.id, style: "text-decoration:none;color:inherit" }, h("h3", { text: e.title })),
    h("span", { class: "note", text: `${fmtDate(e.starts_at)}${e.starts_at ? " · " + fmtTime(e.starts_at) : ""}` }), h("span", { class: "note", text: [e.venue || e.city, org?.name].filter(Boolean).join(" · ") }),
    h("div", { class: "row" }, h("span", { class: "badge sky", text: `${num(e.expected)} expected` }), S.rsvpCount?.[e.id] != null ? h("span", { class: "badge ok", text: `${S.rsvpCount[e.id]} RSVP going` }) : null, h("span", { class: "badge", text: e.visibility })),
    cardStatus(e),
    h("div", { class: "row", style: "gap:6px" }, h("a", { class: "btn primary small", href: "#/event/" + e.id }, "Open"), programActions(e)));
};
function joinBox() {
  const code = inp({ placeholder: "Invite code", "aria-label": "Invite code", style: "width:150px;text-transform:uppercase" });
  return h("form", { class: "row", onsubmit: async (e) => {
    e.preventDefault(); if (!code.value.trim()) return;
    try { const id = await run(sb.rpc("join_org", { code: code.value.trim() })); await loadMe(); toast("Welcome to the group"); go("#/org/" + id); } catch (er) { oops(er); }
  } }, code, h("button", { class: "btn ghost", type: "submit" }, "Join"));
}

// ---------- groups ----------
function renderOrgNew() {
  const name = inp({ required: true, placeholder: "ISKCON Dallas, Bhakti Vriksha North…" });
  const trad = sel(["ISKCON", "Other Hindu temple", "Cultural group", "Other"], "ISKCON");
  const city = inp({ placeholder: "City, State" });
  app.replaceChildren(h("div", { class: "head" }, h("h1", { text: "Create a group" })),
    h("form", { class: "f panel", style: "max-width:640px", onsubmit: async (e) => {
      e.preventDefault();
      try {
        const g = await geocode(city.value).catch(() => null);
        const o = await run(sb.from("orgs").insert({ name: name.value.trim(), tradition: trad.value, city: city.value.trim() || null, lat: g?.lat, lng: g?.lng, created_by: S.user.id }).select().single());
        await loadMe(); toast("Group created"); go("#/org/" + o.id);
      } catch (er) { oops(er); }
    } }, field("Group name", name), field("Tradition", trad), field("City", city, "Used for the festival calendar and weather."), h("button", { class: "btn primary", type: "submit" }, "Create group")));
}

async function renderOrg(id, tab) {
  const org = await run(sb.from("orgs").select("*").eq("id", id).maybeSingle());
  if (!org) { app.replaceChildren(h("div", { class: "pad" }, empty("This group isn't open to you yet", "You may not be a member. Ask the group's admin for an invite link, or check that you're signed in with the right account.", h("a", { class: "btn primary", href: "#/" }, "Go home")))); return; }
  const lead = isLeader(id), admin = myRole(id) === "admin";
  const tabs = [["events", "Programs"], ["people", "People"], ["chat", "Chat"], ["give", "Donations"], ["equipment", "Equipment and rentals"], ["suppliers", "Suppliers"], ["garlands", "Garlands"], ["saved", "Saved"], ["archive", "Archive"]];
  const body = h("div", { class: "stack" });
  app.replaceChildren(
    h("div", { class: "head" }, h("span", { class: "kick", text: org.tradition }), h("h1", { text: org.name }), org.city ? h("p", { class: "note", text: org.city }) : null),
    h("nav", { class: "tabs", "aria-label": "Group sections" }, tabs.map(([k, l]) => h("a", { href: `#/org/${id}/${k}`, "aria-current": k === tab ? "page" : "false" }, l))), body);
  if (tab === "events") {
    const evs = (await run(sb.from("events").select("*").eq("org_id", id).order("starts_at", { ascending: false }))).filter((e) => !e.archived_at);
    S.status = await loadStatus(evs);
    body.append(h("div", { class: "spread" }, h("h2", { text: "Programs" }), lead ? h("a", { class: "btn primary", href: "#/event-new/" + id }, "+ New program") : null),
      evs.length ? h("div", { class: "grid" }, evs.map(eventCard)) : empty("No programs yet", lead ? "Plan your first program; the setup takes about two minutes." : "Your leaders haven't added programs yet."));
  }
  if (tab === "people") await orgPeople(org, body, admin);
  if (tab === "chat") body.append(await chatView({ orgId: id, eventId: null, title: "Group chat" }));
  if (tab === "give") await giveEditor(org, body, admin);
  if (tab === "equipment") await equipmentView(org, body, lead);
  if (tab === "suppliers") await suppliersView(org, body);
  if (tab === "garlands") await garlandsView(org, body);
  if (tab === "saved") await savedList(body, { org_id: id });
  if (tab === "archive") {
    if (admin) body.append(h("div", { class: "panel" }, h("h2", { text: "Back up the whole group" }), h("p", { class: "note", text: "Everything is saved online automatically. This also gives you your own copy on your computer: every program, checklist, team, RSVP, recipe on menus, chat, saved link, supplier, garland size, donation method and signed form." }),
      h("button", { class: "btn primary", onclick: () => exportGroup(id).catch(oops) }, "Download group backup")));
    if (lead) { const s = await run(sb.from("waiver_signatures").select("*").eq("org_id", id).order("signed_at", { ascending: false }).limit(2000)).catch(() => []); if (s.length) body.append(h("div", { class: "panel" }, h("h2", { text: "Signed forms" }), h("p", { class: "note", text: "Every disclaimer signed for this group's programs, including programs that were deleted." }), signedList(s))); }
    await archiveList(body, [id]);
  }
}

async function orgPeople(org, body, admin) {
  const mem = await run(sb.from("org_members").select("user_id, role").eq("org_id", org.id));
  const profs = mem.length ? await run(sb.from("profiles").select("id,name,status,busy_minutes,last_seen,phone").in("id", mem.map((m) => m.user_id))) : [];
  const P = Object.fromEntries(profs.map((p) => [p.id, p]));
  const invite = `${C.siteUrl || location.origin}/#/  (invite code ${org.invite_code})`;
  body.append(
    admin ? await inviteLinks(org) : null,
    h("div", { class: "panel" }, h("h2", { text: admin ? "Quick invite code (members)" : "Invite people" }),
      h("p", {}, "Invite code: ", h("strong", { style: "font-size:22px;letter-spacing:.08em", text: org.invite_code })),
      h("p", { class: "note", text: "New members sign in, then enter this code on the home page." }),
      h("div", { class: "row" }, h("button", { class: "btn ghost small", onclick: () => copy(org.invite_code) }, "Copy code"),
        h("a", { class: "btn ghost small", href: wa(`Hare Krishna! Join ${org.name} on Festival Seva: ${invite}`), target: "_blank", rel: "noopener" }, "Share on WhatsApp"))),
    h("div", { class: "panel" }, h("h2", { text: `Members (${mem.length})` }),
      h("ul", { class: "list" }, mem.map((m) => {
        const p = P[m.user_id]; const [cls, label] = presence(p);
        const role = admin && m.user_id !== S.user.id ? sel([["admin", "Admin"], ["leader", "Leader"], ["member", "Member"]], m.role, { "aria-label": "Role", style: "width:auto" }) : h("span", { class: "badge", text: m.role });
        if (role.tagName === "SELECT") role.onchange = async () => { try { await run(sb.from("org_members").update({ role: role.value }).eq("org_id", org.id).eq("user_id", m.user_id)); toast("Role updated"); } catch (e) { oops(e); } };
        return h("li", {}, h("span", { class: "dot " + cls }), h("div", { class: "grow" }, h("strong", { text: p?.name || "Member" }), h("span", { class: "note", style: "display:block", text: label })), role);
      }))),
    admin ? h("div", { class: "panel" }, h("h2", { text: "Group settings" }), orgSettings(org)) : null);
}
async function inviteLinks(org) {
  const list = await run(sb.from("invites").select("*").eq("org_id", org.id).order("created_at", { ascending: false }));
  const link = (i) => `${C.siteUrl || location.origin}/#/join/${i.code}`;
  const role = sel([["member", "Member"], ["leader", "Leader (plans programs)"], ["admin", "Admin (full control)"]], "member");
  const label = inp({ placeholder: "For: kitchen volunteers, co-admin Radha…" });
  const uses = inp({ type: "number", min: 1, placeholder: "No limit" });
  const days = sel([["7", "7 days"], ["30", "30 days"], ["90", "90 days"], ["", "Never expires"]], "30");
  const live = list.filter((i) => (!i.expires_at || new Date(i.expires_at) > new Date()) && (!i.max_uses || i.uses < i.max_uses));
  return h("div", { class: "panel" }, h("h2", { text: "Invite links" }),
    h("p", { class: "note", text: "Make a link for each role. People who open it sign in (Google or email) and join with that role. Use \"Admin\" to add another admin." }),
    h("form", { class: "f", onsubmit: async (e) => {
      e.preventDefault();
      try { const i = await run(sb.from("invites").insert({ org_id: org.id, role: role.value, label: label.value.trim() || null, max_uses: Math.round(num(uses.value)) || null, expires_at: days.value ? new Date(Date.now() + num(days.value) * 864e5).toISOString() : null, created_by: S.user.id }).select().single());
        await copy(link(i)); render(); } catch (er) { oops(er); }
    } }, h("div", { class: "two" }, field("Role", role), field("Label", label), field("How many people", uses), field("Expires", days)), h("button", { class: "btn primary", type: "submit" }, "Create and copy link")),
    live.length ? h("ul", { class: "list" }, live.map((i) => h("li", {}, h("span", { class: "badge" + (i.role === "admin" ? " red" : i.role === "leader" ? " sky" : ""), text: i.role }),
      h("div", { class: "grow" }, h("strong", { text: i.label || "Invite link" }), h("span", { class: "note", style: "display:block", text: `Used ${i.uses}${i.max_uses ? " of " + i.max_uses : ""} · ${i.expires_at ? "expires " + fmtDate(i.expires_at, { month: "short", day: "numeric" }) : "no expiry"}` })),
      h("button", { class: "btn ghost small", onclick: () => copy(link(i)) }, "Copy"),
      h("a", { class: "btn ghost small", href: wa(`Hare Krishna! Join ${org.name} on Festival Seva as ${i.role}: ${link(i)}`), target: "_blank", rel: "noopener" }, "WhatsApp"),
      h("button", { class: "btn ghost small danger", onclick: async () => { try { await run(sb.from("invites").delete().eq("code", i.code)); render(); } catch (e) { oops(e); } } }, "Turn off")))) : h("p", { class: "note", text: "No active invite links." }));
}
function orgSettings(org) {
  const name = inp({ value: org.name }), city = inp({ value: org.city || "" });
  return h("form", { class: "f", onsubmit: async (e) => {
    e.preventDefault();
    try { const g = city.value !== org.city ? await geocode(city.value).catch(() => null) : null;
      await run(sb.from("orgs").update({ name: name.value.trim(), city: city.value.trim(), ...(g ? { lat: g.lat, lng: g.lng } : {}) }).eq("id", org.id)); await loadMe(); toast("Saved"); render(); } catch (er) { oops(er); }
  } }, h("div", { class: "two" }, field("Name", name), field("City", city)), h("button", { class: "btn ghost", type: "submit" }, "Save"));
}

// ---------- donations ----------
const GIVE_KINDS = [["zelle", "Zelle"], ["venmo", "Venmo"], ["cashapp", "Cash App"], ["card", "Card or online link"], ["check", "Check"], ["bank", "Bank transfer"], ["qr", "QR code only"], ["other", "Other"]];
const giveLabel = (k) => (GIVE_KINDS.find((g) => g[0] === k) || [k, k])[1];
function giveCard(m) {
  const link = m.kind === "venmo" && m.value ? "https://venmo.com/" + m.value.replace(/^@/, "") : m.kind === "cashapp" && m.value ? "https://cash.app/" + (m.value.startsWith("$") ? m.value : "$" + m.value) : m.kind === "card" && /^https?:/.test(m.value || "") ? m.value : null;
  return h("div", { class: "card" }, h("span", { class: "kick", text: giveLabel(m.kind) }), h("h3", { text: m.label || giveLabel(m.kind) }),
    m.value ? h("p", { style: "white-space:pre-line;font-weight:600", text: m.value }) : null,
    m.image_path ? h("img", { class: "qr", src: publicUrl(m.image_path), alt: `${giveLabel(m.kind)} QR code` }) : null,
    m.note ? h("p", { class: "note", text: m.note }) : null,
    h("div", { class: "row" }, link ? h("a", { class: "btn primary small", href: link, target: "_blank", rel: "noopener" }, "Open") : null, m.value ? h("button", { class: "btn ghost small", onclick: () => copy(m.value) }, "Copy") : null));
}
async function giveEditor(org, body, admin) {
  const list = await run(sb.from("donation_methods").select("*").eq("org_id", org.id).order("created_at"));
  body.append(h("div", { class: "spread" }, h("h2", { text: "Ways to give" }), h("p", { class: "note", text: "Public methods show on your guest pages. Bank details stay members-only." })),
    list.length ? h("div", { class: "grid" }, list.map((m) => { const c = giveCard(m); if (m.members_only) c.prepend(h("span", { class: "badge red", text: "Members only" })); if (admin) c.append(h("button", { class: "btn ghost small danger", onclick: async () => { if (!confirm("Remove this donation method?")) return; try { await run(sb.from("donation_methods").delete().eq("id", m.id)); render(); } catch (e) { oops(e); } } }, "Remove")); return c; })) : h("p", { class: "note", text: "No donation methods yet." }));
  if (!admin) return;
  const kind = sel(GIVE_KINDS, "zelle"), label = inp({ placeholder: "Temple building fund" }), value = h("textarea", { placeholder: "Zelle email or phone, @venmo-name, $cashtag, link, or payee and mailing address" }), note = inp({ placeholder: "Memo: Janmashtami" });
  const mo = h("input", { type: "checkbox" }), file = h("input", { type: "file", accept: "image/*" });
  kind.onchange = () => { mo.checked = kind.value === "bank"; };
  body.append(h("form", { class: "f panel", onsubmit: async (e) => {
    e.preventDefault();
    try {
      const img = file.files[0] ? await upload(file.files[0]) : null;
      await run(sb.from("donation_methods").insert({ org_id: org.id, kind: kind.value, label: label.value.trim() || null, value: value.value.trim() || null, note: note.value.trim() || null, image_path: img, members_only: mo.checked }));
      toast("Added"); render();
    } catch (er) { oops(er); }
  } }, h("h3", { text: "Add a way to give" }), h("div", { class: "two" }, field("Type", kind), field("Name shown", label)), field("Details", value), field("Note for givers", note),
    field("QR code picture (optional)", file), h("label", { class: "check" }, mo, "Members only (use for bank account and routing numbers)"),
    h("p", { class: "caution note", text: "Double-check every number before saving. Givers send money to exactly what is shown here." }), h("button", { class: "btn primary", type: "submit" }, "Add")));
}

// ---------- suppliers ----------
const SUP_CATS = ["Groceries", "Produce", "Dairy", "Flowers and garlands", "Rentals (tents, tables)", "Sound and lights", "Printing", "Disposables", "Water", "Restrooms", "Transport", "Other"];
async function suppliersView(org, body) {
  const list = await run(sb.from("suppliers").select("*").eq("org_id", org.id).order("name"));
  const q = inp({ type: "search", placeholder: "Search suppliers", "aria-label": "Search suppliers" });
  const grid = h("div", { class: "grid" });
  const draw = () => { const t = q.value.toLowerCase(); const l = list.filter((s) => !t || JSON.stringify(s).toLowerCase().includes(t)); grid.replaceChildren(...(l.length ? l.map((s) => supCard(s)) : [h("p", { class: "note", text: "No suppliers saved yet." })])); };
  q.oninput = draw; draw();
  body.append(h("div", { class: "spread" }, h("h2", { text: "Suppliers" }), h("div", { style: "width:min(320px,100%)" }, q)), grid, supForm(org, null));
}
function supCard(s) {
  return h("div", { class: "card" }, h("span", { class: "kick", text: s.category }), h("h3", { text: s.name }),
    s.contact ? h("p", { class: "note", text: s.contact }) : null, s.city ? h("p", { class: "note", text: s.city }) : null, s.notes ? h("p", { text: s.notes }) : null,
    h("div", { class: "row" }, s.phone ? h("a", { class: "btn ghost small", href: "tel:" + s.phone }, "Call " + s.phone) : null, s.email ? h("a", { class: "btn ghost small", href: "mailto:" + s.email }, "Email") : null, s.url ? h("a", { class: "btn ghost small", href: s.url, target: "_blank", rel: "noopener" }, "Website") : null,
      h("button", { class: "btn ghost small danger", onclick: async () => { if (!confirm("Remove " + s.name + "?")) return; try { await run(sb.from("suppliers").delete().eq("id", s.id)); render(); } catch (e) { oops(e); } } }, "Remove")));
}
function supForm(org, preset) {
  const f = { name: inp({ required: true }), category: sel(SUP_CATS, preset?.category || "Groceries"), contact: inp({ placeholder: "Person to ask for" }), phone: inp({ type: "tel" }), email: inp({ type: "email" }), url: inp({ type: "url", placeholder: "https://" }), city: inp({}), notes: h("textarea", { placeholder: "Prices, minimum order, delivery days…" }) };
  return h("form", { class: "f panel", onsubmit: async (e) => {
    e.preventDefault();
    try { await run(sb.from("suppliers").insert({ org_id: org.id, ...Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.value.trim() || null])) })); toast("Supplier saved"); render(); } catch (er) { oops(er); }
  } }, h("h3", { text: "Add a supplier" }), h("div", { class: "two" }, field("Name", f.name), field("Category", f.category), field("Contact person", f.contact), field("Phone", f.phone), field("Email", f.email), field("Website or order link", f.url), field("City", f.city)), field("Notes", f.notes), h("button", { class: "btn primary", type: "submit" }, "Save supplier"));
}

// ---------- equipment, venues and rentals ----------
const EQ_CATS = ["Sound and PA", "Stage", "Venue", "Tents and canopies", "Lighting", "Seating and tables", "Kitchen", "Power and cables", "Decoration", "Transport", "Other"];
const EQ_STATUS = [["needed", "Needed"], ["requested", "Asked for a quote"], ["booked", "Booked"], ["picked up", "Picked up or delivered"], ["set up", "Set up"], ["returned", "Returned"], ["cancelled", "Cancelled"]];
const EQ_SRC = { owned: "Ours", hire: "Hired", borrowed: "Borrowed" };
const money = (n) => n == null || n === "" ? "" : "$" + num(n).toLocaleString(undefined, { minimumFractionDigits: num(n) % 1 ? 2 : 0, maximumFractionDigits: 2 });
const toLocalDT = (iso) => iso ? new Date(new Date(iso).getTime() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 16) : "";
const fromLocalDT = (v) => v ? new Date(v).toISOString() : null;
const whenShort = (iso) => iso ? `${fmtDate(iso, { weekday: "short", month: "short", day: "numeric" })} ${fmtTime(iso)}` : "";
const outNow = (b) => b.ownership !== "owned" && ["booked", "picked up", "set up"].includes(b.status);
const overdue = (b) => outNow(b) && b.return_by && new Date(b.return_by).getTime() < Date.now();
const val = (el) => (el.type === "checkbox" ? el.checked : el.value.trim() || null);

// Starting guide from headcount, place and performers. Sources: common event-rental and live-sound rules of thumb.
function equipGuide(N, o) {
  const outdoor = o.place === "outdoor";
  const watts = Math.max(200, Math.ceil((N * (outdoor ? 5 : 2.5)) / 50) * 50);
  const speakers = Math.max(2, 2 * Math.ceil(watts / 2000));
  const subs = outdoor || watts >= 1500 ? Math.max(1, Math.ceil(speakers / 3)) : 0;
  const perf = Math.max(1, num(o.performers) || 6);
  const mics = 2 + Math.ceil(perf / 2);
  const channels = [4, 8, 12, 16, 24, 32].find((c) => c >= mics + 2) || 32;
  const monitors = perf >= 4 ? (perf >= 10 ? 2 : 1) : 0;
  const stageArea = Math.max(64, perf * 18);
  const stage = [[8, 8], [8, 12], [12, 16], [16, 20], [20, 24], [24, 32], [32, 40]].find(([a, b]) => a * b >= stageArea) || [32, 40];
  const perPerson = o.seating === "banquet" ? 11 : o.seating === "chairs" ? 9 : 7;
  const buffets = Math.max(1, Math.ceil(N / 100));
  const space = Math.ceil((N * perPerson + stage[0] * stage[1] + buffets * 80) / 50) * 50;
  const tentW = space <= 800 ? 20 : space <= 2400 ? 30 : 40;
  const tentL = Math.ceil(space / tentW / 10) * 10;
  const chairs = o.seating === "floor" ? Math.ceil(N * 0.15) : N;
  const tables = o.seating === "banquet" ? Math.ceil(N / 8) : 0;
  return { outdoor, watts, speakers, subs, mics, channels, monitors, stage, stageArea, perPerson, space, tentW, tentL, chairs, tables, buffets, perf, tech: outdoor || N >= 150 };
}
function guideItems(g, o) {
  const it = [
    ["Sound and PA", "Powered PA speakers with stands", g.speakers, `About ${fmtN(g.watts)} watts in total (continuous, not peak)`],
    g.subs ? ["Sound and PA", "Subwoofer", g.subs, "For mridanga and kirtan fullness outdoors or in big rooms"] : null,
    ["Sound and PA", "Mixer", 1, `At least ${g.channels} channels`],
    ["Sound and PA", "Microphones with stands and cables", g.mics, "Lead singer, mridanga, speaker and backup"],
    g.monitors ? ["Sound and PA", "Stage monitor speaker", g.monitors, "So the kirtan party can hear itself"] : null,
    ["Stage", "Stage or riser", 1, `About ${g.stage[0]} by ${g.stage[1]} ft`],
    ["Seating and tables", "Chairs", g.chairs, o.seating === "floor" ? "For elders and guests who can't sit on the floor" : "One per guest"],
    g.tables ? ["Seating and tables", "Round tables (seat 8)", g.tables, ""] : null,
    ["Seating and tables", "Buffet or serving tables", g.buffets, "One serving line for about every 100 guests"],
    g.outdoor ? ["Tents and canopies", "Tent", 1, `About ${g.tentW} by ${g.tentL} ft (${fmtN(g.space)} sq ft)`] : null,
    ["Power and cables", "Extension cords and power strips", 2, "Heavy-duty, taped down where people walk"],
  ];
  return it.filter(Boolean);
}
async function equipGuidePanel(ev, body, lead, have) {
  const saved = ev.settings?.equip || {};
  const place = sel([["indoor", "Indoors"], ["outdoor", "Outdoors"]], saved.place || "indoor", { "aria-label": "Indoors or outdoors" });
  const seating = sel([["floor", "On the floor"], ["chairs", "Chairs in rows"], ["banquet", "At tables"]], saved.seating || "floor", { "aria-label": "Seating" });
  const performers = inp({ type: "number", min: 1, max: 200, value: saved.performers || 6, style: "width:90px", "aria-label": "Kirtan party and speakers on stage" });
  const out = h("div", { class: "stack" });
  const opts = () => ({ place: place.value, seating: seating.value, performers: performers.value });
  const draw = () => {
    const N = Math.max(1, num(ev.expected)); const g = equipGuide(N, opts());
    out.replaceChildren(
      h("div", { class: "stats" }, stat(fmtN(g.watts) + " W", "sound system power"), stat(g.speakers + (g.subs ? " + " + g.subs : ""), g.subs ? "speakers + subwoofer" : "speakers"), stat(g.mics, "microphones"), stat(`${g.stage[0]}×${g.stage[1]} ft`, "stage"), stat(fmtN(g.space), "sq ft of space"), stat(fmtN(g.chairs), "chairs")),
      h("ul", { class: "note", style: "margin:0;padding-left:18px" },
        h("li", { text: `Sound: about ${g.outdoor ? 5 : 2.5} watts per person ${g.outdoor ? "outdoors" : "indoors"}. Kirtan carries further than speech, so keep a little extra.` }),
        h("li", { text: `Mixer with at least ${g.channels} channels${g.monitors ? `, and ${g.monitors} monitor speaker${g.monitors > 1 ? "s" : ""} facing the kirtan party` : ""}.${g.tech ? " Ask someone experienced to run the sound." : ""}` }),
        h("li", { text: `Stage: about 18 sq ft per person on stage (${g.perf} people ≈ ${g.stageArea} sq ft). With floor seating, a low riser of 1 to 2 ft is often enough.` }),
        h("li", { text: `Space: about ${g.perPerson} sq ft per guest ${seating.value === "floor" ? "sitting on the floor" : seating.value === "chairs" ? "in rows of chairs" : "at tables"}, plus the stage and ${g.buffets} serving line${g.buffets > 1 ? "s" : ""}.${g.outdoor ? ` A ${g.tentW} by ${g.tentL} ft tent would fit.` : ""}` }),
        h("li", { text: "This is a starting guide. Check with your sound person, the venue and local rules (fire code limits, permits for tents and amplified sound)." })),
      lead ? h("button", { class: "btn ghost small", onclick: async () => {
        const items = guideItems(g, opts()).filter(([, name]) => !have.some((x) => x.name === name));
        if (!items.length) { toast("Everything from the guide is already on the list"); return; }
        try { await run(sb.from("event_equipment").insert(items.map(([category, name, qty, notes]) => ({ event_id: ev.id, category, name, qty, notes: notes || null, ownership: "hire", status: "needed" })))); toast(`Added ${items.length} items to the list`); render(); } catch (e) { oops(e); }
      } }, "Add the guide's items to the list") : null);
  };
  const keep = async () => { draw(); if (lead) try { await run(sb.from("events").update({ settings: { ...(ev.settings || {}), equip: opts() } }).eq("id", ev.id)); ev.settings = { ...(ev.settings || {}), equip: opts() }; } catch {} };
  [place, seating].forEach((x) => x.addEventListener("change", keep)); performers.addEventListener("change", keep); performers.addEventListener("input", draw);
  draw();
  body.append(h("div", { class: "panel" }, h("h2", { text: "What you'll need" }), h("p", { class: "note", text: `Based on ${fmtN(num(ev.expected))} people expected. Change the headcount with Edit program.` }),
    h("div", { class: "row", style: "gap:10px;flex-wrap:wrap;margin-bottom:10px" }, field("Where", place), field("Seating", seating), field("People on stage", performers)), out));
}
function bookingCard(b, ev, lead, org) {
  const st = sel(EQ_STATUS, b.status, { "aria-label": "Status", style: "width:auto;min-height:36px" });
  st.disabled = !lead;
  st.onchange = async () => { try { await run(sb.from("event_equipment").update({ status: st.value }).eq("id", b.id)); toast("Updated"); render(); } catch (e) { oops(e); } };
  const card = h("div", { class: "card", style: "gap:6px" },
    h("div", { class: "spread" }, h("span", { class: "kick", text: b.category }), h("span", { class: "badge " + (b.ownership === "owned" ? "ok" : b.ownership === "borrowed" ? "sky" : ""), text: EQ_SRC[b.ownership] })),
    h("h3", { text: `${b.qty > 1 ? b.qty + " × " : ""}${b.name}` }),
    b.notes ? h("p", { class: "note", text: b.notes }) : null,
    b.supplier || b.contact ? h("p", { class: "note", text: [b.supplier, b.contact].filter(Boolean).join(" · ") }) : null,
    b.cost != null || b.deposit != null ? h("p", {}, [b.cost != null ? `Cost ${money(b.cost)}` : null, b.deposit != null ? `Deposit ${money(b.deposit)}${b.deposit_back ? " (back)" : ""}` : null].filter(Boolean).join(" · ")) : null,
    b.pickup_at || b.return_by ? h("p", { class: "note" }, b.pickup_at ? "Pick up " + whenShort(b.pickup_at) : "", b.pickup_at && b.return_by ? " · " : "", b.return_by ? h("span", { class: overdue(b) ? "badge red" : "", text: (overdue(b) ? "Overdue: return " : "Return ") + whenShort(b.return_by) }) : null) : null,
    b.responsible ? h("p", { class: "note", text: "Looking after it: " + b.responsible }) : null,
    h("div", { class: "row", style: "gap:6px" }, st,
      lead ? h("button", { class: "btn ghost small", onclick: () => card.replaceWith(bookingForm(ev, b, org)) }, "Edit") : null,
      lead ? h("button", { class: "btn ghost small danger", onclick: async () => { if (!confirm(`Remove ${b.name} from this program?`)) return; try { await run(sb.from("event_equipment").delete().eq("id", b.id)); render(); } catch (e) { oops(e); } } }, "Remove") : null));
  return card;
}
function bookingForm(ev, b, inv) {
  const f = {
    name: inp({ required: true, value: b?.name || "", placeholder: "Powered speakers, stage riser, school hall…" }),
    category: sel(EQ_CATS, b?.category || "Sound and PA"),
    ownership: sel([["hire", "Hired or rented"], ["owned", "Ours"], ["borrowed", "Borrowed"]], b?.ownership || "hire"),
    qty: inp({ type: "number", min: 0, value: b?.qty ?? 1 }),
    supplier: inp({ value: b?.supplier || "", placeholder: "Company or person" }),
    contact: inp({ value: b?.contact || "", placeholder: "Phone, email or website" }),
    cost: inp({ type: "number", min: 0, step: "0.01", value: b?.cost ?? "" }),
    deposit: inp({ type: "number", min: 0, step: "0.01", value: b?.deposit ?? "" }),
    deposit_back: h("input", { type: "checkbox", checked: b?.deposit_back || null }),
    pickup_at: h("input", { type: "datetime-local", value: toLocalDT(b?.pickup_at) }),
    return_by: h("input", { type: "datetime-local", value: toLocalDT(b?.return_by) }),
    status: sel(EQ_STATUS, b?.status || "needed"),
    responsible: inp({ value: b?.responsible || "", placeholder: "Who picks it up and brings it back" }),
    notes: h("textarea", { value: b?.notes || "", placeholder: "Size, what's included, delivery, setup time…" }),
  };
  const fromInv = inv?.length && !b ? sel([["", "Choose from our equipment list…"], ...inv.map((x) => [x.id, `${x.name}${x.ownership === "hire" ? " (hire)" : ""}`])], "", { "aria-label": "From our equipment list" }) : null;
  if (fromInv) fromInv.onchange = () => {
    const x = inv.find((y) => y.id === fromInv.value); if (!x) return;
    f.name.value = x.name; f.category.value = x.category; f.ownership.value = x.ownership; f.qty.value = x.qty || 1;
    f.supplier.value = x.ownership === "hire" ? x.supplier || "" : x.storage || ""; f.contact.value = x.contact || "";
    f.cost.value = x.ownership === "hire" && x.rate != null ? x.rate : ""; f.deposit.value = x.deposit ?? ""; f.notes.value = x.details || "";
  };
  return h("form", { class: "panel f", onsubmit: async (e) => {
    e.preventDefault();
    const row = { event_id: ev.id, equipment_id: fromInv?.value || b?.equipment_id || null, name: val(f.name), category: f.category.value, ownership: f.ownership.value, qty: Math.max(0, Math.round(num(f.qty.value))), supplier: val(f.supplier), contact: val(f.contact),
      cost: f.cost.value === "" ? null : num(f.cost.value), deposit: f.deposit.value === "" ? null : num(f.deposit.value), deposit_back: f.deposit_back.checked, pickup_at: fromLocalDT(f.pickup_at.value), return_by: fromLocalDT(f.return_by.value), status: f.status.value, responsible: val(f.responsible), notes: val(f.notes) };
    try { if (b) await run(sb.from("event_equipment").update(row).eq("id", b.id)); else await run(sb.from("event_equipment").insert(row)); toast("Saved"); render(); } catch (er) { oops(er); }
  } }, h("h3", { text: b ? "Edit item" : "Add equipment, venue or rental" }), fromInv ? field("Quick fill", fromInv) : null,
    h("div", { class: "two" }, field("What", f.name), field("Category", f.category), field("Where it comes from", f.ownership), field("How many", f.qty), field("Supplier or owner", f.supplier), field("Contact", f.contact),
      field("Cost ($)", f.cost), field("Deposit ($)", f.deposit), field("Pick up or delivery", f.pickup_at), field("Return by", f.return_by), field("Status", f.status), field("Looking after it", f.responsible)),
    h("label", { class: "row" }, f.deposit_back, " Deposit returned"), field("Notes", f.notes),
    h("div", { class: "row" }, h("button", { class: "btn primary", type: "submit" }, "Save"), b ? h("button", { class: "btn ghost", type: "button", onclick: () => render() }, "Cancel") : null));
}
async function eventEquipment(ev, body, lead) {
  const [list, inv] = await Promise.all([
    run(sb.from("event_equipment").select("*").eq("event_id", ev.id).order("category").order("created_at")),
    run(sb.from("equipment").select("*").eq("org_id", ev.org_id).order("category").order("name")),
  ]);
  const live = list.filter((b) => b.status !== "cancelled");
  const cost = live.filter((b) => b.ownership === "hire").reduce((a, b) => a + num(b.cost), 0);
  const held = live.filter((b) => b.deposit != null && !b.deposit_back).reduce((a, b) => a + num(b.deposit), 0);
  const toReturn = live.filter(outNow);
  const venue = live.find((b) => b.category === "Venue");
  body.append(
    h("div", { class: "stats" }, stat(live.length, "items on the list"), stat(live.filter((b) => ["booked", "picked up", "set up", "returned"].includes(b.status)).length, "booked or in hand"), stat(money(cost) || "$0", "rental costs"), stat(money(held) || "$0", "deposits not yet back"), stat(toReturn.length, toReturn.some(overdue) ? "to return (some overdue)" : "to return after")),
    h("div", { class: "panel" }, h("h2", { text: "Venue" }),
      h("p", {}, ev.venue || "No venue set yet.", ev.address ? h("span", { class: "note", text: " · " + ev.address }) : null),
      venue ? h("p", { class: "note", text: `Booking: ${EQ_STATUS.find(([k]) => k === venue.status)?.[1] || venue.status}${venue.cost != null ? " · " + money(venue.cost) : ""}${venue.contact ? " · " + venue.contact : ""}` })
        : lead ? h("button", { class: "btn ghost small", onclick: async () => { try { await run(sb.from("event_equipment").insert({ event_id: ev.id, name: ev.venue || "Venue", category: "Venue", ownership: "hire", status: "needed", notes: ev.address || null })); render(); } catch (e) { oops(e); } } }, "Track the venue booking (hall rent, deposit, keys)") : null));
  await equipGuidePanel(ev, body, lead, list);
  const byCat = EQ_CATS.map((c) => [c, list.filter((b) => b.category === c)]).filter(([, l]) => l.length);
  body.append(h("div", { class: "spread" }, h("h2", { text: "Equipment and rentals for this program" }), h("a", { class: "btn ghost small", href: `#/org/${ev.org_id}/equipment` }, "Our equipment list")),
    byCat.length ? h("div", { class: "stack" }, byCat.map(([c, l]) => h("section", { class: "stack" }, h("h3", { text: c }), h("div", { class: "grid" }, l.map((b) => bookingCard(b, ev, lead)))))) : h("p", { class: "note", text: "Nothing on the list yet. Use the guide above, pick from your group's equipment, or add a rental." }),
    lead ? bookingForm(ev, null, inv) : null);
}
function invCard(x, org, lead) {
  const card = h("div", { class: "card", style: "gap:6px" },
    h("div", { class: "spread" }, h("span", { class: "kick", text: x.category }), h("div", { class: "row", style: "gap:4px" }, h("span", { class: "badge " + (x.ownership === "owned" ? "ok" : ""), text: x.ownership === "owned" ? "We own" : "For hire" }), x.lend_out ? h("span", { class: "badge sky", text: "We lend out" }) : null)),
    h("h3", { text: `${x.qty > 1 ? x.qty + " × " : ""}${x.name}` }),
    x.details ? h("p", { class: "note", text: x.details }) : null,
    x.ownership === "owned" ? (x.storage ? h("p", { class: "note", text: "Kept at: " + x.storage }) : null) : h("p", { class: "note", text: [x.supplier, x.contact].filter(Boolean).join(" · ") }),
    x.rate != null ? h("p", {}, `${money(x.rate)} ${x.rate_unit || ""}${x.deposit != null ? ` · deposit ${money(x.deposit)}` : ""}`) : null,
    x.lend_out && x.lend_rate ? h("p", { class: "note", text: "When we lend it: " + x.lend_rate }) : null,
    x.condition ? h("p", { class: "note", text: "Condition: " + x.condition }) : null,
    x.notes ? h("p", { class: "note", text: x.notes }) : null,
    lead ? h("div", { class: "row", style: "gap:6px" }, h("button", { class: "btn ghost small", onclick: () => card.replaceWith(invForm(org, x)) }, "Edit"),
      h("button", { class: "btn ghost small danger", onclick: async () => { if (!confirm(`Remove ${x.name} from the list?`)) return; try { await run(sb.from("equipment").delete().eq("id", x.id)); render(); } catch (e) { oops(e); } } }, "Remove")) : null);
  return card;
}
function invForm(org, x) {
  const f = {
    name: inp({ required: true, value: x?.name || "", placeholder: "Bose L1 speakers, 12×16 stage, folding chairs…" }),
    category: sel(EQ_CATS, x?.category || "Sound and PA"),
    ownership: sel([["owned", "We own it"], ["hire", "We hire it"]], x?.ownership || "owned"),
    qty: inp({ type: "number", min: 0, value: x?.qty ?? 1 }),
    details: inp({ value: x?.details || "", placeholder: "Watts, size, seats, model" }),
    storage: inp({ value: x?.storage || "", placeholder: "Temple basement, Govinda's garage…" }),
    condition: inp({ value: x?.condition || "", placeholder: "Good, needs new cable…" }),
    supplier: inp({ value: x?.supplier || "", placeholder: "Rental company or person" }),
    contact: inp({ value: x?.contact || "", placeholder: "Phone, email or website" }),
    rate: inp({ type: "number", min: 0, step: "0.01", value: x?.rate ?? "" }),
    rate_unit: sel(["per day", "per event", "per hour", "per weekend", "per week"], x?.rate_unit || "per day"),
    deposit: inp({ type: "number", min: 0, step: "0.01", value: x?.deposit ?? "" }),
    lend_out: h("input", { type: "checkbox", checked: x?.lend_out || null }),
    lend_rate: inp({ value: x?.lend_rate || "", placeholder: "Free for temples, $50 a day, donation…" }),
    notes: h("textarea", { value: x?.notes || "" }),
  };
  const ownedBox = h("div", { class: "two" }, field("Where it's kept", f.storage), field("Condition", f.condition), h("label", { class: "row" }, f.lend_out, " We can lend or rent this out"), field("When we lend it", f.lend_rate));
  const hireBox = h("div", { class: "two" }, field("Supplier", f.supplier), field("Contact", f.contact));
  const priceBox = h("div", { class: "two" }, field("Price ($)", f.rate), field("Per", f.rate_unit), field("Deposit ($)", f.deposit));
  const sw = () => { ownedBox.hidden = f.ownership.value !== "owned"; hireBox.hidden = f.ownership.value === "owned"; };
  f.ownership.onchange = sw; sw();
  return h("form", { class: "panel f", onsubmit: async (e) => {
    e.preventDefault();
    const row = { org_id: org.id, name: val(f.name), category: f.category.value, ownership: f.ownership.value, qty: Math.max(0, Math.round(num(f.qty.value))), details: val(f.details), storage: val(f.storage), condition: val(f.condition), supplier: val(f.supplier), contact: val(f.contact),
      rate: f.rate.value === "" ? null : num(f.rate.value), rate_unit: f.rate_unit.value, deposit: f.deposit.value === "" ? null : num(f.deposit.value), lend_out: f.ownership.value === "owned" && f.lend_out.checked, lend_rate: val(f.lend_rate), notes: val(f.notes) };
    try { if (x) await run(sb.from("equipment").update(row).eq("id", x.id)); else await run(sb.from("equipment").insert(row)); toast("Saved"); render(); } catch (er) { oops(er); }
  } }, h("h3", { text: x ? "Edit item" : "Add to our equipment list" }),
    h("div", { class: "two" }, field("What", f.name), field("Category", f.category), field("Own or hire", f.ownership), field("How many", f.qty)), field("Details", f.details),
    ownedBox, hireBox, priceBox, field("Notes", f.notes),
    h("div", { class: "row" }, h("button", { class: "btn primary", type: "submit" }, "Save"), x ? h("button", { class: "btn ghost", type: "button", onclick: () => render() }, "Cancel") : null));
}
async function equipmentView(org, body, lead) {
  const [inv, evs] = await Promise.all([
    run(sb.from("equipment").select("*").eq("org_id", org.id).order("category").order("name")),
    run(sb.from("events").select("id,title,starts_at").eq("org_id", org.id)),
  ]);
  const E = Object.fromEntries(evs.map((e) => [e.id, e]));
  const books = evs.length ? await run(sb.from("event_equipment").select("*").in("event_id", evs.map((e) => e.id)).neq("status", "cancelled")) : [];
  const active = books.filter((b) => b.ownership !== "owned" && b.status !== "returned" && (!E[b.event_id]?.starts_at || new Date(E[b.event_id].starts_at).getTime() > Date.now() - 30 * 864e5))
    .sort((a, b) => new Date(a.return_by || a.pickup_at || E[a.event_id]?.starts_at || 0) - new Date(b.return_by || b.pickup_at || E[b.event_id]?.starts_at || 0));
  const deposits = books.filter((b) => b.deposit != null && !b.deposit_back);
  let filter = "all";
  const q = inp({ type: "search", placeholder: "Search equipment", "aria-label": "Search equipment" });
  const chips = h("div", { class: "chips" });
  const grid = h("div", { class: "stack" });
  const draw = () => {
    chips.replaceChildren(...[["all", "Everything"], ["owned", "We own"], ["hire", "We hire"], ["lend", "We lend out"]].map(([k, l]) => h("button", { class: "chip", "aria-pressed": k === filter ? "true" : "false", style: k === filter ? "background:var(--saf2);border-color:var(--saf2);color:#fffdf8;font-weight:600" : "", onclick: () => { filter = k; draw(); } }, l)));
    const t = q.value.toLowerCase();
    const l = inv.filter((x) => (filter === "all" || (filter === "lend" ? x.lend_out : x.ownership === filter)) && (!t || JSON.stringify(x).toLowerCase().includes(t)));
    const cats = EQ_CATS.map((c) => [c, l.filter((x) => x.category === c)]).filter(([, a]) => a.length);
    grid.replaceChildren(...(cats.length ? cats.map(([c, a]) => h("section", { class: "stack" }, h("h3", { text: c }), h("div", { class: "grid" }, a.map((x) => invCard(x, org, lead))))) : [h("p", { class: "note", text: inv.length ? "Nothing matches." : "No equipment saved yet. Add the sound system, stage, chairs or tents your group owns, and the ones you usually hire." })]));
  };
  q.oninput = draw; draw();
  body.append(
    h("div", { class: "panel" }, h("h2", { text: "Rentals" }),
      active.length ? h("ul", { class: "list" }, active.map((b) => h("li", {},
        h("span", { class: "grow" }, h("a", { href: `#/event/${b.event_id}/equipment`, text: `${b.qty > 1 ? b.qty + " × " : ""}${b.name}` }), h("span", { class: "note", text: ` · ${E[b.event_id]?.title || ""}${b.supplier ? " · " + b.supplier : ""}` })),
        h("span", { class: "badge " + (overdue(b) ? "red" : b.status === "booked" || b.status === "picked up" || b.status === "set up" ? "ok" : ""), text: overdue(b) ? "Overdue" : EQ_STATUS.find(([k]) => k === b.status)?.[1] || b.status }),
        h("span", { class: "note", text: b.return_by ? "Return " + whenShort(b.return_by) : b.pickup_at ? "Pick up " + whenShort(b.pickup_at) : "" }))))
        : h("p", { class: "note", text: "No rentals in progress. Rentals you add to a program's Equipment tab show up here with pickup and return dates." }),
      deposits.length ? h("p", { class: "info", text: `Deposits not yet back: ${money(deposits.reduce((a, b) => a + num(b.deposit), 0))} across ${deposits.length} rental${deposits.length > 1 ? "s" : ""}.` }) : null),
    h("div", { class: "spread" }, h("h2", { text: "Our equipment list" }), h("div", { style: "width:min(280px,100%)" }, q)), chips, grid,
    lead ? invForm(org, null) : h("p", { class: "note", text: "Group leaders can add and edit equipment." }));
}
async function rentalsDue() {
  const ids = S.orgs.map((o) => o.id); if (!ids.length) return null;
  try {
    const evs = await run(sb.from("events").select("id,title").in("org_id", ids));
    if (!evs.length) return null;
    const soon = new Date(Date.now() + 3 * 864e5).toISOString();
    const l = await run(sb.from("event_equipment").select("id,event_id,name,qty,return_by,status,ownership").in("event_id", evs.map((e) => e.id)).in("status", ["booked", "picked up", "set up"]).neq("ownership", "owned").lte("return_by", soon).order("return_by"));
    if (!l.length) return null;
    const T = Object.fromEntries(evs.map((e) => [e.id, e.title]));
    return h("div", { class: "panel" }, h("h2", { text: "Rentals to return" }), h("ul", { class: "list" }, l.map((b) => h("li", {}, h("a", { class: "grow", href: `#/event/${b.event_id}/equipment`, text: `${b.qty > 1 ? b.qty + " × " : ""}${b.name} · ${T[b.event_id] || ""}` }), h("span", { class: "badge " + (overdue(b) ? "red" : "sky"), text: (overdue(b) ? "Overdue since " : "Due ") + whenShort(b.return_by) })))));
  } catch { return null; }
}

// ---------- garlands ----------
const GARLAND_GUIDE = [
  ["Small Deities (up to 12 in)", "8 to 14 in", "Thin single strand; small flowers like jasmine or mini carnations."],
  ["Medium Deities (12 to 24 in)", "16 to 30 in", "Single or double strand; carnations, chrysanthemum petals, rose buds."],
  ["Large Deities (over 24 in)", "30 to 48 in", "Thicker garland; marigold, carnation, rose; add tulasi only for Krishna and Visnu forms as your pujaris direct."],
  ["Srila Prabhupada murti", "20 to 36 in", "Match the murti's size; ask your pujari."],
  ["Guest or speaker", "36 to 42 in", "Standard welcome garland; marigold or carnation; never offered to Deities after wearing."],
];
async function garlandsView(org, body) {
  const sizes = await run(sb.from("garland_sizes").select("*").eq("org_id", org.id).order("name"));
  const nm = inp({ required: true, placeholder: "Sri Sri Radha Krishna" }), ln = inp({ type: "number", min: 1, step: "0.5", placeholder: "24" }), nt = inp({ placeholder: "Double strand, roses" });
  body.append(
    h("div", { class: "panel" }, h("h2", { text: "Garland guide" }), h("p", { class: "note", text: "Typical lengths (end to end, hanging). Measure your own Deities and save the sizes below." }),
      h("table", {}, h("thead", {}, h("tr", {}, h("th", { text: "For" }), h("th", { text: "Length" }), h("th", { text: "Style" }))), h("tbody", {}, GARLAND_GUIDE.map((g) => h("tr", {}, g.map((c) => h("td", { text: c }))))))),
    h("div", { class: "panel" }, h("h2", { text: "How to make a garland" }),
      h("ol", { class: "steps" }, ["Gather a long needle (6 to 12 in), strong thread or fishing line, scissors, a damp cloth and fresh flowers.", "Cut a thread twice the finished length plus 8 in, double it and knot one end.", "Remove stems; pierce each flower through the centre of its base.", "Push flowers firmly together so no thread shows; alternate colours in a repeating pattern.", "Tie the ends securely, add a tassel or bow if your pujaris use one.", "Keep finished garlands cool under a damp cloth until offering. Flowers smelled by anyone are not offered."].map((s) => h("li", { text: s }))),
      h("p", { class: "note", text: "Supplies: wholesale flower markets, florists and Indian grocery stores often take bulk orders with a few days' notice. Save the good ones in Suppliers under \"Flowers and garlands\"." })),
    h("div", { class: "panel" }, h("h2", { text: "Our Deity and guest sizes" }),
      sizes.length ? h("ul", { class: "list" }, sizes.map((z) => h("li", {}, h("strong", { style: "width:5em", text: z.length_in ? z.length_in + " in" : "" }), h("div", { class: "grow" }, h("strong", { text: z.name }), z.notes ? h("span", { class: "note", style: "display:block", text: z.notes }) : null),
        h("button", { class: "btn ghost small", "aria-label": "Remove " + z.name, onclick: async () => { try { await run(sb.from("garland_sizes").delete().eq("id", z.id)); render(); } catch (e) { oops(e); } } }, "Remove")))) : h("p", { class: "note", text: "No sizes saved yet." }),
      h("form", { class: "f", onsubmit: async (e) => { e.preventDefault(); try { await run(sb.from("garland_sizes").insert({ org_id: org.id, name: nm.value.trim(), length_in: num(ln.value) || null, notes: nt.value.trim() || null })); render(); } catch (er) { oops(er); } } },
        h("div", { class: "two" }, field("For", nm), field("Length (inches)", ln), field("Style and notes", nt)), h("button", { class: "btn ghost", type: "submit" }, "Save size"))));
}

// ---------- events ----------
async function renderEventForm(orgId, ev) {
  const editing = !!ev;
  orgId = orgId || ev?.org_id;
  if (ev ? !canRun(ev) : !isLeader(orgId)) { app.replaceChildren(empty("Leaders only", "Ask a group admin to make you a leader so you can plan programs.")); return; }
  const org = S.orgs.find((o) => o.id === orgId) || (ev?.org_name ? { name: ev.org_name } : undefined);
  let kind = ev?.kind || "Sunday Feast";
  const title = inp({ value: ev?.title || "", placeholder: "Optional: we'll use the type and date" });
  const local = ev?.starts_at ? new Date(new Date(ev.starts_at).getTime() - new Date(ev.starts_at).getTimezoneOffset() * 6e4).toISOString().slice(0, 16) : "";
  const when = h("input", { type: "datetime-local", value: local });
  const hours = inp({ type: "number", min: 0.5, step: 0.5, value: ev?.hours ?? 3 });
  const venue = inp({ value: ev?.venue || "", placeholder: "Temple hall, park pavilion, home" }), address = inp({ value: ev?.address || "" }), city = inp({ value: ev?.city || org?.city || "", placeholder: "City, State" });
  const expected = inp({ type: "number", min: 0, value: ev?.expected ?? "", placeholder: "Optional" }), kids = inp({ type: "number", min: 0, max: 100, value: ev?.kids_pct ?? 15 });
  const setting = sel([["urban", "City (good transit)"], ["suburban", "Suburban"], ["rural", "Rural (most people drive)"]], ev?.setting || "suburban");
  const vis = sel([["public", "Public: on the festival calendar"], ["unlisted", "Unlisted: anyone with the link"], ["members", "Members of the group"], ["private", "Private: leaders only"]], ev?.visibility || "members");
  const desc = h("textarea", { placeholder: "What guests should know: program schedule, what to bring, dress, parking.", value: ev?.description || "" });
  const mainNote = h("textarea", { rows: 2, maxlength: 500, placeholder: "For example: Doors open at 5:30. Please bring a chair.", value: ev?.settings?.rsvp?.mainNote || "" });
  const hot = h("input", { type: "checkbox", checked: ev?.settings?.hot || null });
  const onNow = partsOn(ev);
  const partBoxes = PARTS.map(([k, l, d]) => [k, h("input", { type: "checkbox", checked: onNow.includes(k) || null })]);
  const partsField = h("div", { class: "stack", style: "gap:6px" }, PARTS.map(([k, l, d], i) => h("label", { class: "check" }, partBoxes[i][1], h("span", {}, h("strong", { text: l }), h("span", { class: "note", text: " · " + d })))),
    h("div", { class: "row", style: "gap:6px" }, h("button", { type: "button", class: "btn ghost small", onclick: () => partBoxes.forEach(([, b]) => (b.checked = true)) }, "All"), h("button", { type: "button", class: "btn ghost small", onclick: () => partBoxes.forEach(([, b]) => (b.checked = false)) }, "None")));
  const chosenParts = () => partBoxes.filter(([, b]) => b.checked).map(([k]) => k);
  const draftKey = "fs_draft_event_" + orgId;
  const F = { title, when, hours, venue, address, city, expected, kids, setting, vis, desc, mainNote };
  let restored = false;
  if (!editing) { try { const d = JSON.parse(localStorage.getItem(draftKey) || "null"); if (d) { for (const [k, el] of Object.entries(F)) if (d[k] != null) el.value = d[k]; if (d.kind) kind = d.kind; hot.checked = !!d.hot; restored = true; } } catch {} }
  const saveDraft = () => { if (editing) return; try { localStorage.setItem(draftKey, JSON.stringify({ ...Object.fromEntries(Object.entries(F).map(([k, el]) => [k, el.value])), kind, hot: hot.checked, at: Date.now() })); } catch {} };
  Object.values(F).forEach((el) => el.addEventListener("input", saveDraft)); hot.addEventListener("change", saveDraft);
  const kindBox = h("div", { class: "choices", role: "group", "aria-label": "Type of program" });
  const preview = h("div", { class: "stats" });
  const checkOut = h("div", { class: "stack" });
  // Custom program types: any name is allowed. Ones this group has used before are offered again.
  const bookBox = h("div");
  const ownKinds = new Set();
  const allKinds = () => [...KINDS, ...[...new Set([...ownKinds, kind])].filter((k) => !KINDS.some(([x]) => x === k)).map((k) => [k, "Your own program"])];
  const pickKind = (k) => {
    // Only replace a title the app filled in itself, never one the organizer wrote.
    const t = title.value.trim(), auto = !t || allKinds().some(([x]) => t.startsWith(x) && /^( \d{4}| · .*\d{4})?$/.test(t.slice(x.length)));
    ownKinds.add(kind); kind = k;
    if (auto) title.value = k + (when.value ? " " + new Date(when.value).getFullYear() : "");
    draw(); saveDraft();
  };
  const ownName = inp({ maxlength: 60, placeholder: "For example: Youth retreat" });
  const showOwn = (on) => { ownBox.hidden = !on; addKindBtn.setAttribute("aria-expanded", String(on)); if (on) ownName.focus(); else ownName.value = ""; };
  const addOwn = () => {
    const name = ownName.value.trim().replace(/\s+/g, " ");
    if (!name) { toast("Type a name for your program first"); ownName.focus(); return; }
    const same = allKinds().find(([k]) => k.toLowerCase() === name.toLowerCase());
    pickKind(same ? same[0] : name); showOwn(false);
  };
  ownName.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); addOwn(); } else if (e.key === "Escape") { showOwn(false); addKindBtn.focus(); } });
  const addKindBtn = h("button", { type: "button", class: "choice add", "aria-expanded": "false", onclick: () => showOwn(ownBox.hidden) }, h("strong", { text: "+ Add your own" }), h("small", { text: "Give the program a custom title" }));
  const ownBox = h("div", { class: "own-kind" }, field("Name of your program", ownName), h("div", { class: "row" }, h("button", { type: "button", class: "btn primary", onclick: addOwn }, "Add to the list"), h("button", { type: "button", class: "btn ghost", onclick: () => showOwn(false) }, "Cancel")));
  ownBox.hidden = true;
  const draw = () => {
    kindBox.replaceChildren(...allKinds().map(([k, d]) => h("button", { type: "button", class: "choice", "aria-pressed": k === kind ? "true" : "false", onclick: () => pickKind(k) }, h("strong", { text: k }), h("small", { text: d }))), addKindBtn);
    bookBox.replaceChildren(bookLink(kind));
    const c = calc({ kind, expected: expected.value, kids_pct: kids.value, hours: hours.value, setting: setting.value, settings: { hot: hot.checked } });
    preview.replaceChildren(stat(fmtN(c.N), "people expected"), stat(fmtN(c.plates), "plates of prasadam"), stat(fmtN(c.waterGal, 1), "gallons of water"), stat(c.volTotal, "volunteers suggested"), stat(c.cars, "parking spaces"), stat(c.toilets || "Host", "restrooms"));
  };
  [expected, kids, hours, setting, hot, when].forEach((el) => el.addEventListener("input", draw));
  draw();
  run(sb.from("events").select("kind").eq("org_id", orgId).limit(1000)).then((rows) => { rows.forEach((r) => r.kind && ownKinds.add(r.kind)); draw(); }).catch(() => {});
  const checkDate = async () => {
    checkOut.replaceChildren(h("p", { class: "note", text: "Checking…" }));
    const day = when.value ? when.value.slice(0, 10) : null;
    const out = [];
    if (day) {
      const from = new Date(day + "T00:00"); const to = new Date(from.getTime() + 864e5);
      const mine = await run(sb.from("events").select("id,title,starts_at,org_id").in("org_id", S.orgs.map((o) => o.id)).gte("starts_at", from.toISOString()).lt("starts_at", to.toISOString()));
      const pub = await run(sb.from("events").select("id,title,starts_at,city").eq("visibility", "public").gte("starts_at", from.toISOString()).lt("starts_at", to.toISOString()));
      const clashes = [...mine, ...pub.filter((p) => !mine.some((m) => m.id === p.id))].filter((x) => x.id !== ev?.id);
      out.push(clashes.length ? h("div", { class: "caution" }, h("strong", { text: "Possible clash: " }), clashes.map((c) => `${c.title} (${fmtTime(c.starts_at)}${c.city ? ", " + c.city : ""})`).join("; ")) : h("p", { class: "info", text: "No other Festival Seva programs found on that day." }));
    } else out.push(h("p", { class: "note", text: "Pick a date to check for clashes." }));
    if (day) { const hn = await holidayNote(day).catch(() => null); if (hn) out.push(hn); }
    const g = await geocode(city.value).catch(() => null);
    if (g) out.push(await weatherBox(g.lat, g.lng, day));
    const q = encodeURIComponent(`events in ${city.value || "my city"} ${day || ""}`);
    out.push(h("p", { class: "note" }, "Local events (big games, parades, other festivals) can affect parking and turnout. We can't check every local calendar, so please also look: ",
      h("a", { href: "https://www.google.com/search?q=" + q, target: "_blank", rel: "noopener" }, "search the web"), ", ",
      h("a", { href: "https://www.google.com/search?q=" + encodeURIComponent(`site:eventbrite.com events ${city.value || ""} ${day || ""}`), target: "_blank", rel: "noopener" }, "Eventbrite"), ", and your city's events page."));
    checkOut.replaceChildren(...out);
  };
  app.replaceChildren(h("div", { class: "head" }, h("span", { class: "kick", text: org?.name }), h("h1", { text: editing ? "Program settings" : "Plan a new program" }), restored ? h("p", { class: "info" }, "We kept your unfinished program from last time. ", h("button", { type: "button", class: "btn ghost small", onclick: () => { try { localStorage.removeItem(draftKey); } catch {} render(); } }, "Start fresh")) : null),
    h("form", { class: "f", onsubmit: async (e) => {
      e.preventDefault();
      if (!ownBox.hidden && ownName.value.trim()) addOwn(); // typed a name but didn't press "Add to the list"
      const btn = e.submitter; if (btn) btn.disabled = true;
      try {
        const g = (!editing || city.value !== ev.city) ? await geocode(city.value).catch(() => null) : null;
        const autoTitle = kind + (when.value ? " · " + new Date(when.value).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "");
        const parts = chosenParts();
        const row = { org_id: orgId, kind, title: title.value.trim() || autoTitle, starts_at: when.value ? new Date(when.value).toISOString() : null, hours: num(hours.value) || 3, venue: venue.value.trim() || null, address: address.value.trim() || null, city: city.value.trim() || null, expected: Math.max(0, Math.round(num(expected.value))), kids_pct: Math.round(num(kids.value)), setting: setting.value, visibility: vis.value, description: desc.value.trim() || null, fasting: FASTING[kind] || null, settings: { ...(ev?.settings || {}), hot: hot.checked, parts, ...(mainNote.value.trim() || ev?.settings?.rsvp ? { rsvp: { ...(ev?.settings?.rsvp || {}), mainNote: mainNote.value.trim() } } : {}) }, ...(g ? { lat: g.lat, lng: g.lng } : {}) };
        if (editing) { await run(sb.from("events").update(row).eq("id", ev.id)); toast("Saved"); go("#/event/" + ev.id); return; }
        const made = await run(sb.from("events").insert(row).select().single());
        if (parts.includes("tasks")) await run(sb.from("tasks").insert(starterTasks(made)));
        if (parts.includes("teams")) await run(sb.from("teams").insert(starterTeams(made)));
        try { localStorage.removeItem(draftKey); } catch {}
        toast("Program created with a starter checklist and teams"); go("#/event/" + made.id);
      } catch (er) { oops(er); } finally { if (btn) btn.disabled = false; }
    } },
      h("fieldset", { class: "panel" }, h("legend", { text: "1. What kind of program?" }), kindBox, ownBox, bookBox),
      h("fieldset", { class: "panel" }, h("legend", { text: "2. When and where (all optional)" }), field("Title", title), h("div", { class: "two" }, field("Starts", when), field("Hours long", hours)),
        h("div", { class: "two" }, field("Venue", venue), field("Address", address), field("City", city)), field("Note (optional)", mainNote, "Shown with the date and place, on the program and on the RSVP page."),
        h("div", { class: "row" }, h("button", { type: "button", class: "btn ghost", onclick: () => checkDate().catch(oops) }, "Check date, clashes and weather")), checkOut),
      h("fieldset", { class: "panel" }, h("legend", { text: "3. How many people? (optional)" }), h("div", { class: "two" }, field("Expected guests", expected), field("Children (%)", kids), field("Setting", setting)),
        h("label", { class: "check" }, hot, "Hot weather or outdoors in summer (more water)"), preview),
      h("fieldset", { class: "panel" }, h("legend", { text: "4. What does this program need?" }), h("p", { class: "note", text: "Everything is optional. Switch on only the parts you want; you can change this any time with Edit program." }), partsField),
      h("fieldset", { class: "panel" }, h("legend", { text: "5. Who can see it?" }), field("Visibility", vis), field("Description for guests", desc), h("p", { class: "note", text: "Need guests to sign a disclaimer? After saving, open the program's Guests tab and choose Disclaimer and sign off. You can add a flyer and pictures there too." })),
      h("div", { class: "row" }, h("button", { class: "btn primary", type: "submit" }, editing ? "Save changes" : "Create program"), h("a", { class: "btn ghost", href: editing ? "#/event/" + ev.id : "#/org/" + orgId }, "Cancel"))));
}
// ---------- program parts, readiness lights and progress ----------
// Every part is optional. A program only shows the parts its organizers switch on.
const PARTS = [
  ["prasadam", "Prasadam", "Menu, recipes and quantities"],
  ["tasks", "Checklist", "Jobs to do before and on the day"],
  ["teams", "Teams", "Team leaders, assistants and volunteers"],
  ["equipment", "Equipment and venue", "Sound, stage, venue, tents, rentals"],
  ["guests", "Guests and RSVPs", "Guest page, replies, check-in"],
  ["chat", "Chat", "Messages for the organizing team"],
  ["saved", "Saved", "Links, notes and files"],
];
const PART_KEYS = PARTS.map(([k]) => k);
const partsOn = (ev) => Array.isArray(ev?.settings?.parts) ? ev.settings.parts.filter((k) => PART_KEYS.includes(k)) : PART_KEYS;
const TRACKED = [["details", "Date, place and headcount", "settings"], ["prasadam", "Prasadam", "prasadam"], ["tasks", "Checklist", "tasks"], ["teams", "Teams", "teams"], ["equipment", "Equipment and venue", "equipment"], ["guests", "Guests and RSVPs", "guests"]];
async function loadStatus(evs) {
  const ids = evs.map((e) => e.id); const out = {};
  if (!ids.length) return out;
  const get = (q) => run(q).catch(() => []);
  const [menu, tasks, teams, eq, rs] = await Promise.all([
    get(sb.from("menu_items").select("event_id").in("event_id", ids)),
    get(sb.from("tasks").select("event_id,done").in("event_id", ids)),
    get(sb.from("teams").select("event_id,leader_name,leader_id").in("event_id", ids)),
    get(sb.from("event_equipment").select("event_id,status").in("event_id", ids)),
    get(sb.from("rsvps").select("event_id,adults,kids,status").in("event_id", ids)),
  ]);
  for (const e of evs) {
    const by = (l) => l.filter((x) => x.event_id === e.id);
    const t = by(tasks), tm = by(teams), q = by(eq).filter((x) => x.status !== "cancelled"), r = by(rs).filter((x) => (x.status || "going") === "going");
    out[e.id] = { status: partStatus(e, { menu: by(menu).length, tasksDone: t.filter((x) => x.done).length, tasksTotal: t.length, teamsLed: tm.filter((x) => x.leader_name || x.leader_id).length, teamsTotal: tm.length,
      eqIn: q.filter((x) => ["booked", "picked up", "set up", "returned"].includes(x.status)).length, eqTotal: q.length, going: r.reduce((a, x) => a + num(x.adults) + num(x.kids), 0) }) };
  }
  return out;
}
function partStatus(ev, d) {
  const on = partsOn(ev), ready = ev.settings?.ready || {};
  const days = ev.starts_at ? (new Date(ev.starts_at).getTime() - Date.now()) / 864e5 : null;
  const soon = days != null && days <= 14, verySoon = days != null && days <= 7;
  const rows = [];
  for (const [k, label, tab] of TRACKED) {
    if (k !== "details" && !on.includes(k)) continue;
    let pct = 0, text = "";
    if (k === "details") {
      const miss = [!ev.starts_at && "date", !(ev.venue || ev.address) && "place", !(num(ev.expected) > 0) && "headcount"].filter(Boolean);
      pct = (3 - miss.length) / 3; text = miss.length ? "Missing: " + miss.join(", ") : "All set";
    } else if (k === "prasadam") { pct = d.menu ? 0.75 : 0; text = d.menu ? `${d.menu} dish${d.menu > 1 ? "es" : ""} on the menu. Tick Ready when cooks and shopping are sorted.` : "No menu yet"; }
    else if (k === "tasks") { pct = d.tasksTotal ? d.tasksDone / d.tasksTotal : 0; text = d.tasksTotal ? `${d.tasksDone} of ${d.tasksTotal} done` : "No checklist items yet"; }
    else if (k === "teams") { pct = d.teamsTotal ? d.teamsLed / d.teamsTotal : 0; text = d.teamsTotal ? `${d.teamsLed} of ${d.teamsTotal} teams have a leader` : "No teams yet"; }
    else if (k === "equipment") { pct = d.eqTotal ? d.eqIn / d.eqTotal : 0; text = d.eqTotal ? `${d.eqIn} of ${d.eqTotal} items booked or in hand` : "Nothing listed yet"; }
    else if (k === "guests") { const exp = num(ev.expected); pct = exp ? Math.min(1, d.going / exp) : (d.going ? 1 : 0); text = `${fmtN(d.going)} coming${exp ? ` of ${fmtN(exp)} expected` : ""}`; }
    if (ready[k]) pct = 1;
    const light = pct >= 1 ? "green" : (pct === 0 && soon) || (verySoon && pct < 0.5) ? "red" : pct > 0 ? "amber" : "grey";
    rows.push({ k, label, tab, pct, text: ready[k] && k !== "details" ? "Marked ready" + (text ? " · " + text : "") : text, light, ready: !!ready[k] });
  }
  const pct = rows.length ? rows.reduce((a, r) => a + r.pct, 0) / rows.length : 0;
  return { rows, pct, attention: rows.filter((r) => r.light === "red").length, todo: rows.filter((r) => r.light !== "green").length };
}
const LIGHT = { green: ["Ready", "var(--green)"], amber: ["In progress", "var(--gold)"], red: ["Needs attention", "var(--red)"], grey: ["Not started", "var(--soft)"] };
const pbar = (pct, color, big) => h("div", { class: "bar" + (big ? " big" : ""), role: "progressbar", "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": Math.round(pct * 100) }, h("span", { style: `width:${Math.round(pct * 100)}%;background:${color}` }));
const overallColor = (st) => st.attention ? "var(--red)" : st.pct >= 1 ? "var(--green)" : "var(--gold)";
function statusPanel(ev, st, lead) {
  const toggle = async (k, on) => {
    const ready = { ...(ev.settings?.ready || {}), [k]: on };
    try { await run(sb.from("events").update({ settings: { ...(ev.settings || {}), ready } }).eq("id", ev.id)); toast(on ? "Marked ready" : "Ready mark removed"); render(); } catch (e) { oops(e); }
  };
  const summary = st.pct >= 1 ? "Everything is ready." : st.attention ? `${st.attention} part${st.attention > 1 ? "s need" : " needs"} attention.` : `${st.todo} part${st.todo > 1 ? "s" : ""} still in progress.`;
  return h("div", { class: "panel" },
    h("div", { class: "spread" }, h("h2", { text: "Program status" }), h("strong", { style: "font-size:22px", text: Math.round(st.pct * 100) + "% ready" })),
    pbar(st.pct, overallColor(st), true), h("p", { class: "note", text: summary + (lead ? " Tick Ready when a part is fully sorted." : "") }),
    h("ul", { class: "status-list" }, st.rows.map((r) => h("li", {},
      h("span", { class: "light", style: `background:${LIGHT[r.light][1]}`, title: LIGHT[r.light][0] }),
      h("div", { class: "grow" }, h("div", { class: "spread" }, h("a", { href: `#/event/${ev.id}/${r.tab}`, text: r.label }), h("span", { class: "note", text: LIGHT[r.light][0] })), pbar(r.pct, LIGHT[r.light][1]), h("span", { class: "note", text: r.text })),
      lead && r.k !== "details" ? h("label", { class: "check", style: "font-size:14px;white-space:nowrap" }, h("input", { type: "checkbox", checked: r.ready || null, onchange: (e) => toggle(r.k, e.target.checked) }), "Ready") : null))));
}
const cardStatus = (e) => {
  const st = S.status?.[e.id]?.status; if (!st) return null;
  return h("div", { class: "stack", style: "gap:4px" }, pbar(st.pct, overallColor(st)), h("span", { class: "note", text: `${Math.round(st.pct * 100)}% ready${st.attention ? ` · ${st.attention} need${st.attention > 1 ? "" : "s"} attention` : st.pct < 1 ? ` · ${st.todo} in progress` : ""}` }));
};

const stat = (b, s) => h("div", { class: "stat" }, h("b", { text: String(b) }), h("span", { text: s }));

async function renderEvent(id, tab) {
  const ev = await run(sb.from("events").select("*").eq("id", id).maybeSingle());
  if (!ev) { app.replaceChildren(h("div", { class: "pad" }, empty("This program isn't open to you", "It may be for members only, or it was deleted. Ask the organizer for an invite link to their group.", h("a", { class: "btn primary", href: "#/" }, "Go home")))); return; }
  const org = S.orgs.find((o) => o.id === ev.org_id);
  ev.org_name = org?.name || (await run(sb.rpc("org_public", { o: ev.org_id })).catch(() => []))?.[0]?.name || "Group";
  const lead = canRun(ev);
  const on = partsOn(ev);
  const tabs = [["plan", "Plan"], ...[["prasadam", "Prasadam"], ["tasks", "Checklist"], ["teams", "Teams"], ["equipment", "Equipment"], ["guests", "Guests"], ["chat", "Chat"], ["saved", "Saved"]].filter(([k]) => on.includes(k))];
  if (lead) tabs.push(["settings", "Edit"]);
  const body = h("div", { class: "stack" });
  app.replaceChildren(
    h("div", { class: "head" }, h("span", { class: "kick" }, org ? h("a", { href: "#/org/" + ev.org_id, text: org.name }) : ev.org_name, ` · ${ev.kind}`), h("h1", { text: ev.title }),
      h("p", { class: "note", text: [fmtDate(ev.starts_at) + (ev.starts_at ? " · " + fmtTime(ev.starts_at) : ""), ev.venue, ev.city].filter(Boolean).join(" · ") }), rsvpCfg(ev).mainNote ? h("p", { style: "white-space:pre-line", text: rsvpCfg(ev).mainNote }) : null,
      lead ? h("div", { class: "row noprint", style: "gap:6px;margin-top:6px" },
        tab === "settings" ? null : h("a", { class: "btn primary small", href: `#/event/${id}/settings` }, "Edit program"),
        h("button", { class: "btn ghost small", onclick: () => setArchived(ev, !ev.archived_at) }, ev.archived_at ? "Restore from archive" : "Archive"),
        canDelete(ev) ? h("button", { class: "btn ghost small danger", onclick: () => deleteEvent(ev, () => go(inGroup(ev) ? "#/org/" + ev.org_id : "#/")) }, "Delete") : null) : null),
    h("nav", { class: "tabs", "aria-label": "Program sections" }, tabs.map(([k, l]) => h("a", { href: `#/event/${id}/${k}`, "aria-current": k === tab ? "page" : "false" }, l))), body);
  if (tab === "plan") await eventPlan(ev, body, lead);
  if (tab === "prasadam") await eventPrasadam(ev, body, lead);
  if (tab === "tasks") await eventTasks(ev, body);
  if (tab === "teams") await eventTeams(ev, body, lead);
  if (tab === "equipment") await eventEquipment(ev, body, lead);
  if (tab === "guests") await eventGuests(ev, body, lead);
  if (tab === "chat") body.append(await chatView({ orgId: ev.org_id, eventId: ev.id, title: "Program chat", ev }));
  if (tab === "saved") await savedList(body, { event_id: ev.id, org_id: ev.org_id });
  if (tab === "settings" && lead) {
    await renderEventForm(ev.org_id, ev);
    app.append(h("div", { class: "panel", style: "margin-top:18px" }, h("h2", { text: "Archive and files" }),
      h("p", { class: "note", text: ev.archived_at ? "This program is in the archive." : "Archive the program when it's over. It stays searchable in the group's Archive and can be reused next year." }),
      h("div", { class: "row" },
        h("button", { class: "btn ghost", onclick: () => setArchived(ev, !ev.archived_at) }, ev.archived_at ? "Move out of archive" : "Archive program"),
        h("button", { class: "btn ghost", onclick: () => exportEvent(ev).catch(oops) }, "Download festival file"),
        isLeader(ev.org_id) ? h("button", { class: "btn ghost", onclick: () => reuseEvent(ev).catch(oops) }, "Reuse as template") : null)));
    if (canDelete(ev)) app.append(h("div", { class: "panel", style: "margin-top:18px" }, h("h2", { text: "Delete program" }), h("p", { class: "note", text: "Removes the program with its checklist, teams, menu, RSVPs and chat. This cannot be undone." }),
      h("button", { class: "btn ghost danger", onclick: () => deleteEvent(ev, () => go(inGroup(ev) ? "#/org/" + ev.org_id : "#/")) }, "Delete program")));
  }
}
const guestLink = (ev) => `${C.siteUrl || location.origin}/#/e/${ev.slug}`;

async function eventPlan(ev, body, lead) {
  const st = (await loadStatus([ev]))[ev.id];
  if (st) body.append(statusPanel(ev, st.status, lead));
  body.append(bookLink(ev.kind));
  const c = calc(ev);
  const [tasks, rsvps] = await Promise.all([run(sb.from("tasks").select("id,done").eq("event_id", ev.id)), run(sb.from("rsvps").select("adults,kids,status,checked_in,created_at").eq("event_id", ev.id))]);
  const done = tasks.filter((t) => t.done).length;
  const RT = rsvpTotals(rsvps), rs = RT.going;
  body.append(
    h("div", { class: "stats" }, stat(fmtN(c.N), `expected (${c.adults} adults, ${c.kids} children)`), stat(rs, `RSVP going${RT.maybe ? ` (+${RT.maybe} maybe)` : ""}`), stat(`${done}/${tasks.length}`, "checklist done"), stat(fmtN(c.plates), `plates (incl. ${Math.round(c.buffer * 100)}% extra)`)),
    rs > 0 ? h("div", { class: rs > c.N ? "caution" : "info" }, `RSVPs: ${RT.going} going and ${RT.maybe} maybe. `, rs > c.N ? `That's more than the ${c.N} you expected. ` : "",
      lead ? h("button", { class: "btn ghost small", onclick: async () => { const n = Math.ceil((RT.going + RT.maybe * 0.5) * 1.2); if (!confirm(`Set expected guests to ${n}? (going + half of maybe + 20% walk-ins)`)) return; try { await run(sb.from("events").update({ expected: n }).eq("id", ev.id)); render(); } catch (e) { oops(e); } } }, "Plan from RSVPs") : null) : null,
    ev.fasting ? h("div", { class: "caution" }, h("strong", { text: "Fasting note: " }), ev.fasting) : null,
    h("div", { class: "cols" },
      h("div", { class: "panel" }, h("h2", { text: "Logistics" }),
        h("table", {}, h("tbody", {},
          tr("Drinking water", `${fmtN(c.waterGal, 1)} gallons (about ${c.waterCases} cases of 24 bottles)`),
          tr("Restrooms", c.toilets ? `${c.toilets} total, including ${c.accessible} accessible` : "Host facilities are enough"),
          tr("Parking", `${c.cars} spaces${c.cars > 60 ? ` (about ${fmtN(c.acres, 1)} acres)` : ""}`),
          tr("Plates, cups, spoons", `${fmtN(c.plateSets)} sets`),
          tr("Trash bags", `${c.trashBags}`))),
        h("p", { class: "note", text: "Rules of thumb: 1 pint of water per person per hour, 1 restroom per 50 guests, 1 car per 2.75 people (1.75 rural), 150 cars per acre. Adjust to your venue." })),
      h("div", { class: "panel" }, h("h2", { text: "Volunteers" }),
        h("table", {}, h("tbody", {}, Object.entries(c.vol).filter(([, v]) => v).map(([k, v]) => tr(k, `${v}`)), tr("Total", `${c.volTotal}`))),
        h("a", { class: "btn ghost small", href: `#/event/${ev.id}/teams` }, "Set up teams"))),
    h("div", { class: "panel" }, h("h2", { text: "Weather" }), await weatherBox(ev.lat, ev.lng, ev.starts_at)),
    ev.visibility !== "private" && ev.visibility !== "members" ? h("div", { class: "panel" }, h("h2", { text: "Guest page" }), h("p", { class: "note", text: "Share this link for RSVPs, questions and giving." }),
      h("p", { style: "word-break:break-all;font-weight:600", text: guestLink(ev) }),
      h("div", { class: "row" }, h("button", { class: "btn ghost small", onclick: () => copy(guestLink(ev)) }, "Copy link"), h("a", { class: "btn ghost small", href: "#/e/" + ev.slug }, "Open guest page"), lead ? h("a", { class: "btn ghost small", href: `#/event/${ev.id}/guests?pics=1` }, picsOf(ev).length ? "Change pictures" : "Add flyer or pictures") : null,
        h("a", { class: "btn ghost small", href: wa(`Hare Krishna! You're invited: ${ev.title}, ${guestWhen(ev)}. Details and RSVP: ${guestLink(ev)}`), target: "_blank", rel: "noopener" }, "Share on WhatsApp")))
      : h("p", { class: "note", text: "This program is " + ev.visibility + ". Make it public or unlisted in Settings to get a guest page." }));
}
const tr = (a, b) => h("tr", {}, h("th", { scope: "row", text: a, style: "text-transform:none;font-size:15px;color:inherit;letter-spacing:0" }), h("td", { text: b }));

// ---------- prasadam for an event ----------
const UNITS = { g: ["g", 1, "mass"], kg: ["g", 1000, "mass"], oz: ["g", 28.35, "mass"], lb: ["g", 453.6, "mass"], ml: ["ml", 1, "vol"], l: ["ml", 1000, "vol"], liter: ["ml", 1000, "vol"], tsp: ["ml", 4.93, "vol"], tbsp: ["ml", 14.79, "vol"], cup: ["ml", 236.6, "vol"], cups: ["ml", 236.6, "vol"], qt: ["ml", 946, "vol"], gal: ["ml", 3785, "vol"] };
// 1.5 -> "1½", so cups and spoons read the way cooks measure them.
const FRAC = [[0, ""], [.25, "¼"], [1 / 3, "⅓"], [.5, "½"], [2 / 3, "⅔"], [.75, "¾"], [1, ""]];
function cooks(n) {
  const w = Math.floor(n), f = FRAC.find(([v]) => Math.abs(n - w - v) < .03);
  if (!f || (!w && !f[1] && f[0] === 0)) return fmtN(n, n < 1 ? 2 : 1);
  return f[0] === 1 ? fmtN(w + 1) : (w ? fmtN(w) : "") + f[1];
}
function showQty(q, unit) {
  const u = UNITS[(unit || "").toLowerCase()];
  if (!q) return unit || "to taste";
  if (!u) return `${q < 10 ? cooks(q) : fmtN(q)} ${unit || ""}`.trim();
  const base = q * u[1], cup = /^cup/i.test(unit);
  if (u[2] === "mass") return base >= 1000 ? `${fmtN(base / 1000, 2)} kg (${fmtN(base / 453.6, 1)} lb)` : `${fmtN(base)} g`;
  if (base >= (cup ? 3800 : 1000)) return `${fmtN(base / 1000, 2)} L (${fmtN(base / 3785, 2)} gal)`;
  const even = (n) => FRAC.some(([v]) => Math.abs(n - Math.floor(n) - v) < .03);
  if (base >= 58 && (base > 237 || cup || even(base / 236.6))) return `${cooks(base / 236.6)} ${base > 240 ? "cups" : "cup"}`;
  return base >= 14 ? `${cooks(base / 14.79)} tbsp` : `${cooks(base / 4.93)} tsp`;
}
function shoppingList(items) {
  const map = new Map();
  for (const it of items) {
    const r = it.recipes; if (!r) continue;
    const f = num(it.plates) / Math.max(1, num(r.serves));
    for (const g of r.ingredients || []) {
      const u = UNITS[(g.unit || "").toLowerCase()];
      const key = (g.name || "").trim().toLowerCase() + "|" + (u ? u[2] : (g.unit || "").toLowerCase());
      const cur = map.get(key) || { name: (g.name || "").trim(), unit: u ? u[0] : g.unit || "", qty: 0, from: new Set() };
      cur.qty += num(g.q) * f * (u ? u[1] : 1); cur.from.add(r.title); map.set(key, cur);
    }
  }
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
}
const menuBadges = (r) => { const d = RR.diet(r); return [d.vegan === "yes" ? h("span", { class: "badge ok", style: "margin-left:6px", text: "Vegan" }) : null, d.ekadasi === "yes" ? h("span", { class: "badge sky", style: "margin-left:6px", text: "Ekadasi" }) : null]; };
async function eventPrasadam(ev, body, lead) {
  const c = calc(ev);
  const items = await run(sb.from("menu_items").select("id, plates, recipe_id, recipes(id,title,category,serves,ingredients,steps)").eq("event_id", ev.id).order("created_at"));
  body.append(h("div", { class: "info" }, `${fmtN(c.plates)} plates planned. Rough guide per plate: 65 g raw rice, 4 oz sabji, 8 to 10 oz dal. For this program that is about ${fmtN(c.riceKg, 1)} kg (${fmtN(c.riceKg * 2.2046)} lb) raw rice, ${fmtN(c.sabjiKg, 1)} kg sabji and ${fmtN(c.dalL, 1)} L dal.`));
  const menu = h("div", { class: "panel" }, h("div", { class: "spread" }, h("h2", { text: "Menu" }), h("button", { class: "btn ghost small noprint", onclick: () => print() }, "Print menu and list")));
  if (!items.length) menu.append(h("p", { class: "note", text: "No dishes yet. Add recipes from the library below." }));
  else menu.append(h("table", {}, h("thead", {}, h("tr", {}, h("th", { text: "Dish" }), h("th", { class: "n", text: "Plates" }), lead ? h("th", { class: "noprint" }) : null)),
    h("tbody", {}, items.map((it) => {
      const p = h("input", { type: "number", min: 1, value: it.plates, style: "width:100px;min-height:38px", "aria-label": "Plates for " + (it.recipes?.title || "dish"), disabled: !lead || null });
      p.onchange = async () => { try { await run(sb.from("menu_items").update({ plates: Math.max(1, Math.round(num(p.value))) }).eq("id", it.id)); render(); } catch (e) { oops(e); } };
      return h("tr", {}, h("td", {}, h("a", { href: "#/recipe/" + it.recipe_id, text: it.recipes?.title || "Recipe removed" }), h("span", { class: "note", text: " · " + (it.recipes?.category || "") }), it.recipes ? menuBadges(it.recipes) : null),
        h("td", { class: "n" }, p), lead ? h("td", { class: "n noprint" }, h("button", { class: "btn ghost small", onclick: async () => { try { await run(sb.from("menu_items").delete().eq("id", it.id)); render(); } catch (e) { oops(e); } } }, "Remove")) : null);
    }))));
  body.append(menu);
  if (lead) {
    const all = await run(sb.from("recipes").select("id,title,category,serves").order("title"));
    const pick = sel([["", "Choose a recipe…"], ...all.map((r) => [r.id, `${r.title} (${r.category})`])], "");
    const plates = inp({ type: "number", min: 1, value: c.plates, style: "width:120px" });
    body.append(h("form", { class: "panel f noprint", onsubmit: async (e) => { e.preventDefault(); if (!pick.value) return; try { await run(sb.from("menu_items").insert({ event_id: ev.id, recipe_id: pick.value, plates: Math.round(num(plates.value)) })); render(); } catch (er) { oops(er); } } },
      h("h3", { text: "Add a dish" }), h("div", { class: "two" }, field("Recipe", pick), field("Plates", plates)), h("div", { class: "row" }, h("button", { class: "btn primary", type: "submit" }, "Add to menu"), h("a", { class: "btn ghost", href: "#/recipes" }, "Browse recipes"), h("a", { class: "btn ghost", href: "#/recipe-new" }, "Share a new recipe"))));
  }
  const list = shoppingList(items);
  body.append(h("div", { class: "panel" }, h("div", { class: "spread" }, h("h2", { text: "Shopping list" }), list.length ? h("button", { class: "btn ghost small noprint", onclick: () => copy(list.map((l) => `${l.name}: ${showQty(l.qty, l.unit)}`).join("\n")) }, "Copy list") : null),
    list.length ? h("ul", { class: "ing" }, list.map((l) => h("li", {}, h("span", { class: "q", text: showQty(l.qty, l.unit) }), h("span", {}, l.name, h("span", { class: "note", text: " · " + [...l.from].join(", ") }))))) : h("p", { class: "note", text: "Add dishes to build the list." }),
    h("p", { class: "note", text: "Quantities are scaled from each recipe's serving size. Round up for safety and check with your head cook." })));
}

// ---------- checklist ----------
async function eventTasks(ev, body) {
  const [tasks, teams] = await Promise.all([run(sb.from("tasks").select("*").eq("event_id", ev.id).order("sort").order("created_at")), run(sb.from("teams").select("id,name").eq("event_id", ev.id))]);
  const T = Object.fromEntries(teams.map((t) => [t.id, t.name]));
  const areas = [...new Set(tasks.map((t) => t.area))];
  for (const a of areas) {
    body.append(h("div", { class: "panel" }, h("h2", { text: a }), h("ul", { class: "list" }, tasks.filter((t) => t.area === a).map((t) => {
      const cb = h("input", { type: "checkbox", checked: t.done || null, "aria-label": t.title, style: "width:22px;height:22px;accent-color:#e8822a" });
      const li = h("li", { class: "task" + (t.done ? " done" : "") }, cb, h("div", { class: "grow" }, h("span", { text: t.title }), h("span", { class: "note", style: "display:block", text: [t.due ? "Due " + fmtDate(t.due + "T12:00", { month: "short", day: "numeric" }) : null, T[t.team_id]].filter(Boolean).join(" · ") })),
        teamPicker(t, teams), h("button", { class: "btn ghost small", "aria-label": "Delete " + t.title, onclick: async () => { try { await run(sb.from("tasks").delete().eq("id", t.id)); render(); } catch (e) { oops(e); } } }, "×"));
      cb.onchange = async () => { try { await run(sb.from("tasks").update({ done: cb.checked }).eq("id", t.id)); li.classList.toggle("done", cb.checked); } catch (e) { cb.checked = !cb.checked; oops(e); } };
      return li;
    }))));
  }
  const title = inp({ required: true, placeholder: "Pick up 40 lb basmati rice" }), area = inp({ value: "General", list: "areas" }), due = h("input", { type: "date" });
  body.append(h("datalist", { id: "areas" }, ["Logistics", "Prasadam", "Deities", "People", "Outreach", "Clean-up", "General"].map((x) => h("option", { value: x }))),
    h("form", { class: "panel f", onsubmit: async (e) => { e.preventDefault(); try { await run(sb.from("tasks").insert({ event_id: ev.id, title: title.value.trim(), area: area.value.trim() || "General", due: due.value || null, sort: tasks.length })); render(); } catch (er) { oops(er); } } },
      h("h3", { text: "Add a task" }), h("div", { class: "two" }, field("Task", title), field("Area", area), field("Due", due)), h("button", { class: "btn primary", type: "submit" }, "Add task")));
}
function teamPicker(t, teams) {
  if (!teams.length) return null;
  const s = sel([["", "No team"], ...teams.map((x) => [x.id, x.name])], t.team_id || "", { "aria-label": "Team for " + t.title, style: "width:auto;min-height:38px" });
  s.onchange = async () => { try { await run(sb.from("tasks").update({ team_id: s.value || null }).eq("id", t.id)); toast("Assigned"); } catch (e) { oops(e); } };
  return s;
}

// ---------- teams ----------
async function eventTeams(ev, body, lead) {
  const teams = await run(sb.from("teams").select("*").eq("event_id", ev.id).order("created_at"));
  const mem = await run(sb.from("org_members").select("user_id").eq("org_id", ev.org_id));
  const profs = mem.length ? await run(sb.from("profiles").select("id,name,status,busy_minutes,last_seen").in("id", mem.map((m) => m.user_id))) : [];
  const P = Object.fromEntries(profs.map((p) => [p.id, p]));
  const admins = await run(sb.from("event_admins").select("*").eq("event_id", ev.id).order("created_at")).catch(() => null);
  if (lead) body.append(festivalAdmins(ev, teams, admins));
  body.append(h("div", { class: "grid" }, teams.map((t) => {
    const ta = (admins || []).filter((a) => a.team_id === t.id).map((a) => a.name);
    const leader = t.leader_id ? P[t.leader_id] : null; const [cls, label] = presence(leader);
    const card = h("div", { class: "card" }, h("h3", { text: t.name }),
      h("p", {}, h("strong", { text: "Leader: " }), leader ? h("span", {}, h("span", { class: "dot " + cls }), " ", leader.name, h("span", { class: "note", text: " · " + label })) : (t.leader_name || "Not chosen")),
      ta.length ? h("p", {}, h("strong", { text: "Festival admin: " }), ta.join(", ")) : null,
      t.assistants ? h("p", {}, h("strong", { text: "Assistants: " }), t.assistants) : null, t.contact ? h("p", { class: "note", text: t.contact }) : null, t.notes ? h("p", { class: "note", text: t.notes }) : null);
    if (lead) card.append(h("button", { class: "btn ghost small", onclick: () => { card.replaceWith(teamForm(ev, t, profs)); } }, "Edit"));
    return card;
  })), lead ? teamForm(ev, null, profs) : null,
  h("div", { class: "panel" }, h("h2", { text: "Who's around" }), h("ul", { class: "list" }, profs.map((p) => { const [cls, label] = presence(p); return h("li", {}, h("span", { class: "dot " + cls }), h("span", { class: "grow", text: p.name || "Member" }), h("span", { class: "note", text: label })); }))));
}
// Festival admins: full control of this one program, nothing else in the group or the app.
function festivalAdmins(ev, teams, admins) {
  const box = h("div", { class: "panel", id: "festival-admins" }), may = canDelete(ev) || S.festivals.has(ev.id);
  const canRemove = (a) => canDelete(ev) || (may && a.added_by === S.user.id);
  if (!admins) { box.append(h("h2", { text: "Festival admins" }), h("p", { class: "note", text: "This section is being set up. Please check back soon." })); return box; }
  const link = `${C.siteUrl || location.origin}/#/event/${ev.id}/plan`, T = Object.fromEntries(teams.map((t) => [t.id, t.name]));
  const invite = (a) => `Hare Krishna ${a.name}! You are invited to be an admin for ${ev.title}. Please open this link and sign in with ${a.email}: ${link}`;
  box.append(h("h2", { text: "Festival admins" }), h("p", { class: "note", text: "A festival admin can run this festival only: details, teams, checklist, prasadam, equipment, guests, RSVPs and chat. They can invite other admins to it. They can't delete it, or see the group's other programs, members or settings." }),
    admins.length ? h("ul", { class: "list" }, admins.map((a) => h("li", {}, h("div", { class: "grow" }, h("strong", { text: a.name }), h("span", { class: "note", style: "display:block", text: [a.email, T[a.team_id] ? T[a.team_id] + " team" : null].filter(Boolean).join(" · ") })),
      may ? h("button", { type: "button", class: "btn ghost small", onclick: () => copy(invite(a)) }, "Copy message") : null, may ? h("a", { class: "btn ghost small", href: wa(invite(a)), target: "_blank", rel: "noopener" }, "WhatsApp") : null,
      canRemove(a) ? h("button", { type: "button", class: "btn ghost small danger", "aria-label": "Remove admin " + a.name, onclick: async () => { if (!confirm(`Remove ${a.name} as an admin of this festival? They lose access right away.`)) return; try { await run(sb.from("event_admins").delete().eq("id", a.id)); toast("Admin removed"); render(); } catch (e) { oops(e); } } }, "Remove") : null))) : h("p", { class: "note", text: "No festival admins yet." }));
  if (!may) { box.append(h("p", { class: "note", text: "To add someone, ask the group's admin or a festival admin." })); return box; }
  const name = inp({ required: true, maxlength: 200, placeholder: "Full name" }), email = inp({ type: "email", required: true, maxlength: 200, placeholder: "The email they sign in with" }), team = sel([["", "No particular team"], ...teams.map((t) => [t.id, t.name])], "");
  box.append(h("form", { class: "f", onsubmit: async (e) => {
    e.preventDefault(); const mail = email.value.trim().toLowerCase();
    if (admins.some((a) => a.email === mail)) { toast("That email is already an admin of this festival"); return; }
    const btn = e.submitter; if (btn) btn.disabled = true;
    try { await run(sb.from("event_admins").insert({ event_id: ev.id, name: name.value.trim(), email: mail, team_id: team.value || null })); toast("Invited. Now send them the message"); render(); } catch (er) { oops(er); if (btn) btn.disabled = false; }
  } }, h("h3", { text: "Invite a festival admin" }), h("div", { class: "two" }, field("Name", name), field("Email", email), field("Team (optional)", team)), h("p", { class: "note", text: "They must sign in with exactly this email. The app doesn't email them, so send them the message after you invite them." }), h("div", { class: "row" }, h("button", { class: "btn primary", type: "submit" }, "Invite admin"))));
  return box;
}
function teamForm(ev, t, profs) {
  const name = inp({ required: true, value: t?.name || "", placeholder: "Kitchen, Parking, Kirtan…" });
  const leader = sel([["", "Choose from members…"], ...profs.map((p) => [p.id, p.name || "Member"])], t?.leader_id || "");
  const lname = inp({ value: t?.leader_name || "", placeholder: "Or type a name" });
  const asst = inp({ value: t?.assistants || "", placeholder: "Names, separated by commas" });
  const contact = inp({ value: t?.contact || "", placeholder: "Phone or WhatsApp group link" });
  const notes = h("textarea", { value: t?.notes || "" });
  return h("form", { class: "panel f", onsubmit: async (e) => {
    e.preventDefault();
    const row = { event_id: ev.id, name: name.value.trim(), leader_id: leader.value || null, leader_name: lname.value.trim() || null, assistants: asst.value.trim() || null, contact: contact.value.trim() || null, notes: notes.value.trim() || null };
    try { if (t) await run(sb.from("teams").update(row).eq("id", t.id)); else await run(sb.from("teams").insert(row)); render(); } catch (er) { oops(er); }
  } }, h("h3", { text: t ? "Edit team" : "Add a team" }), h("div", { class: "two" }, field("Team", name), field("Leader", leader), field("Leader (not on the app)", lname), field("Assistants", asst), field("Contact", contact)), field("Notes", notes),
    h("div", { class: "row" }, h("button", { class: "btn primary", type: "submit" }, "Save team"), t ? h("button", { type: "button", class: "btn ghost danger", onclick: async () => { if (!confirm("Remove this team?")) return; try { await run(sb.from("teams").delete().eq("id", t.id)); render(); } catch (e) { oops(e); } } }, "Remove team") : null));
}

// ---------- guests ----------
async function eventGuests(ev, body, lead) {
  const checkinMode = parse().q.get("checkin") === "1";
  const [rsvps, qs] = await Promise.all([run(sb.from("rsvps").select("*").eq("event_id", ev.id).order("created_at", { ascending: false })), run(sb.from("guest_questions").select("*").eq("event_id", ev.id).order("created_at", { ascending: false }))]);
  const T = rsvpTotals(rsvps);
  let faq = Array.isArray(ev.faq) ? [...ev.faq] : [];
  const saveFaq = async () => { try { await run(sb.from("events").update({ faq }).eq("id", ev.id)); toast("FAQ saved"); render(); } catch (e) { oops(e); } };
  body.append(
    h("div", { class: "stats" }, stat(T.going, `going (${T.adults} adults, ${T.kids} children)`), stat(T.maybe, "maybe"), stat(T.no, "can't come"), stat(`${T.checked}/${T.going}`, "checked in"), stat(qs.filter((q) => !q.answer).length, "questions waiting")),
    h("div", { class: "panel" }, h("h2", { text: "Add an RSVP" }), h("p", { class: "note", text: "For phone calls, WhatsApp replies and walk-ins at the door." }), quickRsvpForm(ev, () => render())),
    checkinMode ? null : arrivalsPanel(ev, rsvps),
    lead && !checkinMode ? picsPanel(ev) : null,
    lead && !checkinMode ? rsvpPanel(ev, parse().q.get("edit") === "1") : null,
    await waiverPanel(ev, rsvps, lead),
    guestList(ev, rsvps, lead, checkinMode),
    qs.length ? h("div", { class: "panel" }, h("h2", { text: "Guest questions" }), h("p", { class: "note", text: "The guest helper sends you anything it can't answer from the FAQ." }),
      h("ul", { class: "list" }, qs.map((q) => {
        const a = inp({ value: q.answer || "", placeholder: "Your answer", "aria-label": "Answer" });
        const addFaq = h("input", { type: "checkbox", checked: true });
        return h("li", { style: "display:grid;gap:8px" }, h("strong", { text: q.question }), h("span", { class: "note", text: [q.contact, fmtDate(q.created_at)].filter(Boolean).join(" · ") }),
          lead ? h("form", { class: "row", onsubmit: async (e) => { e.preventDefault(); try { await run(sb.from("guest_questions").update({ answer: a.value.trim() }).eq("id", q.id)); if (addFaq.checked && a.value.trim()) { faq.push({ q: q.question, a: a.value.trim() }); await saveFaq(); } else render(); } catch (er) { oops(er); } } },
            h("div", { style: "flex:1" }, a), h("label", { class: "check" }, addFaq, "Add to FAQ"), h("button", { class: "btn ghost small", type: "submit" }, "Save")) : (q.answer ? h("p", { text: q.answer }) : null));
      }))) : null,
    h("div", { class: "panel" }, h("h2", { text: "FAQ for the guest helper" }), h("p", { class: "note", text: "The helper answers guests from these answers and the program details only." }),
      faq.length ? h("ul", { class: "list" }, faq.map((f, i) => h("li", {}, h("div", { class: "grow" }, h("strong", { text: f.q }), h("span", { style: "display:block", text: f.a })), lead ? h("button", { class: "btn ghost small", onclick: () => { faq.splice(i, 1); saveFaq(); } }, "Remove") : null))) : h("p", { class: "note", text: "No FAQ answers yet." }),
      lead ? (() => { const fq = inp({ placeholder: "Is there parking?" }), fa = inp({ placeholder: "Yes, free parking behind the temple." }); return h("form", { class: "f", onsubmit: (e) => { e.preventDefault(); if (!fq.value.trim() || !fa.value.trim()) return; faq.push({ q: fq.value.trim(), a: fa.value.trim() }); saveFaq(); } }, h("div", { class: "two" }, field("Question", fq), field("Answer", fa)), h("button", { class: "btn ghost", type: "submit" }, "Add to FAQ")); })() : null),
    null);
  const ch = sb.channel("guests-" + ev.id).on("postgres_changes", { event: "INSERT", schema: "public", table: "rsvps", filter: `event_id=eq.${ev.id}` }, (p) => { toast(`New RSVP: ${p.new.name}`); liveRefresh(); }).subscribe();
  S.live.push(ch);
}
// Phone, email and address of a guest. "contact" keeps a joined copy, which older RSVPs have instead.
const PHONE = /^[+\d][\d\s().-]{6,}$/;
const phoneOf = (r) => r.phone || (PHONE.test(r.contact || "") ? r.contact : "");
// WhatsApp needs a country code; a plain ten-digit number is taken as a US one.
const waNum = (r) => { const d = phoneOf(r).replace(/\D/g, ""); return d.length === 10 && !phoneOf(r).trim().startsWith("+") ? "1" + d : d; };
const emailOf = (r) => r.email || (/@/.test(r.contact || "") && !r.phone ? r.contact : "");
const joinContact = (phone, email) => [email, phone].filter(Boolean).join(", ") || null;
function detailInputs(r = {}, cfg = {}) {
  const need = (k) => cfg[k] === "required", opt = (k, t) => need(k) ? t : t + " (optional)";
  const phone = inp({ type: "tel", autocomplete: "tel", maxlength: 60, required: need("phone"), value: phoneOf(r) }), email = inp({ type: "email", autocomplete: "email", maxlength: 200, required: need("email"), value: emailOf(r) }), address = inp({ autocomplete: "street-address", maxlength: 400, required: need("address"), value: r.address || "", placeholder: "Street, city, state, ZIP" });
  const el = [cfg.phone === "off" && cfg.email === "off" ? null : h("div", { class: "two" }, cfg.phone === "off" ? null : field(opt("phone", "Phone number"), phone), cfg.email === "off" ? null : field(opt("email", "Email"), email)), cfg.address === "off" ? null : field(opt("address", "Home address"), address)];
  const on = (k, f) => cfg[k] === "off" ? null : f.value.trim() || null;
  return { el, get: () => ({ phone: on("phone", phone), email: on("email", email), address: on("address", address) }), clear: () => [phone, email, address].forEach((f) => (f.value = "")) };
}
// Site admins can correct every detail of an RSVP.
function rsvpEditForm(ev, r, done) {
  const name = inp({ value: r.name || "", required: true, maxlength: 200 }), det = detailInputs(r), note = h("textarea", { value: r.note || "", rows: 2 });
  const adults = inp({ type: "number", min: 0, max: 200, step: 1, value: num(r.adults) }), kids = inp({ type: "number", min: 0, max: 200, step: 1, value: num(r.kids) });
  const st = sel([["going", "Going"], ["maybe", "Maybe"], ["no", "Can't come"]], r.status || "going"), src = sel([["guest", "The guest"], ["organizer", "An organizer"]], r.source || "guest");
  const at = h("input", { type: "datetime-local", required: true, value: toLocal(r.created_at) }), here = h("input", { type: "checkbox", checked: r.checked_in || null }), arr = arrivalInput(ev, r.arrives_at);
  return h("form", { class: "f waiver", style: "flex:1 1 100%", onsubmit: async (e) => {
    e.preventDefault(); const btn = e.submitter; if (btn) btn.disabled = true;
    try {
      const row = { name: name.value.trim(), ...det.get(), note: note.value.trim() || null, adults: Math.round(num(adults.value)), kids: Math.round(num(kids.value)), status: st.value, source: src.value, arrives_at: arr.get(), checked_in: here.checked };
      row.contact = joinContact(row.phone, row.email) || (/@/.test(r.contact || "") || phoneOf(r) ? null : r.contact);
      if (at.value !== toLocal(r.created_at)) row.created_at = new Date(at.value).toISOString();
      const saved = await run(sb.from("rsvps").update(row).eq("id", r.id).select().single());
      Object.assign(r, saved); toast("RSVP saved"); render();
    } catch (er) { oops(er); if (btn) btn.disabled = false; }
  } }, h("h3", { text: "Edit RSVP" }), field("Name", name), ...det.el, h("div", { class: "two" }, field("Answer", st), field("Adults", adults), field("Children", kids)), field("Note", note),
    h("div", { class: "two" }, field("Estimated arrival", arr.el), field("RSVP received", at), field("Added by", src)), h("label", { class: "check" }, here, "Checked in"),
    r.signedForms ? h("p", { class: "note", text: "This guest signed a form. Editing the RSVP does not change the signed form, which stays as they signed it." }) : null,
    h("div", { class: "row" }, h("button", { class: "btn primary", type: "submit" }, "Save RSVP"), h("button", { type: "button", class: "btn ghost", onclick: () => { S.typing = false; done(); } }, "Cancel")));
}
function guestList(ev, rsvps, lead, checkinMode) {
  let filter = checkinMode ? "going" : "all";
  const q = inp({ type: "search", placeholder: "Find a guest", "aria-label": "Find a guest" });
  const chips = h("div", { class: "chips" }), table = h("div");
  const csv = () => "Name,Phone,Email,Address,Status,Adults,Children,Arriving,Checked in,Added by,Note,Date\n" + rsvps.map((r) => [r.name, phoneOf(r), emailOf(r), r.address, STATUS[r.status || "going"][0], r.adults, r.kids, arrText(ev, r.arrives_at), r.checked_in ? "yes" : "", r.source, r.note, fmtDate(r.created_at)].map((x) => `"${String(x ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
  const draw = () => {
    chips.replaceChildren(...[["all", "All"], ["going", "Going"], ["maybe", "Maybe"], ["no", "Can't come"], ["in", "Checked in"], ["out", "Not here yet"]].map(([k, l]) => h("button", { class: "chip", "aria-pressed": filter === k ? "true" : "false", onclick: () => { filter = k; draw(); } }, l)));
    const t = q.value.toLowerCase();
    const l = rsvps.filter((r) => { const st = r.status || "going"; return (filter === "all" || filter === st || (filter === "in" && r.checked_in) || (filter === "out" && st === "going" && !r.checked_in)) && (!t || `${r.name} ${r.contact || ""} ${r.phone || ""} ${r.email || ""} ${r.address || ""}`.toLowerCase().includes(t)); });
    table.replaceChildren(l.length ? h("ul", { class: "list" }, l.map((r) => {
      const cb = h("input", { type: "checkbox", checked: r.checked_in || null, "aria-label": "Checked in: " + r.name, style: "width:26px;height:26px;accent-color:#3f6a3a" });
      cb.onchange = async () => { try { await run(sb.from("rsvps").update({ checked_in: cb.checked }).eq("id", r.id)); r.checked_in = cb.checked; toast(cb.checked ? `${r.name} checked in` : "Check-in removed"); } catch (e) { oops(e); cb.checked = !cb.checked; } };
      const st = sel([["going", "Going"], ["maybe", "Maybe"], ["no", "Can't come"]], r.status || "going", { "aria-label": "Status for " + r.name, style: "width:auto;min-height:38px" });
      st.onchange = async () => { try { await run(sb.from("rsvps").update({ status: st.value }).eq("id", r.id)); r.status = st.value; } catch (e) { oops(e); } };
      return h("li", {}, cb, h("div", { class: "grow" }, h("strong", { text: r.name }), h("span", { class: "note", style: "display:block", text: [`${num(r.adults)} adult${num(r.adults) === 1 ? "" : "s"}${num(r.kids) ? `, ${r.kids} child${num(r.kids) === 1 ? "" : "ren"}` : ""}`, r.status !== "no" && r.arrives_at ? "arriving " + arrText(ev, r.arrives_at) : null, r.phone || r.email ? [r.phone, r.email].filter(Boolean).join(" · ") : r.contact, r.address, r.note, r.source === "organizer" ? "added by organizer" : null].filter(Boolean).join(" · ") }), waiverOf(ev) && lead && (r.status || "going") === "going" ? h("span", { class: "badge " + (r.signedForms ? "ok" : ""), text: r.signedForms ? "Signed" : r.source === "organizer" ? "Not asked to sign yet (added by hand)" : new Date(r.created_at) < new Date(waiverOf(ev).at || 0) ? "Not asked to sign yet (replied before the disclaimer)" : "Not signed yet" }) : null),
        checkinMode ? null : st,
        phoneOf(r) ? h("a", { class: "btn ghost small", href: "https://wa.me/" + waNum(r), target: "_blank", rel: "noopener", "aria-label": "WhatsApp " + r.name }, "WhatsApp") : null,
        waiverOf(ev) && lead && !checkinMode && !r.signedForms && (r.status || "going") === "going" && ev.visibility !== "private" ? h("button", { class: "btn ghost small", "aria-label": "Ask to sign " + r.name, onclick: () => {
          const text = `Hare Krishna ${r.name}! Please read and sign the form for ${ev.title}: ${signLink(ev)}&r=${r.id}`, ph = waNum(r);
          if (ph) window.open(`https://wa.me/${ph}?text=${encodeURIComponent(text)}`, "_blank", "noopener"); else copy(text);
        } }, phoneOf(r) ? "Ask to sign (WhatsApp)" : "Copy message to sign") : null,
        S.logAdmin && !checkinMode ? h("button", { class: "btn ghost small", "aria-label": "Edit RSVP for " + r.name, onclick: (e) => { const li = e.target.closest("li"); li.replaceChildren(rsvpEditForm(ev, r, draw)); li.querySelector("input").focus(); } }, "Edit") : null,
        lead && !checkinMode ? h("button", { class: "btn ghost small", "aria-label": "Remove " + r.name, onclick: async () => { if (!confirm(`Remove ${r.name}'s RSVP?`)) return; try { await run(sb.from("rsvps").delete().eq("id", r.id)); render(); } catch (e) { oops(e); } } }, "×") : null);
    })) : h("p", { class: "note", text: rsvps.length ? "No guests match." : "No RSVPs yet." }));
  };
  q.oninput = draw; draw();
  return h("div", { class: "panel" }, h("div", { class: "spread" }, h("h2", { text: checkinMode ? "Check-in at the door" : "Guest list" }),
    h("div", { class: "row" }, checkinMode ? h("a", { class: "btn ghost small", href: `#/event/${ev.id}/guests` }, "Full guest list") : h("a", { class: "btn ghost small", href: `#/event/${ev.id}/guests?checkin=1` }, "Door check-in mode"),
      rsvps.length ? h("button", { class: "btn ghost small", onclick: () => copy(csv()) }, "Copy as spreadsheet") : null, h("button", { class: "btn ghost small", onclick: () => print() }, "Print"))),
    h("div", { style: "width:min(320px,100%)" }, q), chips, table);
}

// ---------- public guest page ----------
const words = (s) => (s || "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w.length > 2 && !["the", "and", "for", "are", "you", "what", "how", "can", "there", "this", "with", "will", "does", "have", "any", "about", "our", "your"].includes(w));
function answerFrom(ev, question) {
  const qw = words(question); if (!qw.length) return null;
  const facts = [
    ...(ev.faq || []).map((f) => ({ k: f.q + " " + f.a, a: f.a })),
    { k: "when time date start begin day", a: ev.starts_at ? `${guestWhen(ev)}, for about ${ev.hours} hours.` : null },
    { k: "where address location venue place directions map", a: [ev.venue, ev.address, ev.city].filter(Boolean).join(", ") || null },
    { k: "fast fasting eat food prasadam feast meal dinner lunch", a: ev.fasting ? ev.fasting + " Prasadam (sanctified vegetarian food) is served to all guests." : "Prasadam (sanctified vegetarian food) is served to all guests." },
    { k: "cost price ticket free pay entry", a: "Check the program details above; most programs are free and donations are welcome." },
    { k: "donate donation give support zelle venmo cash", a: "Thank you! Ways to give are listed on this page under Support this program." },
  ].filter((f) => f.a);
  let best = null, score = 0;
  for (const f of facts) { const fw = new Set(words(f.k)); const s = qw.filter((w) => fw.has(w) || [...fw].some((x) => x.startsWith(w.slice(0, 5)))).length / qw.length; if (s > score) { score = s; best = f; } }
  return score >= 0.34 ? best.a : null;
}
function icsFor(ev) {
  const d = (x) => new Date(x).toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
  const end = new Date(new Date(ev.starts_at).getTime() + num(ev.hours || 3) * 36e5);
  const txt = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Festival Seva//EN", "BEGIN:VEVENT", `UID:${ev.id}@festivalseva`, `DTSTAMP:${d(new Date())}`, `DTSTART:${d(ev.starts_at)}`, `DTEND:${d(end)}`, `SUMMARY:${ev.title}`, `LOCATION:${[ev.venue, ev.address, ev.city].filter(Boolean).join(", ")}`, `URL:${guestLink(ev)}`, "END:VEVENT", "END:VCALENDAR"].join("\r\n");
  return URL.createObjectURL(new Blob([txt], { type: "text/calendar" }));
}
// ---------- RSVP page settings ----------
// Organizers choose how dates look and what the form asks. Kept in events.settings.rsvp; blanks mean the usual page.
const DATE_LOOKS = {
  short: [{ weekday: "short", month: "short", day: "numeric", year: "numeric" }, "en-US"], long: [{ weekday: "long", month: "long", day: "numeric", year: "numeric" }, "en-US"],
  dayfirst: [{ weekday: "long", day: "numeric", month: "long", year: "numeric" }, "en-GB"], us: [{ month: "2-digit", day: "2-digit", year: "numeric" }, "en-US"], intl: [{ day: "2-digit", month: "2-digit", year: "numeric" }, "en-GB"],
};
// Programs longer than 2 hours ask every guest for an arrival time; "not sure yet" is always a fair answer.
const arrivalDefault = (ev) => ev?.starts_at && num(ev.hours) > 2 && num(ev.hours) <= 24 ? "required" : "optional";
const rsvpCfg = (ev) => ({ look: "short", clock: "12", showEnd: false, closes: null, heading: "", intro: "", button: "", mainNote: "", maybe: true, contact: "optional", adults: true, kids: true, note: true, arrival: arrivalDefault(ev), phone: "optional", address: "optional", email: ev?.settings?.rsvp?.contact || "optional", ...(ev?.settings?.rsvp || {}) });
const rsvpClosed = (ev) => { const c = rsvpCfg(ev).closes; return !!c && new Date(c).getTime() <= Date.now(); };
const lookDate = (d, look) => { const [o, l] = DATE_LOOKS[look] || DATE_LOOKS.short; return d.toLocaleDateString(l, o); };
const lookTime = (d, clock) => clock === "24" ? d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
const guestWhen = (ev, c = rsvpCfg(ev)) => {
  if (!ev.starts_at) return "Date to be announced";
  const a = new Date(ev.starts_at), b = new Date(a.getTime() + (num(ev.hours) || 3) * 36e5), end = a.toDateString() === b.toDateString() ? lookTime(b, c.clock) : `${lookDate(b, c.look)}, ${lookTime(b, c.clock)}`;
  return `${lookDate(a, c.look)} · ${lookTime(a, c.clock)}${c.showEnd ? " to " + end : ""}`;
};
// Estimated arrival. One-day programs offer half-hour choices; longer ones ask for a day and time.
const arrText = (ev, at) => { if (!at) return ""; const d = new Date(at), c = rsvpCfg(ev); return (ev.starts_at && new Date(ev.starts_at).toDateString() === d.toDateString() ? "" : d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }) + ", ") + lookTime(d, c.clock); };
function arrivalInput(ev, at, must = false) {
  const t0 = ev.starts_at ? new Date(ev.starts_at).getTime() : null, len = (num(ev.hours) || 3) * 36e5;
  if (!t0 || len > 24 * 36e5) { const el = h("input", { type: "datetime-local", value: toLocal(at) }); return { el, get: () => el.value ? new Date(el.value).toISOString() : null }; }
  const times = []; for (let t = Math.ceil((t0 - 36e5) / 18e5) * 18e5; t < t0 + len; t += 18e5) times.push(t);
  if (!times.includes(t0)) times.push(t0);
  const cur = at ? new Date(at).getTime() : null; if (cur && !times.includes(cur)) times.push(cur);
  times.sort((a, b) => a - b);
  const el = sel([["", must ? "Choose a time" : "Not sure yet"], ...times.map((t) => [t, arrText(ev, t) + (t === t0 ? " (start)" : "")]), ...(must ? [["unsure", "I'm not sure yet"]] : [])], cur || "");
  return { el, get: () => +el.value ? new Date(+el.value).toISOString() : null };
}
// How many people to expect at each hour, for the kitchen, parking and welcome teams.
function arrivalsPanel(ev, rsvps) {
  const l = rsvps.filter((r) => (r.status || "going") === "going"), known = l.filter((r) => r.arrives_at); if (!known.length) return null;
  const size = (r) => num(r.adults) + num(r.kids), by = new Map();
  for (const r of known) { const d = new Date(r.arrives_at); d.setMinutes(0, 0, 0); by.set(d.getTime(), (by.get(d.getTime()) || 0) + size(r)); }
  const top = Math.max(...by.values()), rest = l.filter((r) => !r.arrives_at).reduce((a, r) => a + size(r), 0);
  return h("div", { class: "panel" }, h("h2", { text: "When guests arrive" }), h("ul", { class: "list" }, [...by].sort((a, b) => a[0] - b[0]).map(([t, n]) => h("li", {}, h("strong", { style: "flex:0 0 150px", text: `${arrText(ev, t)} to ${lookTime(new Date(t + 36e5), rsvpCfg(ev).clock)}` }), h("div", { class: "grow", style: "flex:1 1 80px" }, bar(n, top)), h("span", { text: `${n} ${n === 1 ? "person" : "people"}` })))),
    h("p", { class: "note", text: "These are guests' own estimates, counting adults and children who are going." + (rest ? ` ${rest} more ${rest === 1 ? "person has" : "people have"} not given a time.` : "") }));
}
const toLocal = (iso) => iso ? new Date(new Date(iso).getTime() - new Date(iso).getTimezoneOffset() * 6e4).toISOString().slice(0, 16) : "";
function rsvpPanel(ev, open) {
  const box = h("div", { class: "panel", id: "rsvp-edit" });
  const view = () => {
    const c = rsvpCfg(ev);
    box.replaceChildren(h("div", { class: "spread" }, h("h2", { text: "RSVP page" }), h("span", { class: "badge " + (rsvpClosed(ev) ? "red" : "ok"), text: rsvpClosed(ev) ? "Closed" : "Open" })),
      h("p", { text: guestWhen(ev) }), h("p", { class: "note", text: c.closes ? `RSVPs ${rsvpClosed(ev) ? "closed" : "close"} ${lookDate(new Date(c.closes), c.look)}, ${lookTime(new Date(c.closes), c.clock)}` : "RSVPs have no closing date." }),
      h("div", { class: "row" }, h("button", { type: "button", class: "btn primary", onclick: edit }, "Edit RSVP page"), h("a", { class: "btn ghost", href: "#/e/" + ev.slug }, "See the page"), h("a", { class: "btn ghost", href: `#/event/${ev.id}/guests?disclaimer=1` }, waiverOf(ev) ? "Change disclaimer" : "Add a disclaimer")));
  };
  const edit = () => {
    const c = rsvpCfg(ev), chk = (v) => h("input", { type: "checkbox", checked: v || null });
    const start = h("input", { type: "datetime-local", value: toLocal(ev.starts_at) }), endAt = h("input", { type: "datetime-local", value: ev.starts_at ? toLocal(new Date(new Date(ev.starts_at).getTime() + (num(ev.hours) || 3) * 36e5).toISOString()) : "" }), closes = h("input", { type: "datetime-local", value: toLocal(c.closes) });
    const sample = new Date(ev.starts_at || Date.now());
    const look = sel(Object.keys(DATE_LOOKS).map((k) => [k, lookDate(sample, k) + ({ us: " (month first)", intl: " (day first)" }[k] || "")]), c.look), clock = sel([["12", "12 hour (6:30 PM)"], ["24", "24 hour (18:30)"]], c.clock);
    const showEnd = chk(c.showEnd), maybe = chk(c.maybe), adults = chk(c.adults), kids = chk(c.kids), note = chk(c.note);
    const ASK = [["optional", "Ask, but they can skip it"], ["required", "They must fill it in"], ["off", "Don't ask"]], phone = sel(ASK, c.phone), email = sel(ASK, c.email), address = sel(ASK, c.address);
    const arrival = sel([["optional", "Ask, but they can skip it"], ["required", "Everyone answers (a time, or not sure yet)"], ["off", "Don't ask"]], c.arrival);
    const heading = inp({ value: c.heading, placeholder: "RSVP", maxlength: 80 }), intro = h("textarea", { value: c.intro, rows: 3, maxlength: 1000, placeholder: "For example: Please reply by Friday so we can cook enough prasadam." }), button = inp({ value: c.button, placeholder: "Send RSVP", maxlength: 40 });
    const mainNote = h("textarea", { value: c.mainNote, rows: 2, maxlength: 500, placeholder: "For example: Doors open at 5:30. Please bring a chair." });
    const pv = h("p", { class: "info" });
    let span = ev.starts_at ? (num(ev.hours) || 3) * 36e5 : 3 * 36e5;
    const now = () => ({ look: look.value, clock: clock.value, showEnd: showEnd.checked });
    const draw = () => { pv.textContent = "Guests will see: " + guestWhen({ starts_at: start.value ? new Date(start.value).toISOString() : null, hours: span / 36e5 }, now()); };
    // Moving the start keeps the program the same length.
    start.addEventListener("input", () => { if (start.value) endAt.value = toLocal(new Date(new Date(start.value).getTime() + span).toISOString()); draw(); });
    endAt.addEventListener("input", () => { if (start.value && endAt.value) { const d = new Date(endAt.value) - new Date(start.value); if (d > 0) span = d; } draw(); });
    [look, clock, showEnd].forEach((x) => x.addEventListener("change", draw)); draw();
    const tick = (el, t) => h("label", { class: "check" }, el, t);
    box.replaceChildren(h("h2", { text: "Edit RSVP page" }),
      h("form", { class: "f", onsubmit: async (e) => {
        e.preventDefault();
        if (start.value && endAt.value && new Date(endAt.value) <= new Date(start.value)) { toast("The end must be after the start"); endAt.focus(); return; }
        const btn = e.submitter; if (btn) btn.disabled = true;
        try {
          const fresh = await run(sb.from("events").select("settings").eq("id", ev.id).single());
          const rsvp = { ...now(), closes: closes.value ? new Date(closes.value).toISOString() : null, heading: heading.value.trim(), intro: intro.value.trim(), mainNote: mainNote.value.trim(), button: button.value.trim(), maybe: maybe.checked, phone: phone.value, email: email.value, address: address.value, arrival: arrival.value, adults: adults.checked, kids: kids.checked, note: note.checked };
          await run(sb.from("events").update({ starts_at: start.value ? new Date(start.value).toISOString() : null, hours: Math.round(span / 36e5 * 100) / 100, settings: { ...(fresh.settings || {}), rsvp } }).eq("id", ev.id).select("id").single());
          toast("RSVP page saved"); if (parse().q.get("edit")) go(location.hash.split("?")[0]); else render();
        } catch (er) { oops(er); if (btn) btn.disabled = false; }
      } },
        h("h3", { text: "Dates and times" }), h("div", { class: "two" }, field("Starts", start), field("Ends", endAt)), field("RSVPs close (optional)", closes, "After this, guests see that RSVPs are closed. You can still add people yourself."),
        h("h3", { text: "How dates look" }), h("div", { class: "two" }, field("Date format", look), field("Time format", clock)), tick(showEnd, "Show the end time"), pv,
        field("Note with the main details (optional)", mainNote, "Shown at the top of the page, under the date and place."),
        h("h3", { text: "What the form asks" }), h("div", { class: "two" }, field("Phone number", phone), field("Email", email), field("Home address", address), field("Estimated arrival time", arrival)), tick(maybe, "Let guests answer \"Maybe\""), tick(adults, "How many adults"), tick(kids, "How many children"), tick(note, "A note to the organizers"),
        h("h3", { text: "Wording" }), field("Heading", heading), field("Message above the form", intro), field("Button", button),
        h("div", { class: "row" }, h("button", { class: "btn primary", type: "submit" }, "Save RSVP page"), h("button", { type: "button", class: "btn ghost", onclick: () => { S.typing = false; view(); } }, "Cancel"))));
  };
  if (open) edit(); else view();
  return box;
}

// ---------- flyer and pictures on the RSVP page ----------
// Kept in events.settings.images as [{path, alt}]; the first one is the flyer and shows large.
const MAX_PICS = 8;
const picsOf = (ev) => (Array.isArray(ev?.settings?.images) ? ev.settings.images : []).filter((x) => /^[\w-]+\/[\w.-]+$/.test(x?.path || "")).slice(0, MAX_PICS);
const picAlt = (ev, x, i) => x.alt || (i ? `Picture ${i + 1} for ${ev.title}` : `Flyer for ${ev.title}`);
// Makes any photo a sensible size. Redrawing it also removes hidden details such as where a photo was taken.
async function smallerPicture(file) {
  if (/pdf/i.test(file.type) || /\.pdf$/i.test(file.name)) throw new Error("That is a PDF. Please save the flyer as a picture (JPG or PNG) and try again.");
  let bmp; try { bmp = await createImageBitmap(file); } catch { throw new Error("This picture could not be opened. Please use a JPG or PNG."); }
  const k = Math.min(1, 1800 / Math.max(bmp.width, bmp.height)), cv = document.createElement("canvas");
  cv.width = Math.max(1, Math.round(bmp.width * k)); cv.height = Math.max(1, Math.round(bmp.height * k));
  const x = cv.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, cv.width, cv.height); x.drawImage(bmp, 0, 0, cv.width, cv.height);
  const blob = await new Promise((r) => cv.toBlob(r, "image/jpeg", 0.88)); if (!blob) throw new Error("This picture could not be prepared. Please try another.");
  return new File([blob], (file.name.replace(/\.[^.]*$/, "").replace(/[^\w-]+/g, "_").slice(0, 60) || "picture") + ".jpg", { type: "image/jpeg" });
}
async function shareFlyer(ev) {
  const text = `Hare Krishna! You're invited: ${ev.title}, ${guestWhen(ev)}. Details and RSVP: ${guestLink(ev)}`;
  const blob = await (await fetch(publicUrl(picsOf(ev)[0].path))).blob(), file = new File([blob], "flyer.jpg", { type: "image/jpeg" });
  if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file], text }); } catch (e) { if (e.name !== "AbortError") throw e; } return; }
  const a = h("a", { href: URL.createObjectURL(file), download: "flyer.jpg" }); document.body.append(a); a.click(); a.remove(); await copy(text); toast("Flyer saved and invitation copied. Paste it with the picture");
}
function picsPanel(ev) {
  const box = h("div", { class: "panel", id: "pictures" }), pics = picsOf(ev);
  // Always change the newest saved list, so two organizers don't undo each other.
  const change = async (fn) => {
    const fresh = await run(sb.from("events").select("settings").eq("id", ev.id).single());
    const images = fn(picsOf(fresh)).slice(0, MAX_PICS);
    await run(sb.from("events").update({ settings: { ...(fresh.settings || {}), images } }).eq("id", ev.id).select("id").single());
  };
  const input = h("input", { type: "file", accept: "image/*", multiple: true, hidden: true, "aria-label": "Choose pictures", onchange: async () => {
    const files = [...input.files].slice(0, MAX_PICS - pics.length); if (!files.length) return;
    if (input.files.length > files.length) toast(`Up to ${MAX_PICS} pictures can be shown`);
    add.disabled = true; add.textContent = "Uploading…";
    let done = 0; try { for (const f of files) { const path = await upload(await smallerPicture(f)); await change((l) => [...l, { path, alt: "" }]); done++; } } catch (e) { oops(e); }
    if (done) { toast(done === 1 ? "Picture added to the RSVP page" : `${done} pictures added to the RSVP page`); render(); } else { add.disabled = false; add.textContent = label; input.value = ""; }
  } });
  const label = pics.length ? "+ Add another picture" : "+ Add flyer or pictures", add = h("button", { type: "button", class: "btn " + (pics.length ? "ghost" : "primary"), onclick: () => input.click() }, label);
  const act = (text, fn, msg, cls = "") => h("button", { type: "button", class: "btn ghost small " + cls, onclick: async (e) => { e.target.disabled = true; try { await change(fn); toast(msg); render(); } catch (er) { oops(er); e.target.disabled = false; } } }, text);
  box.append(h("h2", { text: "Flyer and pictures" }), h("p", { class: "note", text: "Guests see these on the RSVP page. The first one is the flyer and shows large at the top. JPG or PNG." }),
    pics.length ? h("div", { class: "pics" }, pics.map((x, i) => {
      const alt = inp({ value: x.alt || "", maxlength: 200, placeholder: i ? "For example: Cows at the farm" : "For example: Festival flyer" });
      alt.onchange = () => change((l) => l.map((y) => y.path === x.path ? { ...y, alt: alt.value.trim() } : y)).then(() => { S.typing = false; toast("Description saved"); }).catch(oops);
      return h("div", { class: "waiver" }, h("img", { src: publicUrl(x.path), alt: picAlt(ev, x, i), loading: "lazy" }), i === 0 ? h("span", { class: "badge ok", text: "Flyer, shown large" }) : null,
        field("Description, for guests who can't see it", alt), h("div", { class: "row" }, i ? act("Make this the flyer", (l) => [...l.filter((y) => y.path === x.path), ...l.filter((y) => y.path !== x.path)], "Flyer changed") : null,
          act("Remove", (l) => l.filter((y) => y.path !== x.path), "Picture removed", "danger")));
    })) : null,
    h("div", { class: "row" }, pics.length < MAX_PICS ? add : h("span", { class: "note", text: `${MAX_PICS} pictures is the most a page can show.` }), input,
      pics.length ? h("button", { type: "button", class: "btn ghost", onclick: () => shareFlyer(ev).catch(oops) }, "Share flyer and RSVP") : null, h("a", { class: "btn ghost", href: "#/e/" + ev.slug }, "See the page")));
  return box;
}
const picLink = (ev, x, i, cls) => h("a", { class: cls, href: publicUrl(x.path), target: "_blank", rel: "noopener", title: "Open full size" }, h("img", { src: publicUrl(x.path), alt: picAlt(ev, x, i), loading: i ? "lazy" : null, onerror: (e) => e.target.closest("a").remove() }));
const guestPics = (ev) => { const p = picsOf(ev); return p.length ? h("div", { class: "guest-pics" }, picLink(ev, p[0], 0, "flyer"), p.length > 1 ? h("div", { class: "pics" }, p.slice(1).map((x, i) => picLink(ev, x, i + 1, "pic"))) : null) : null; };

// Every program's RSVPs, for the two site admin accounts only (also enforced in the database).
async function renderRsvpAdmin(id, q) {
  if (!S.logAdmin) { app.replaceChildren(h("div", { class: "pad" }, empty("Not available", "This page is only for the main admin accounts.", h("a", { class: "btn primary", href: "#/" }, "Go home")))); return; }
  if (id) {
    const ev = await run(sb.from("events").select("*").eq("id", id).maybeSingle());
    if (!ev) { app.replaceChildren(h("div", { class: "pad" }, empty("Program not found", "It may have been deleted.", h("a", { class: "btn primary", href: "#/rsvps" }, "All RSVPs")))); return; }
    const [rsvps, [org]] = await Promise.all([run(sb.from("rsvps").select("*").eq("event_id", id).order("created_at", { ascending: false })), run(sb.rpc("org_public", { o: ev.org_id }))]);
    const T = rsvpTotals(rsvps);
    app.replaceChildren(h("div", { class: "head" }, h("span", { class: "kick" }, h("a", { href: "#/rsvps", text: "All RSVPs" }), ` · ${org?.name || ""}`), h("h1", { text: ev.title }), h("p", { class: "note", text: guestWhen(ev) }), h("div", { class: "row" }, h("a", { class: "btn ghost small", href: `#/event/${id}/plan` }, "Open the full program"))),
      h("div", { class: "stack" }, h("div", { class: "stats" }, stat(T.going, `going (${T.adults} adults, ${T.kids} children)`), stat(T.maybe, "maybe"), stat(T.no, "can't come")),
        guestList(ev, rsvps, true, false), h("div", { class: "panel" }, h("h2", { text: "Add an RSVP" }), quickRsvpForm(ev, () => render())), picsPanel(ev), rsvpPanel(ev, q.get("edit") === "1")));
    return;
  }
  const evs = await run(sb.from("events").select("id,title,kind,starts_at,hours,settings,org_id,archived_at").order("starts_at", { ascending: false }).limit(500));
  const orgs = Object.fromEntries(await Promise.all([...new Set(evs.map((e) => e.org_id))].map(async (o) => [o, (await run(sb.rpc("org_public", { o })))?.[0]?.name || ""])));
  const s = inp({ type: "search", placeholder: "Find a program or group", "aria-label": "Find a program or group" }), grid = h("div", { class: "grid" });
  const draw = () => { const t = s.value.toLowerCase(), l = evs.filter((e) => !t || `${e.title} ${e.kind} ${orgs[e.org_id]}`.toLowerCase().includes(t));
    grid.replaceChildren(...(l.length ? l.map((e) => h("a", { class: "card", href: "#/rsvps/" + e.id }, h("span", { class: "kick", text: orgs[e.org_id] }), h("h3", { text: e.title }), h("span", { class: "note", text: guestWhen(e) + (e.archived_at ? " · archived" : "") }))) : [h("p", { class: "note", text: "No programs match." })])); };
  s.oninput = draw; draw();
  app.replaceChildren(h("div", { class: "head" }, h("h1", { text: "All RSVPs" }), h("p", { class: "note", text: "Open a program to correct its RSVPs, dates or RSVP page. Only the main admin accounts can see this page." })), h("div", { class: "stack" }, h("div", { style: "width:min(360px,100%)" }, s), grid));
}

// ---------- disclaimers and sign off ----------
// The organizer's chosen forms are kept in events.settings.waiver; signatures go to waiver_signatures and can't be changed.
const waiverOf = (ev) => { const w = ev?.settings?.waiver; return w?.on && Array.isArray(w.docs) && w.docs.length ? w : null; };
const signLink = (ev) => guestLink(ev) + "?sign=1";
const stateFrom = (...places) => {
  for (const p of places) {
    const t = ` ${p || ""} `;
    const full = Object.entries(WV.STATES).filter(([, n]) => t.toLowerCase().includes(n.toLowerCase())).sort((a, b) => b[1].length - a[1].length)[0];
    const ab = t.match(/,\s*([A-Z]{2})\b/);
    if (ab && WV.STATES[ab[1]]) return ab[1];
    if (full) return full[0];
  }
  return "";
};
const docBox = (d) => h("div", { class: "waiver-text" + (d.statute ? " bold" : ""), tabindex: 0, role: "region", "aria-label": d.title, text: d.text });
const saveText = (name, text) => { const a = h("a", { href: URL.createObjectURL(new Blob([text], { type: "text/plain" })), download: name.replace(/[^\w\s-]+/g, "").trim().replace(/\s+/g, "-") + ".txt" }); document.body.append(a); a.click(); a.remove(); };
const signedText = (r) => [r.event_title, r.event_starts_at ? `Program date: ${fmtDate(r.event_starts_at)}` : null, `Signed by: ${r.signer_name}`, r.contact ? `Contact: ${r.contact}` : null, r.children ? `Signing as parent or guardian for: ${r.children}` : null, `Signed on: ${new Date(r.signed_at).toLocaleString()}`,
  ...r.docs.map((d) => `\n========================================\n${d.title}\n\n${d.text}\n\n${d.agreed ? `Read and agreed. Signed electronically by typed name: ${d.signature}` : "Not agreed (optional form)"}`)].filter(Boolean).join("\n");

// Guest side: the forms with their signature boxes. Returns the element and a reader that checks everything is signed.
function signForms(w, kidsCount) {
  // The usual standard for online forms: all the wording together, one "I have read and agree" box, a typed full name, and the date.
  // Texas and Pennsylvania ask for their farm agreement to be apart from other agreements, so there it is signed on its own.
  const alone = (d) => d.separate && ["TX", "PA"].includes(w.state) && w.docs.some((x) => x !== d && !x.optional);
  const main = w.docs.filter((d) => !d.optional && !alone(d)), groups = [main, ...w.docs.filter(alone).map((d) => [d])].filter((l) => l.length);
  const children = inp({ placeholder: "First and last names" }), kidsBox = h("div", {}, field("Children you are signing for, as their parent or legal guardian", children));
  const mk = (docs) => {
    const box = h("input", { type: "checkbox" }), sig = inp({ autocomplete: "name", maxlength: 200, placeholder: "Your full name" });
    return { docs, box, sig, el: h("section", { class: "waiver" }, docs.flatMap((d) => [h("h3", { text: d.title }), docBox(d)]), h("label", { class: "check" }, box, docs.length > 1 ? "I have read and agree to all of the above" : "I have read and agree to the above"),
      h("div", { class: "two" }, field("Signature: type your full name", sig), h("p", { class: "note", style: "align-self:end;padding-bottom:12px", text: "Date: " + fmtDate(new Date().toISOString(), { month: "long", day: "numeric", year: "numeric" }) }))) };
  };
  const parts = groups.map(mk), extra = w.docs.filter((d) => d.optional).map((d) => ({ d, box: h("input", { type: "checkbox" }) }));
  const drawKids = () => { kidsBox.hidden = kidsCount != null && !kidsCount(); };
  drawKids();
  const only = parts.length ? null : inp({ autocomplete: "name", maxlength: 200, placeholder: "Your full name" });
  const el = h("div", { class: "stack" }, h("h2", { text: "Disclaimer and signature" }), h("p", { class: "note", text: "Your typed name is your electronic signature. Each adult signs for themselves. A parent or legal guardian signs for children under 18." }), kidsBox, parts.map((p) => p.el),
    extra.map((x) => h("section", { class: "waiver" }, h("h3", { text: x.d.title }), docBox(x.d), h("label", { class: "check" }, x.box, "I agree (optional, you can attend without this)"))), only ? field("Signature: type your full name if you agree", only) : null);
  const stop = (m, f) => { toast(m); f.focus(); f.scrollIntoView({ block: "center", behavior: "smooth" }); return null; };
  const read = () => {
    const out = {};
    if (!kidsBox.hidden && kidsCount && children.value.trim().length < 2) return stop("Please name the children you are signing for", children);
    for (const p of parts) {
      if (!p.box.checked) return stop("Please read the disclaimer and tick \"I have read and agree\"", p.box);
      if (p.sig.value.trim().length < 2) return stop("Please type your full name to sign", p.sig);
      for (const d of p.docs) out[d.id] = p.sig.value.trim();
    }
    const name = Object.values(out)[0] || only?.value.trim() || "";
    for (const x of extra) if (x.box.checked) { if (name.length < 2) return stop("Please type your full name to sign", only); out[x.d.id] = name; }
    return { signatures: out, children: kidsBox.hidden ? null : children.value.trim() || null, signer: name };
  };
  return { el, read, drawKids };
}
const signedCopy = (ev, w, got, at, contact) => ({ event_title: ev.title, event_starts_at: ev.starts_at, signer_name: got.signer, contact, children: got.children, signed_at: at || new Date().toISOString(), docs: w.docs.map((d) => ({ ...d, signature: got.signatures[d.id], agreed: !!got.signatures[d.id] })) });

// Sign only: for the other adults in a party, or for signing at the door.
function renderSignOnly(ev, w, orgName, rid) {
  const name = inp({ required: true, autocomplete: "name" }), contact = inp({ placeholder: "Email or phone (optional)" });
  const f = signForms(w, null);
  app.replaceChildren(h("section", { class: "guest-hero" }, h("span", { class: "kick", style: "color:#e0b13a", text: orgName || "" }), h("h1", { text: ev.title }), h("p", { text: guestWhen(ev) })),
    h("form", { class: "panel f", style: "margin-top:20px;max-width:760px", onsubmit: async (e) => {
      e.preventDefault(); const got = f.read(); if (!got) return;
      const btn = e.submitter; if (btn) btn.disabled = true;
      try {
        const at = await run(sb.rpc("sign_forms", { p_event: ev.id, p_version: w.version, p_signer: name.value.trim(), p_contact: contact.value.trim() || null, p_children: got.children, p_signatures: got.signatures, p_rsvp: rid ? { id: rid } : null }));
        const copyOf = signedCopy(ev, w, { ...got, signer: name.value.trim() }, at, contact.value.trim());
        e.target.replaceChildren(h("h2", { text: "Signed. Thank you!" }), h("p", { text: "The organizers have your signed form." }), h("div", { class: "row" }, h("button", { type: "button", class: "btn ghost", onclick: () => saveText("Signed form " + ev.title, signedText(copyOf)) }, "Save my copy"), h("button", { type: "button", class: "btn primary", onclick: () => go(`#/e/${ev.slug}?sign=1`) }, "Next person")));
        window.scrollTo(0, 0);
      } catch (er) { oops(er); if (btn) btn.disabled = false; }
    } }, field("Your name", name), field("Contact", contact), f.el, h("button", { class: "btn primary", type: "submit" }, "Sign")));
}

// Reads the words out of a Word or text file, on the device. Nothing is uploaded.
async function fileWords(file) {
  if (file.size > 5e6) throw new Error("That file is too big. Please paste the wording instead.");
  if (/\.(txt|md)$/i.test(file.name) || file.type === "text/plain") return (await file.text()).trim();
  if (!/\.docx$/i.test(file.name)) throw new Error("Please choose a Word (.docx) or text file, or copy the wording and paste it in.");
  const bad = new Error("The wording could not be read from that file. Please paste it in instead."), b = await file.arrayBuffer(), v = new DataView(b);
  try {
    let e = b.byteLength - 22; while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
    for (let p = v.getUint32(e + 16, true), n = v.getUint16(e + 10, true); n--;) {
      const how = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true), nl = v.getUint16(p + 28, true), at = v.getUint32(p + 42, true);
      if (new TextDecoder().decode(new Uint8Array(b, p + 46, nl)) === "word/document.xml") {
        const data = new Uint8Array(b, at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true), size);
        const xml = how === 8 ? await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).text() : new TextDecoder().decode(data);
        const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main", doc = new DOMParser().parseFromString(xml, "application/xml");
        const t = [...doc.getElementsByTagNameNS(W, "p")].map((q) => [...q.getElementsByTagNameNS(W, "*")].map((x) => x.localName === "t" ? x.textContent : x.localName === "tab" && x.parentNode.localName === "r" ? " " : x.localName === "br" ? "\n" : "").join("")).join("\n").replace(/\n{3,}/g, "\n\n").trim();
        if (!t) throw bad; return t;
      }
      p += 46 + nl + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    }
  } catch { throw bad; }
  throw bad;
}
// Organizer side: choose the forms.
async function waiverPanel(ev, rsvps, lead) {
  if (!lead) return null;
  const org = S.orgs.find((o) => o.id === ev.org_id), cur = ev.settings?.waiver || null, live = waiverOf(ev);
  let signed = [], ready = true;
  try { signed = await run(sb.from("waiver_signatures").select("*").eq("event_id", ev.id).order("signed_at", { ascending: false })); } catch { ready = false; }
  const plain = (x) => String(x || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  for (const g of signed) { const r = rsvps.find((x) => x.id === g.rsvp_id) || (g.rsvp_id ? null : rsvps.find((x) => plain(x.name) === plain(g.signer_name))); if (r) r.signedForms = true; }
  if (parse().q.get("checkin") === "1") return null;
  const box = h("div", { class: "panel", id: "signoff" });
  const save = async (waiver, msg) => {
    const fresh = await run(sb.from("events").select("settings").eq("id", ev.id).single());
    await run(sb.from("events").update({ settings: { ...(fresh.settings || {}), waiver } }).eq("id", ev.id)); toast(msg); if (parse().q.get("disclaimer")) go(location.hash.split("?")[0]); else render();
  };
  const view = () => {
    const adults = rsvps.filter((r) => (r.status || "going") === "going").reduce((a, r) => a + num(r.adults), 0);
    box.replaceChildren(h("div", { class: "spread" }, h("h2", { text: "Disclaimer and sign off" }), h("span", { class: "badge " + (live ? "ok" : ""), text: live ? "On" : "Off" })),
      h("p", { class: "note", text: live ? "Guests who say they're coming read the disclaimer, tick \"I have read and agree\" and type their name to sign." : "Optional. Paste in your disclaimer, and guests tick \"I have read and agree\" and type their name to sign when they RSVP. Load your own, or choose from our state, event and farm templates." }),
      live ? h("ul", { class: "list" }, live.docs.map((d) => h("li", {}, h("div", { class: "grow" }, h("strong", { text: d.title }), h("span", { class: "note", style: "display:block", text: d.optional ? "Optional for guests" : "Must be signed" })), h("button", { type: "button", class: "btn ghost small", onclick: (e) => { const li = e.target.closest("li"), o = li.querySelector(".waiver-text"); if (o) o.remove(); else li.append(docBox(d)); } }, "Read")))) : null,
      h("div", { class: "row" }, h("button", { type: "button", class: "btn " + (live ? "ghost" : "primary"), onclick: edit }, live ? "Change forms" : cur?.docs?.length ? "Set up again" : "Add a disclaimer"),
        live ? h("button", { type: "button", class: "btn ghost", onclick: () => { if (confirm("Stop asking guests to sign? Forms already signed are kept.")) save({ ...cur, on: false }, "Sign off is off").catch(oops); } }, "Turn off") : null,
        live && ev.visibility !== "private" && ev.visibility !== "members" ? h("button", { type: "button", class: "btn ghost", onclick: () => copy(signLink(ev)) }, "Copy signing link") : null,
        live ? h("a", { class: "btn ghost", href: `#/e/${ev.slug}?sign=1` }, "Sign at the door") : null),
      live || signed.length ? h("div", { class: "stack" }, h("h3", { text: "Signed forms" }), h("p", { class: "note", text: `${signed.length} signed. ${adults} adult${adults === 1 ? "" : "s"} coming. Each adult needs their own signature, so send the signing link to others in the same party.` }), signed.length ? signedList(signed) : null) : null);
  };
  const edit = () => {
    const ctx = () => ({ state: st.value, stateName: WV.STATES[st.value] || "your state", group: org?.name || ev.org_name || "the organizers" });
    const chosen = new Map((cur?.docs || []).map((d) => [d.id, { ...d }]));
    const st = sel([["", "Choose the state"], ...Object.entries(WV.STATES)], cur?.state || stateFrom(ev.address, ev.city, org?.city));
    const lists = h("div", { class: "stack" }), rule = h("p", { class: "info" });
    const ok = h("input", { type: "checkbox" });
    const row = (item, c) => {
      const base = { id: item.id, title: item.title(c), text: item.text(c), statute: !!item.statute, separate: !!item.separate, optional: !!item.optional };
      const have = chosen.get(item.id); if (have && have.auto !== false) chosen.set(item.id, { ...base });
      const cb = h("input", { type: "checkbox", checked: have ? true : null }), body = h("div", { class: "stack" });
      const show = () => {
        const d = chosen.get(item.id);
        if (!d) { body.replaceChildren(h("details", {}, h("summary", { text: "Read it" }), docBox(base))); return; }
        if (item.statute) { body.replaceChildren(docBox(base), h("p", { class: "note", text: "This wording is set by law, so it can't be edited." })); return; }
        const ta = h("textarea", { rows: 9, "aria-label": "Wording of " + d.title, value: d.text }); ta.oninput = () => { d.text = ta.value; d.auto = false; };
        body.replaceChildren(ta, h("p", { class: "note", text: "You can change this wording." }));
      };
      cb.onchange = () => { if (cb.checked) chosen.set(item.id, { ...base }); else chosen.delete(item.id); show(); };
      show();
      return h("div", { class: "waiver" }, h("label", { class: "check" }, cb, h("span", {}, h("strong", { text: base.title }), h("span", { class: "note", style: "display:block", text: item.about }))), body);
    };
    const own = chosen.get("own") || { id: "own", title: "", text: "" };
    const ownT = inp({ value: own.title, placeholder: "For example: Lake and boating rules" }), ownX = h("textarea", { rows: 6, value: own.text, placeholder: "Paste wording from your lawyer, insurer, temple or venue" });
    const ownFile = h("input", { type: "file", accept: ".docx,.txt,.md,text/plain", hidden: true, "aria-label": "Choose your disclaimer file", onchange: async () => { const f = ownFile.files[0]; if (!f) return; try { ownX.value = await fileWords(f); if (!ownT.value.trim()) ownT.value = f.name.replace(/\.[^.]*$/, "").replace(/[_-]+/g, " ").trim().slice(0, 80); toast("Loaded. Please read it through and check nothing is missing"); } catch (er) { oops(er); } ownFile.value = ""; } });
    // The group's own wording from an earlier program, so it only has to be loaded once.
    const again = h("div");
    run(sb.from("events").select("id,title,settings").eq("org_id", ev.org_id).neq("id", ev.id).order("created_at", { ascending: false }).limit(200)).then((l) => {
      const seen = new Set(), had = l.map((e) => [e.title, e.settings?.waiver?.docs?.find((d) => d.id === "own")]).filter(([, d]) => d?.text && !seen.has(d.text) && seen.add(d.text)).slice(0, 3);
      if (had.length) again.append(h("div", { class: "row" }, had.map(([t, d]) => h("button", { type: "button", class: "btn ghost small", onclick: () => { ownT.value = d.title; ownX.value = d.text; toast("Loaded your group's wording"); } }, `Use "${d.title}" from ${t}`))));
    }).catch(() => {});
    const drawLists = () => {
      const c = ctx();
      if (!c.state) { rule.textContent = "Choose the state where the program takes place to see its forms."; lists.replaceChildren(); return; }
      rule.textContent = `${c.stateName}: ${WV.stateRule(c.state)}`;
      if (!WV.FARM[c.state]) chosen.delete("farmlaw");
      const grp = (g) => WV.LIBRARY.filter((i) => i.group === g && (!i.only || i.only(c.state))).map((i) => row(i, c));
      lists.replaceChildren(h("h3", { text: `State form: ${c.stateName}` }), ...grp("state"), h("h3", { text: "Standard event forms" }), ...grp("event"), h("h3", { text: "Agriculture and farm forms" }), h("p", { class: "caution", text: WV.farmNote(c.state) }), ...grp("farm"),
        null);
    };
    st.onchange = () => {
      if (chosen.get("state")?.auto === false) { delete chosen.get("state").auto; toast("The state form now uses the wording for the new state"); }
      drawLists();
    };
    box.replaceChildren(h("h2", { text: "Disclaimer and sign off" }), h("h3", { text: "1. Your own disclaimer (best choice)" }), h("p", { class: "note", text: "If your temple, group, lawyer or insurer already has a standard disclaimer, load it here. You can use it by itself or together with the templates below." }),
      h("div", { class: "row" }, h("button", { type: "button", class: "btn ghost", onclick: () => ownFile.click() }, "Load from a Word or text file"), ownFile), again, field("Title", ownT), field("Wording", ownX),
      h("h3", { text: "2. Or use our standard templates" }),
      h("p", { class: "warn" }, "Before using a template, check your local laws, or load your own standard disclaimer above. The templates are starting points, not legal advice. City, county and state rules differ and change, and no form removes all liability. Ask a local lawyer and your insurer to review the wording first."),
      field("State where the program takes place", st), rule, lists,
      h("label", { class: "check" }, ok, "We have checked our local laws, or are using our own approved disclaimer, and our group is responsible for the wording we use"),
      h("div", { class: "row" }, h("button", { type: "button", class: "btn primary", onclick: async (e) => {
        const b = e.target;
        if (!st.value && !ownX.value.trim()) { toast("Choose the state first, or add your own disclaimer"); st.focus(); return; }
        chosen.delete("own"); if (ownX.value.trim()) chosen.set("own", { id: "own", title: ownT.value.trim() || "Program form", text: ownX.value.trim(), auto: false });
        const order = ["own", ...WV.LIBRARY.map((i) => i.id)];
        const docs = order.filter((k) => chosen.has(k)).map((k) => chosen.get(k));
        if (!docs.length) { toast("Add your own disclaimer or tick a template"); return; }
        const blank = docs.find((d) => !d.text.trim()); if (blank) { toast(`"${blank.title}" has no wording`); return; }
        if (!ok.checked) { toast("Please tick the box above the Save button"); ok.focus(); return; }
        b.disabled = true;
        try { await save({ on: true, state: st.value, docs, version: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), at: new Date().toISOString() }, "Guests will now sign with their RSVP"); } catch (er) { oops(er); b.disabled = false; }
      } }, "Save and turn on"), h("button", { type: "button", class: "btn ghost", onclick: () => { S.typing = false; view(); } }, "Cancel")));
    drawLists();
    box.scrollIntoView({ block: "start" });
  };
  if (!ready) { box.replaceChildren(h("h2", { text: "Disclaimer and sign off" }), h("p", { class: "note", text: "This section is being set up. Please check back soon." })); return box; }
  if (parse().q.get("disclaimer") === "1") edit(); else view();
  return box;
}
function signedList(signed) {
  const q = inp({ type: "search", placeholder: "Find a signature", "aria-label": "Find a signature" }), ul = h("ul", { class: "list" });
  const draw = () => {
    const t = q.value.toLowerCase(), l = signed.filter((r) => !t || `${r.signer_name} ${r.children || ""} ${r.contact || ""}`.toLowerCase().includes(t));
    ul.replaceChildren(...(l.length ? l.map((r) => h("li", {}, h("div", { class: "grow" }, h("strong", { text: r.signer_name }), h("span", { class: "note", style: "display:block", text: [new Date(r.signed_at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }), r.children ? "for " + r.children : null, r.docs.filter((d) => !d.agreed).map((d) => "No: " + d.title).join(", ")].filter(Boolean).join(" · ") })), h("button", { type: "button", class: "btn ghost small", onclick: () => saveText(`Signed form ${r.signer_name}`, signedText(r)) }, "Download"))) : [h("li", { class: "note", text: "No signatures match." })]));
  };
  q.oninput = draw; draw();
  return h("div", { class: "stack" }, h("div", { class: "row" }, h("div", { style: "flex:1 1 200px" }, q), h("button", { type: "button", class: "btn ghost small", onclick: () => saveText("Signed forms", signed.map(signedText).join("\n\n\n########################################\n\n")) }, "Download all")), ul);
}

async function renderGuest(slug, q) {
  const ev = await run(sb.from("events").select("*").eq("slug", slug).maybeSingle());
  if (!ev) { app.replaceChildren(h("div", { class: "pad" }, empty("Program not found", "The link may be old or the program may be private."))); return; }
  const [orgRow] = await run(sb.rpc("org_public", { o: ev.org_id }));
  const w = waiverOf(ev);
  if (w && q?.get("sign") === "1") return renderSignOnly(ev, w, orgRow?.name, /^[0-9a-f-]{36}$/i.test(q.get("r") || "") ? q.get("r") : null);
  const give = await run(sb.from("donation_methods").select("*").eq("org_id", ev.org_id).eq("members_only", false));
  const where = [ev.venue, ev.address, ev.city].filter(Boolean).join(", ");
  const cfg = rsvpCfg(ev), closed = rsvpClosed(ev);
  let rstatus = "going";
  const formsBox = h("div"); let forms = null;
  const arr = cfg.arrival === "off" ? null : arrivalInput(ev, null, cfg.arrival === "required");
  const arrBox = arr ? field("About what time will you arrive?", arr.el) : h("div");
  const stBox = h("div", { class: "chips", role: "radiogroup", "aria-label": "Will you come?" });
  const drawSt = () => stBox.replaceChildren(...[["going", "Yes, I'll come"], ["maybe", "Maybe"], ["no", "Can't come"]].filter(([k]) => k !== "maybe" || cfg.maybe).map(([k, l]) => h("button", { type: "button", class: "chip", role: "radio", "aria-checked": String(rstatus === k), "aria-pressed": String(rstatus === k), onclick: () => { rstatus = k; drawSt(); } }, l))) || (arrBox.hidden = !arr || rstatus === "no", arr && (arr.el.required = cfg.arrival === "required" && rstatus === "going"), formsBox.hidden = !forms || rstatus !== "going");
  const name = inp({ required: true, autocomplete: "name" }), det = detailInputs({}, cfg), adults = inp({ type: "number", min: 0, value: 1 }), kids = inp({ type: "number", min: 0, value: 0 }), note = inp({ placeholder: "Anything we should know?" });
  forms = w ? signForms(w, cfg.kids ? () => num(kids.value) > 0 : null) : null;
  if (forms) { formsBox.append(forms.el); kids.addEventListener("input", forms.drawKids); }
  drawSt();
  const rsvpOut = h("div");
  const chat = h("div", { class: "msgs", style: "max-height:320px;padding:0" }, h("div", { class: "m", text: "Hare Krishna! Ask me anything about this program: time, place, parking, prasadam, fasting." }));
  const ask = h("textarea", { placeholder: "Type your question", "aria-label": "Your question", rows: 1 });
  const askC = inp({ placeholder: "Your email or phone, so organizers can reply (optional)" });
  app.replaceChildren(
    h("section", { class: "guest-hero" }, h("span", { class: "kick", style: "color:#e0b13a", text: `${orgRow?.name || ""} · ${ev.kind}` }), h("h1", { text: ev.title }),
      h("p", { style: "font-size:19px", text: guestWhen(ev) }), where ? h("p", { text: where }) : null, cfg.mainNote ? h("p", { class: "main-note", text: cfg.mainNote }) : null,
      h("div", { class: "row" }, h("a", { class: "btn primary", href: "#rsvp", onclick: (e) => { e.preventDefault(); document.getElementById("rsvp").scrollIntoView({ behavior: "smooth" }); } }, "RSVP"),
        where ? h("a", { class: "btn ghost on-blue", href: "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(where), target: "_blank", rel: "noopener" }, "Directions") : null,
        ev.starts_at ? h("a", { class: "btn ghost on-blue", href: icsFor(ev), download: "festival.ics" }, "Add to calendar") : null,
        S.user && canRun(ev) ? h("a", { class: "btn ghost on-blue", href: `#/event/${ev.id}/guests?edit=1` }, "Edit RSVP page") : null, S.user && canRun(ev) ? h("a", { class: "btn ghost on-blue", href: `#/event/${ev.id}/guests?pics=1` }, picsOf(ev).length ? "Change pictures" : "Add flyer or pictures") : null)),
    guestPics(ev),
    h("div", { class: "cols", style: "margin-top:20px" },
      h("div", { class: "stack" },
        ev.description ? h("div", { class: "panel" }, h("h2", { text: "About" }), h("p", { style: "white-space:pre-line", text: ev.description })) : null,
        ev.fasting ? h("div", { class: "caution" }, h("strong", { text: "Fasting: " }), ev.fasting) : null,
        h("form", { id: "rsvp", class: "panel f", onsubmit: async (e) => {
          e.preventDefault();
          const got = forms && rstatus === "going" ? forms.read() : null;
          if (forms && rstatus === "going" && !got) return;
          const btn = e.submitter; if (btn) btn.disabled = true;
          const arrives = arr && rstatus !== "no" ? arr.get() : null;
          const party = Math.round(num(adults.value)), info = det.get(), mail = joinContact(info.phone, info.email);
          try {
            let mine = null;
            if (got) { const at = await run(sb.rpc("sign_forms", { p_event: ev.id, p_version: w.version, p_signer: got.signer || name.value.trim(), p_contact: mail, p_children: got.children, p_signatures: got.signatures, p_rsvp: { name: name.value.trim(), adults: party, kids: Math.round(num(kids.value)), note: note.value.trim() || null, arrives_at: arrives, ...info } })); mine = signedCopy(ev, w, { ...got, signer: got.signer || name.value.trim() }, at, mail); }
            else await run(sb.from("rsvps").insert({ event_id: ev.id, name: name.value.trim(), contact: mail, adults: party, kids: Math.round(num(kids.value)), note: note.value.trim() || null, arrives_at: arrives, ...info, status: rstatus }));
            e.target.replaceChildren(h("h2", { text: "Thank you!" }), h("p", { text: rstatus === "no" ? "Thank you for letting us know. We hope to see you next time." : "Your RSVP is in. We look forward to seeing you." }), ev.starts_at && rstatus !== "no" ? h("a", { class: "btn ghost", href: icsFor(ev), download: "festival.ics" }, "Add to my calendar") : null,
              mine ? h("button", { type: "button", class: "btn ghost", onclick: () => saveText("Signed form " + ev.title, signedText(mine)) }, "Save my signed copy") : null,
              mine && party > 1 ? h("div", { class: "caution" }, h("p", { text: `${party - 1} other adult${party > 2 ? "s" : ""} in your party still need${party > 2 ? "" : "s"} to sign. Please send them this link.` }), h("div", { class: "row", style: "margin-top:8px" }, h("button", { type: "button", class: "btn ghost small", onclick: () => copy(signLink(ev)) }, "Copy signing link"), h("a", { class: "btn ghost small", href: wa(`Please read and sign the form for ${ev.title}: ${signLink(ev)}`), target: "_blank", rel: "noopener" }, "Send on WhatsApp"))) : null);
          } catch (er) { oops(er); if (btn) btn.disabled = false; }
        } }, ...(closed ? [h("h2", { text: cfg.heading || "RSVP" }), h("p", { text: "RSVPs are closed for this program. Please contact the organizers if you still want to come." })] : [
          h("h2", { text: cfg.heading || "RSVP" }), cfg.intro ? h("p", { style: "white-space:pre-line", text: cfg.intro }) : null, cfg.closes ? h("p", { class: "note", text: `Please reply by ${lookDate(new Date(cfg.closes), cfg.look)}, ${lookTime(new Date(cfg.closes), cfg.clock)}` }) : null,
          stBox, field("Your name", name), ...det.el, cfg.adults || cfg.kids ? h("div", { class: "two" }, cfg.adults ? field("Adults", adults) : null, cfg.kids ? field("Children", kids) : null) : null, arrBox, cfg.note ? field("Note", note) : null, formsBox, h("button", { class: "btn primary", type: "submit" }, cfg.button || (forms ? "Sign and send RSVP" : "Send RSVP")), rsvpOut]))),
      h("div", { class: "stack" },
        h("div", { class: "panel" }, h("h2", { text: "Questions?" }), chat,
          h("form", { class: "f", onsubmit: async (e) => {
            e.preventDefault(); const q = ask.value.trim(); if (!q) return; ask.value = "";
            chat.append(h("div", { class: "m me", text: q }));
            const a = answerFrom(ev, q);
            if (a) chat.append(h("div", { class: "m", text: a }));
            else {
              try { await run(sb.from("guest_questions").insert({ event_id: ev.id, question: q, contact: askC.value.trim() || null })); chat.append(h("div", { class: "m", text: "I'm not sure, so I've passed your question to the organizers." + (askC.value.trim() ? " They'll reply to you." : " Add your email or phone below if you'd like a reply.") })); }
              catch { chat.append(h("div", { class: "m", text: "I'm not sure. Please ask the organizers directly." })); }
            }
            chat.scrollTop = chat.scrollHeight;
          } }, h("div", { class: "row" }, h("div", { style: "flex:1" }, ask), h("button", { class: "btn blue", type: "submit" }, "Ask")), askC)),
        give.length ? h("div", { class: "panel" }, h("h2", { text: "Support this program" }), h("p", { class: "note", text: "Your gift helps with prasadam, flowers and the hall. Thank you." }), h("div", { class: "stack" }, give.map(giveCard))) : null)));
}

// ---------- chat ----------
async function chatView({ orgId, eventId, title, ev }) {
  const wrap = h("div", { class: "stack" });
  let msgs = await run((eventId ? sb.from("messages").select("*").eq("event_id", eventId) : sb.from("messages").select("*").eq("org_id", orgId).is("event_id", null)).order("created_at", { ascending: true }).limit(300));
  const box = h("div", { class: "msgs", role: "log", "aria-label": title });
  const draw = () => {
    box.replaceChildren(...(msgs.length ? msgs.map((m) => h("div", { class: "m" + (m.user_id === S.user.id ? " me" : "") }, h("span", { class: "who", text: `${m.user_name || "Member"} · ${fmtTime(m.created_at)}` }), m.body)) : [h("div", { class: "m sys", text: "No messages yet. Say Hare Krishna!" })]));
    box.scrollTop = box.scrollHeight;
  };
  draw();
  const ta = h("textarea", { placeholder: "Message", "aria-label": "Message", rows: 1 });
  const send = async () => {
    const body = ta.value.trim(); if (!body) return; ta.value = "";
    try { await run(sb.from("messages").insert({ org_id: orgId, event_id: eventId, user_id: S.user.id, user_name: S.profile?.name || S.user.email, body })); } catch (e) { oops(e); ta.value = body; }
  };
  ta.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } });
  const ch = sb.channel("chat-" + (eventId || orgId)).on("postgres_changes", { event: "INSERT", schema: "public", table: "messages", filter: eventId ? `event_id=eq.${eventId}` : `org_id=eq.${orgId}` }, (p) => {
    const m = p.new; if (!eventId && m.event_id) return; if (msgs.some((x) => x.id === m.id)) return; msgs.push(m); draw();
  }).subscribe();
  S.live.push(ch);
  const sumOut = h("div", { class: "stack" });
  const summarize = () => {
    const since = Date.now() - 7 * 864e5;
    const recent = msgs.filter((m) => new Date(m.created_at).getTime() >= since);
    const people = [...new Set(recent.map((m) => m.user_name))];
    const questions = recent.filter((m) => m.body.includes("?")).slice(-6);
    const actions = recent.filter((m) => /\b(need|bring|buy|order|call|book|pick up|todo|to do|please|remember|don't forget)\b/i.test(m.body)).slice(-8);
    sumOut.replaceChildren(h("div", { class: "panel" }, h("h3", { text: "Last 7 days" }), h("p", { text: `${recent.length} messages from ${people.length} ${people.length === 1 ? "person" : "people"}${people.length ? ": " + people.join(", ") : ""}.` }),
      questions.length ? h("div", {}, h("strong", { text: "Questions asked" }), h("ul", {}, questions.map((m) => h("li", { text: `${m.user_name}: ${m.body}` })))) : null,
      actions.length ? h("div", {}, h("strong", { text: "Possible tasks" }), h("ul", { class: "list" }, actions.map((m) => h("li", {}, h("span", { class: "grow", text: m.body }), eventId ? h("button", { class: "btn ghost small", onclick: async (e) => { try { await run(sb.from("tasks").insert({ event_id: eventId, title: m.body.slice(0, 140), area: "From chat" })); e.target.replaceWith(h("span", { class: "badge ok", text: "Added" })); } catch (er) { oops(er); } } }, "Add as task") : null)))) : h("p", { class: "note", text: "No clear tasks spotted." }),
      h("a", { class: "btn ghost small", href: wa(`Summary for ${ev?.title || title}: ${recent.length} messages. ${actions.map((m) => "• " + m.body).join(" ")}`.slice(0, 1500)), target: "_blank", rel: "noopener" }, "Share summary on WhatsApp")));
  };
  wrap.append(h("div", { class: "spread" }, h("h2", { text: title }), h("div", { class: "row" }, h("button", { class: "btn ghost small", onclick: summarize }, "Summarize and suggest tasks"))), sumOut,
    h("div", { class: "chat" }, box, h("form", { class: "ask", onsubmit: (e) => { e.preventDefault(); send(); } }, ta, h("button", { class: "btn blue", type: "submit" }, "Send"))),
    h("p", { class: "note", text: "Messages are kept as a log for your team. Press Enter to send, Shift+Enter for a new line. A WhatsApp bridge is planned; for now use Share on WhatsApp." }));
  return wrap;
}

// ---------- smart save ----------
const SAVE_RULES = [
  ["Recipe", /recipe|halava|sabji|dal\b|kitchri|khichdi|puri|pakora|chutney|sweet|laddu|cook|prasadam|kurma/i, "Prasadam team"],
  ["Supplier", /supplier|wholesale|order|price|quote|rental|tent|catering|grocery|bulk/i, "Logistics team"],
  ["Garlands and flowers", /garland|flower|marigold|rose|tulasi|florist/i, "Deity team"],
  ["Venue and permits", /permit|venue|park|hall|insurance|city of|license|reservation/i, "Logistics team"],
  ["Design and flyers", /flyer|poster|canva|design|banner|adobe|figma|logo/i, "Outreach team"],
  ["Outreach and books", /book|distribution|instagram|facebook|youtube|social|marketing|press/i, "Outreach team"],
  ["Kirtan and program", /kirtan|bhajan|class|lecture|arati|drama|schedule|program/i, "Program team"],
  ["Donations", /donat|zelle|venmo|cash ?app|fundrais|sponsor|grant/i, "Admins"],
];
const classify = (text) => { for (const [cat, re, who] of SAVE_RULES) if (re.test(text)) return [cat, who]; return ["General", "Everyone in the group"]; };
async function renderSave(q) {
  const qs = new URLSearchParams(location.search);
  const url = inp({ type: "url", value: q.get("url") || qs.get("url") || "", placeholder: "https://" });
  const title = inp({ value: q.get("title") || qs.get("title") || "" });
  const note = h("textarea", { placeholder: "Paste an answer from ChatGPT, Claude, Gemini or any app, or write a note.", value: q.get("text") || qs.get("text") || "" });
  if (location.search) history.replaceState(null, "", location.pathname + location.hash);
  const orgSel = sel(S.orgs.map((o) => [o.id, o.name]), S.orgs[0]?.id);
  const evSel = h("select", { "aria-label": "Program" });
  const cat = sel(["General", ...SAVE_RULES.map((r) => r[0])], "General");
  const share = inp({});
  const hint = h("p", { class: "info" });
  const loadEvents = async () => {
    const evs = orgSel.value ? await run(sb.from("events").select("id,title,starts_at").eq("org_id", orgSel.value).order("starts_at", { ascending: false }).limit(30)) : [];
    evSel.replaceChildren(h("option", { value: "", text: "Not for a specific program" }), ...evs.map((e) => h("option", { value: e.id, text: `${e.title} (${fmtDate(e.starts_at, { month: "short", day: "numeric" })})` })));
  };
  const suggest = () => { const [c, who] = classify([url.value, title.value, note.value].join(" ")); cat.value = c; share.value = who; hint.textContent = `Suggested: file under "${c}" and share with ${who}. Change it if you like.`; };
  [url, title, note].forEach((el) => el.addEventListener("input", suggest));
  orgSel.onchange = loadEvents;
  if (!S.orgs.length) { app.replaceChildren(empty("Join a group first", "Saved items are filed in a group so the right people can find them.", h("a", { class: "btn primary", href: "#/" }, "Go home"))); return; }
  await loadEvents(); suggest();
  const bm = `javascript:(()=>{const s=String(getSelection()).slice(0,1500);open('${C.siteUrl || location.origin}/#/save?url='+encodeURIComponent(location.href)+'&title='+encodeURIComponent(document.title)+'&text='+encodeURIComponent(s))})()`;
  app.replaceChildren(h("div", { class: "head" }, h("h1", { text: "Smart save" }), h("p", { class: "sub", text: "Save links, pictures and AI answers to your group. We suggest where it belongs and who should see it." })),
    h("div", { class: "cols" },
      h("form", { class: "panel f", onsubmit: async (e) => {
        e.preventDefault();
        if (!url.value.trim() && !note.value.trim()) { toast("Add a link or a note"); return; }
        try { await run(sb.from("saves").insert({ org_id: orgSel.value, event_id: evSel.value || null, user_id: S.user.id, url: url.value.trim() || null, title: title.value.trim() || null, note: note.value.trim() || null, category: cat.value, share_with: share.value.trim() || null }));
          toast("Saved"); go(evSel.value ? `#/event/${evSel.value}/saved` : `#/org/${orgSel.value}/saved`); } catch (er) { oops(er); }
      } }, field("Link", url), field("Title", title), field("Note or pasted text", note), hint, h("div", { class: "two" }, field("Group", orgSel), field("Program", evSel), field("File under", cat), field("Share with", share)), h("button", { class: "btn primary", type: "submit" }, "Save")),
      h("div", { class: "stack" },
        h("div", { class: "panel" }, h("h3", { text: "Save from any web page or AI chat" }), h("p", { class: "note", text: "Drag this button to your bookmarks bar. On any page, select text (like an AI answer) and click it." }),
          h("a", { class: "btn blue", href: bm, onclick: (e) => { e.preventDefault(); toast("Drag it to your bookmarks bar"); } }, "Save to Festival Seva")),
        h("div", { class: "panel" }, h("h3", { text: "On your phone" }), h("p", { class: "note", text: "Add Festival Seva to your home screen (browser menu, then Add to Home Screen). On Android it then appears in the Share menu of other apps." })),
        h("p", { class: "note", text: "Personal and donor details are never sent to outside AI services." }))));
}
async function savedList(body, { org_id, event_id }) {
  let qy = sb.from("saves").select("*").eq("org_id", org_id).order("created_at", { ascending: false }).limit(200);
  if (event_id) qy = qy.eq("event_id", event_id);
  const list = await run(qy);
  const cats = ["All", ...new Set(list.map((s) => s.category))];
  let cur = "All";
  const grid = h("div", { class: "grid" });
  const chips = h("div", { class: "chips" });
  const draw = () => {
    chips.replaceChildren(...cats.map((c) => h("button", { class: "chip", "aria-pressed": c === cur ? "true" : "false", onclick: () => { cur = c; draw(); } }, c)));
    const l = list.filter((s) => cur === "All" || s.category === cur);
    grid.replaceChildren(...(l.length ? l.map((s) => h("div", { class: "card" }, h("span", { class: "kick", text: s.category }), h("h3", { text: s.title || s.url || "Note" }),
      s.note ? h("p", { style: "white-space:pre-line;max-height:9em;overflow:auto", text: s.note }) : null, s.share_with ? h("span", { class: "note", text: "For: " + s.share_with }) : null,
      h("div", { class: "row" }, s.url ? h("a", { class: "btn ghost small", href: s.url, target: "_blank", rel: "noopener" }, "Open link") : null,
        h("button", { class: "btn ghost small danger", onclick: async () => { try { await run(sb.from("saves").delete().eq("id", s.id)); render(); } catch (e) { oops(e); } } }, "Remove")))) : [h("p", { class: "note", text: "Nothing saved here yet." })]));
  };
  draw();
  body.append(h("div", { class: "spread" }, h("h2", { text: "Saved" }), S.orgs.some((o) => o.id === org_id) ? h("a", { class: "btn primary", href: "#/save" }, "+ Save something") : null), chips, grid);
}

// ---------- recipes ----------
const CATS = ["Rice", "Dal and soup", "Sabji", "Savories", "Breads", "Baking", "Sweets", "Drinks", "Chutneys and raita", "Salads"];
const CAT_NOTE = { "Dal and soup": "Lentils, beans and soups", Sabji: "Vegetable dishes", Savories: "Snacks and fried dishes", Breads: "Flatbreads from the griddle or the pan", Baking: "Loaves, cakes, cookies and bars from the oven, all without egg" };
// Ekadasi is not a tag here: it is worked out from the ingredients (recipe-rules.js).
const FESTS = ["Janmashtami", "Radhastami", "Gaura Purnima", "Govardhan Puja", "Ratha Yatra", "Nrsimha Caturdasi", "Diwali", "Sunday Feast"];
const LEVELS = { community: ["Community", ""], confirmed: ["Confirmed", "ok"], elder: ["Elder-tested", "ok"], festival: ["Festival-proven", "ok"], shelf: ["From the shelf", "ok"] };
const ART = (cat) => {
  const fill = { Rice: "#f6ecd0", "Dal and soup": "#e7a83c", Sabji: "#7aa24a", Sweets: "#e8b45a", Drinks: "#f3e08a", Savories: "#d9963a", Breads: "#e3b874", Baking: "#b9783f", "Chutneys and raita": "#c0392b", Salads: "#8fbf5a" }[cat] || "#e8c27a";
  const back = `<rect width="400" height="300" fill="#fff4e5"/><g fill="none" stroke="#e0b13a" opacity=".6"><circle cx="200" cy="150" r="130"/></g>`;
  const svg = cat === "Drinks"
    ? back + `<path d="M150 70h100l-12 170h-76z" fill="${fill}" stroke="#8a5a14" stroke-width="3" opacity=".9"/><path d="M150 70h100" stroke="#8a5a14" stroke-width="3"/><circle cx="238" cy="72" r="16" fill="#f4d03f" stroke="#8a5a14" stroke-width="2"/><path d="M190 60l10-30" stroke="#3f6a3a" stroke-width="5" stroke-linecap="round"/>`
    : cat === "Baking"
    ? back + `<path d="M105 215v-62c-18-34 14-62 50-58 20-16 70-16 90 0 36-4 68 24 50 58v62z" fill="${fill}" stroke="#8a5a14" stroke-width="3" stroke-linejoin="round"/><g stroke="#8a5a14" stroke-width="3" stroke-linecap="round" fill="none"><path d="M160 112c-8 10-10 20-8 30"/><path d="M200 106c-6 10-8 22-6 34"/><path d="M240 112c-4 10-6 20-4 30"/></g><path d="M84 222h232" stroke="#8a5a14" stroke-width="5" stroke-linecap="round"/>`
    : back + `<g stroke="#b35400" stroke-width="2.2" fill="none" stroke-linecap="round" opacity=".7"><path d="M170 82c0-12 10-12 10-24s-8-14-8-22"/><path d="M202 76c0-12 10-12 10-24s-8-14-8-22"/><path d="M234 82c0-12 10-12 10-24s-8-14-8-22"/></g><path d="M96 150h208c-4 54-46 92-104 92S100 204 96 150z" fill="#d9a441" stroke="#8a5a14" stroke-width="2.5"/><ellipse cx="200" cy="150" rx="104" ry="20" fill="${fill}" stroke="#8a5a14" stroke-width="2.5"/>`;
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"); s.setAttribute("viewBox", "0 0 400 300"); s.setAttribute("role", "img"); s.setAttribute("aria-label", cat + " illustration"); s.innerHTML = svg; return s;
};
// Starter recipe pictures ship with the app ("/recipes/..."); everyone else's are uploads.
const picUrl = (p) => p.startsWith("/recipes/") ? p : publicUrl(p);
const pic = (r) => r.photos?.length ? h("img", { src: picUrl(r.photos[0]), alt: r.title, loading: "lazy" }) : ART(r.category);
const starsTxt = (v) => v ? "★★★★★".slice(0, Math.round(v)) + "☆☆☆☆☆".slice(0, 5 - Math.round(v)) : "";
const mins = (m) => m >= 90 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}` : `${m} min`;
const fests = (r) => (r.festivals || []).filter((f) => f !== "Ekadasi");

// Versions saved without an account stay on this device.
const myRecipes = () => { try { return JSON.parse(localStorage.getItem("fs_my_recipes") || "[]"); } catch { return []; } };
const setMyRecipes = (l) => localStorage.setItem("fs_my_recipes", JSON.stringify(l));
const isLocal = (id) => String(id || "").startsWith("local-");
const loadRecipe = async (id) => isLocal(id) ? myRecipes().find((r) => r.id === id) || null : await run(sb.from("recipes").select("*").eq("id", id).maybeSingle());

// What a recipe is as written, and what it can be with one of its listed choices.
function labels(r) {
  const d = RR.diet(r), can = (want) => RR.suits(RR.diet(RR.choose(r, RR.bestPicks(r, want))), want);
  return { d, vegan: can({ vegan: true }), ekadasi: can({ ekadasi: true }) };
}
const dietBadges = (r) => { const l = labels(r); return [l.vegan ? h("span", { class: "badge ok", text: l.d.vegan === "yes" ? "Vegan" : "Vegan option" }) : null, l.ekadasi ? h("span", { class: "badge sky", text: l.d.ekadasi === "yes" ? (l.d.strict ? "Strict Ekadasi" : "Ekadasi") : "Ekadasi option" }) : null]; };
const ASK = "Not sure? Please ask your temple, guru or local authority.";
const ekadasiWhy = (d) => d.ekadasi === "yes" ? h("div", { class: "info" }, h("strong", { text: "Why this suits Ekadasi" }), h("p", { text: d.because.join(" ") }),
  d.cautions.length ? [h("strong", { style: "display:block;margin-top:8px", text: "Check first" }), h("ul", { class: "tight" }, d.cautions.map((c) => h("li", { text: c })))] : null,
  h("p", { class: "note", style: "margin-top:8px" }, ASK + " ", h("a", { href: "#/recipes?ekadasi=1&why=1", text: "How we decide" }))) : null;
const src = (url, text) => h("a", { href: url, target: "_blank", rel: "noopener", text });
const LISTS = { idt: ["https://iskcondesiretree.com/page/ekadasi-observance", "ISKCON Desire Tree"], pb: ["https://www.purebhakti.com/resources/vaisnava-calendar", "Pure Bhakti"], dip: ["https://dipika.org.za/wp-content/uploads/2015/04/3.What-to-eat-or-not-to-eat-on-EKADASHI.pdf", "Dipika"] };
const ekadasiHelp = (open) => h("div", { class: "stack" }, h("p", {}, "No grains, beans, peas or lentils. ", h("strong", { text: ASK })),
  h("details", { class: "panel why", open: open || null }, h("summary", { text: "Why Ekadasi is kept, and how we decide" }),
    h("h3", { text: "Why it is kept" }),
    h("p", {}, "Ekadasi is the eleventh day of each half of the moon's cycle. Fasting lowers the demands of the body, so there is more time for chanting and service. The aim is to grow in faith and love for Krishna, not only to go without food (", src("https://vedabase.io/en/library/nod/7/", "Nectar of Devotion, chapter 7"), ")."),
    h("p", {}, "Lord Caitanya asked His mother not to eat grains on Ekadasi, and she kept the day from then on. Grains are avoided even when they have been offered (", src("https://vedabase.io/en/library/cc/adi/15/9/", "Caitanya-caritamrta, Adi 15.9"), " and ", src("https://vedabase.io/en/library/cc/adi/15/10/", "15.10"), ")."),
    h("h3", { text: "What we check" }),
    h("ul", { class: "tight" }, ["Every ingredient, and any food named in the method.", "Left out: grains, beans, peas, lentils, and flour, starch or oil made from them.", "Also left out: things often mixed with flour or starch, such as hing powder, most baking powder and ready-made masalas.", "If we don't recognise an ingredient, we show no Ekadasi label.", "“Strict Ekadasi” means none of the three lists below leaves out any ingredient."].map((t) => h("li", { text: t }))),
    h("h3", { text: "Where the lists differ" }),
    h("ul", { class: "tight" }, [["Mustard and sesame seeds", "Dipika accepts them. The other two leave them out, and so do we. Sesame is used on Sat-tila Ekadasi."], ["Hing (asafoetida)", "All three avoid the usual powder. Dipika accepts the pure resin."], ["Tomatoes, eggplant, cauliflower and leafy vegetables", "Pure Bhakti leaves them out. ISKCON Desire Tree says very strict observers do. We allow them, but not as strict."], ["Spices", "Dipika accepts most, if pure. Pure Bhakti accepts only a few, such as black pepper, ginger and turmeric. ISKCON Desire Tree says strict observers use only pepper, rock salt and cumin. We count fresh ginger as a vegetable, so it can be strict."], ["Baking soda", "Pure Bhakti and Dipika avoid it. We allow it with a note."], ["Carob", "None of the three mentions it. We allow it with a note."]].map(([k, t]) => h("li", {}, h("strong", { text: k + ": " }), t))),
    h("p", {}, "Lists compared: ", src(...LISTS.idt), " (it quotes the Pancaratra Pradipa), ", src(...LISTS.pb), " and ", src(...LISTS.dip), ". Caturmasya has extra rules that these labels don't cover."),
    h("p", {}, h("strong", { text: ASK }), " Their guidance comes before this app.")));
const recipeTabs = (on) => h("nav", { class: "tabs", "aria-label": "Recipe sections" }, [["all", "All recipes", "#/recipes"], ["ekadasi", "Ekadasi", "#/recipes?ekadasi=1"], ["eggs", "Egg alternatives", "#/eggs"]].map(([k, l, to]) => h("a", { href: to, "aria-current": k === on ? "page" : null, text: l })));

async function recipeStats() {
  const v = await run(sb.from("recipe_votes").select("recipe_id,stars,liked,cooked"));
  const m = {};
  for (const x of v) { const s = (m[x.recipe_id] ||= { n: 0, sum: 0, likes: 0, cooked: 0 }); if (x.stars) { s.n++; s.sum += x.stars; } if (x.liked) s.likes++; if (x.cooked) s.cooked++; }
  return m;
}
async function renderRecipes(q) {
  const [shared, st] = await Promise.all([run(sb.from("recipes").select("*").order("created_at", { ascending: false })), recipeStats()]);
  const list = [...myRecipes(), ...shared].map((r) => ({ r, l: labels(r), text: fold([r.title, r.category, CAT_NOTE[r.category], ...fests(r), r.story, ...(r.ingredients || []).flatMap((g) => [g.name, ...(g.alts || []).map((a) => a.name)])].join(" ")) }));
  let cat = CATS.includes(q.get("type")) ? q.get("type") : "All";
  const search = inp({ type: "search", value: q.get("q") || "", placeholder: "Name or ingredient: halava, potato, coconut…", "aria-label": "Search recipes" });
  const out = h("div", { class: "stack" }), chips = h("div", { class: "chips", role: "group", "aria-label": "Type of dish" }), count = h("p", { class: "note", role: "status" }), help = h("div"), tabs = h("div");
  const fs = sel([["", "Any festival"], ...FESTS], q.get("festival") || "", { "aria-label": "Festival", style: "width:auto" });
  const box = (k) => h("input", { type: "checkbox", checked: q.get(k) === "1" || null });
  const vg = box("vegan"), ek = box("ekadasi"), strict = box("strict"), strictLabel = h("label", { class: "check" }, strict, "Strict only");
  const score = (r) => { const s = st[r.id]; return (s?.sum || 0) / (s?.n || 1) + (s?.likes || 0) * .1 + (r.photos?.length ? .05 : 0); };
  const card = ({ r }, want) => { const s = st[r.id], to = Object.keys(want).filter((k) => want[k]).join(","); return h("a", { class: "rcard", href: "#/recipe/" + r.id + (to ? "?for=" + to : "") }, pic(r), h("div", { class: "b" }, h("span", { class: "kick", text: `${r.category} · serves ${r.serves}` }), h("h3", { text: r.title }),
    h("div", { class: "row" }, isLocal(r.id) ? h("span", { class: "badge", text: "On this device" }) : r.level !== "community" ? h("span", { class: "badge " + LEVELS[r.level][1], text: LEVELS[r.level][0] }) : null, dietBadges(r)),
    h("span", { class: "note" }, [r.prep_minutes || r.cook_minutes ? mins((r.prep_minutes || 0) + (r.cook_minutes || 0)) : null, s?.likes ? `${s.likes} ♥` : null].filter(Boolean).join(" · "), s?.n ? h("span", { class: "stars", text: " " + starsTxt(s.sum / s.n) }) : null))); };
  const draw = () => {
    if (!ek.checked) strict.checked = false;
    strictLabel.hidden = !ek.checked;
    const want = { vegan: vg.checked, ekadasi: ek.checked, strict: strict.checked }, any = vg.checked || ek.checked;
    // "ekadashi vegan kheer" in the search box works too: the diet words act as filters.
    const words = fold(search.value).split(/\s+/).filter(Boolean), diet = { ...want };
    const left = words.filter((w) => { if (w === "vegan") { diet.vegan = true; return false; } if (/^ek+ada(s|sh)i$/.test(w)) { diet.ekadasi = true; return false; } return true; });
    const hit = (r) => left.length && left.every((w) => fold(r.title + " " + r.category).includes(w)) ? 1 : 0; // name and type before other matches
    const fits = list.filter(({ r, text, l }) => (!fs.value || fests(r).includes(fs.value)) && left.every((w) => text.includes(w)) && (!diet.vegan || l.vegan) && (!(diet.ekadasi || diet.strict) || l.ekadasi) && (!(any || diet.vegan || diet.ekadasi) || RR.suits(RR.diet(RR.choose(r, RR.bestPicks(r, diet))), diet))).sort((a, b) => hit(b.r) - hit(a.r) || score(b.r) - score(a.r));
    const of = (c) => fits.filter((x) => x.r.category === c), cats = ek.checked ? ["Baking", ...CATS.filter((c) => c !== "Baking")] : CATS;
    chips.replaceChildren(...["All", ...CATS].map((c) => { const n = c === "All" ? fits.length : of(c).length; return h("button", { class: "chip", "aria-pressed": c === cat ? "true" : "false", disabled: (!n && c !== cat) || null, onclick: () => { cat = c; draw(); } }, `${c} (${n})`); }));
    const shown = cat === "All" ? fits : of(cat);
    count.textContent = shown.length === 1 ? "1 recipe" : `${shown.length} recipes`;
    const grid = (l) => h("div", { class: "rgrid" }, l.map((x) => card(x, diet)));
    const other = fits.filter((x) => !CATS.includes(x.r.category));
    out.replaceChildren(...(!shown.length ? [empty("No recipes match", "Try another word, type or filter.", h("button", { class: "btn ghost", onclick: () => { search.value = ""; cat = "All"; vg.checked = ek.checked = strict.checked = false; fs.value = ""; draw(); } }, "Clear search and filters"))]
      : left.length || cat !== "All" ? [cat !== "All" && CAT_NOTE[cat] ? h("p", { class: "note", text: CAT_NOTE[cat] }) : null, cat === "Baking" ? h("p", {}, h("a", { href: "#/eggs", text: "Baking a recipe that asks for egg? See the egg alternatives." })) : null, grid(shown)]
      : [...cats.map((c) => [c, of(c)]), ["More", other]].filter(([, l]) => l.length).map(([c, l]) => h("section", { class: "stack", "aria-label": c }, h("div", { class: "spread" }, h("div", {}, h("h2", { text: c }), CAT_NOTE[c] ? h("p", { class: "note", text: CAT_NOTE[c] }) : null), l.length > 4 && c !== "More" ? h("button", { class: "btn ghost small", onclick: () => { cat = c; draw(); chips.scrollIntoView({ block: "center" }); } }, `See all ${l.length}`) : null), grid(c === "More" ? l : l.slice(0, 4))))));
    if (!ek.checked) help.replaceChildren(); else if (!help.firstChild) help.replaceChildren(ekadasiHelp(q.get("why") === "1"));
    tabs.replaceChildren(recipeTabs(ek.checked ? "ekadasi" : "all"));
    // Keep the search in the address, so Back returns to the same list.
    const p = new URLSearchParams(Object.entries({ q: search.value.trim(), type: cat === "All" ? "" : cat, festival: fs.value, vegan: vg.checked ? "1" : "", ekadasi: ek.checked ? "1" : "", strict: strict.checked ? "1" : "" }).filter(([, v]) => v)).toString();
    history.replaceState(null, "", "#/recipes" + (p ? "?" + p : "")); drawnHash = location.hash;
  };
  search.oninput = vg.onchange = ek.onchange = strict.onchange = fs.onchange = draw;
  app.replaceChildren(h("div", { class: "head" }, h("h1", { text: "Prasadam recipes" }), h("p", { class: "sub", text: "Free for everyone to cook, share and change to suit your kitchen." }),
    h("div", { class: "row" }, h("div", { style: "flex:1 1 260px" }, search), S.user ? h("a", { class: "btn primary", href: "#/recipe-new" }, "+ Share a recipe") : h("a", { class: "btn ghost", href: "#/signin" }, "Sign in to share"))),
    tabs, h("div", { class: "stack", style: "margin-bottom:18px" }, chips, h("div", { class: "row filters" }, h("label", { class: "check" }, vg, "Vegan"), h("label", { class: "check" }, ek, "Ekadasi"), strictLabel, fs, count), help), out);
  draw();
}

// ---------- egg alternatives ----------
const eggBadges = (e) => [e.vegan === true ? h("span", { class: "badge ok", text: "Vegan" }) : e.vegan === false ? h("span", { class: "badge", text: "Not vegan" }) : null, e.ek === "no" ? h("span", { class: "badge red", text: "Not for Ekadasi" }) : h("span", { class: "badge sky", text: e.ek === "yes" ? "Ekadasi" : "Ekadasi: check first" })];
function renderEggs() {
  let pick = "All";
  const chips = h("div", { class: "chips", role: "group", "aria-label": "Show" }), out = h("div", { class: "stack" });
  const draw = () => {
    chips.replaceChildren(...["All", "Vegan", "Ekadasi", "Vegan and Ekadasi"].map((c) => h("button", { class: "chip", "aria-pressed": c === pick ? "true" : "false", onclick: () => { pick = c; draw(); } }, c)));
    const ok = (e) => pick === "All" || ((!pick.startsWith("Vegan") || e.vegan) && (!pick.endsWith("Ekadasi") || e.ek !== "no"));
    out.replaceChildren(...RR.EGGS.map(([t, note, l]) => [t, note, l.filter(ok)]).filter(([, , l]) => l.length).map(([t, note, l]) => h("section", { class: "stack", "aria-label": t }, h("div", {}, h("h2", { text: t }), h("p", { class: "note", text: note })),
      h("div", { class: "grid" }, l.map((e) => h("div", { class: "card" }, h("h3", { text: e.name }), h("p", {}, h("strong", { text: e.amount })), h("div", { class: "row" }, t === "Not offerable" ? h("span", { class: "badge red", text: "Contains onion" }) : eggBadges(e)), e.best ? h("p", { class: "note", text: "Good for: " + e.best }) : null, h("p", { class: "note", text: e.note })))))));
  };
  draw();
  app.replaceChildren(h("div", { class: "head" }, h("h1", { text: "Egg alternatives for baking" }), h("p", { class: "sub", text: "What to use when a family recipe asks for egg." })), recipeTabs("eggs"),
    h("div", { class: "stack" }, h("p", { text: "Each amount replaces one large egg. They work best in recipes with one or two eggs. For three or more, choose a recipe that was written without egg." }), chips, out,
      h("p", { class: "note" }, "Home amounts mostly follow ", src("https://www.kingarthurbaking.com/blog/2021/01/21/guide-for-substituting-eggs-best-egg-replacers", "King Arthur Baking"), " and ", src("https://dane.extension.wisc.edu/files/2025/03/Egg-Substitutes-for-Baking-Eggs.pdf", "UW-Madison Extension"), ". Store products were checked on January 1, 2027. “Check first” means the listed ingredients have no grain or beans, but starches and baking soda are left out by some traditions.")));
}
const eggPanel = () => h("details", { class: "panel", style: "margin-top:18px" }, h("summary", { text: "Egg alternatives for your other baking" }), h("p", { class: "note", text: "This recipe has no egg. If another recipe asks for one, use any of these in place of each large egg." }),
  h("ul", { class: "ing wide" }, RR.EGGS[0][2].slice(0, 6).map((e) => h("li", {}, h("span", {}, h("strong", { text: e.name }), ": " + e.amount), h("span", { class: "row" }, eggBadges(e))))), h("a", { class: "btn ghost small", href: "#/eggs" }, "See all, with store products"));

async function renderRecipe(id, q) {
  const r = await loadRecipe(id), local = isLocal(id);
  if (!r) { app.replaceChildren(h("div", { class: "pad" }, empty("Recipe not found", "It may have been removed.", h("a", { class: "btn primary", href: "#/recipes" }, "All recipes")))); return; }
  const [votes, base] = await Promise.all([local ? [] : run(sb.from("recipe_votes").select("*").eq("recipe_id", id)), r.based_on ? run(sb.from("recipes").select("id,title").eq("id", r.based_on).maybeSingle()).catch(() => null) : null]);
  const mine = S.user ? votes.find((v) => v.user_id === S.user.id) || {} : {};
  const rated = votes.filter((v) => v.stars);
  const avg = rated.length ? rated.reduce((a, v) => a + v.stars, 0) / rated.length : 0;
  // Came from a filtered list: start with the choices that match it.
  const want = Object.fromEntries((q.get("for") || "").split(",").filter(Boolean).map((k) => [k, true]));
  const picks = Object.keys(want).length ? RR.bestPicks(r, want) : {};
  const scaleIn = inp({ type: "number", min: 1, value: r.serves, style: "width:110px", "aria-label": "Servings" });
  const ingBox = h("div", { class: "stack" }), steps = h("ol", { class: "steps" }), diet = h("div", { class: "stack" }), tweak = h("a", { class: "btn primary" }, "Change ingredients");
  const menuNote = h("p", { class: "note", hidden: true, text: "A program menu uses the first choice on each line. To plan with yours, change the recipe and save your version." });
  const draw = () => {
    const now = RR.choose(r, picks), d = RR.diet(now), f = num(scaleIn.value) / Math.max(1, r.serves), groups = [];
    now.ingredients.forEach((g, i) => { const t = r.ingredients[i].group || ""; if (!groups.length || groups.at(-1)[0] !== t) groups.push([t, []]); groups.at(-1)[1].push([g, i]); });
    ingBox.replaceChildren(...groups.flatMap(([t, l]) => [t ? h("h3", { text: t }) : null, h("ul", { class: "ing" }, l.map(([g, i]) => {
      const o = r.ingredients[i], opts = [o, ...(o.alts || [])], note = opts[picks[i] || 0].note;
      const choice = opts.length > 1 ? sel(opts.map((a, n) => [n, a.name]), picks[i] || 0, { "aria-label": "Choose: " + opts.map((a) => a.name).join(" or ") }) : null;
      if (choice) choice.onchange = () => { picks[i] = +choice.value; draw(); ingBox.querySelectorAll("select")[[...Object.keys(r.ingredients)].filter((k) => r.ingredients[k].alts?.length).indexOf(String(i))]?.focus(); };
      return h("li", {}, h("span", { class: "q", text: showQty(num(g.q) * f, g.unit) }), h("span", {}, choice || g.name, note ? h("span", { class: "note", style: "display:block", text: note }) : null));
    }))]));
    steps.replaceChildren(...now.steps.map((s) => { const m = /^([^:.]{2,45}): (.+)$/s.exec(s); return h("li", {}, m ? [h("strong", { text: m[1] + ". " }), m[2]] : s); }));
    diet.replaceChildren(h("div", { class: "row", role: "status" }, d.vegan === "yes" ? h("span", { class: "badge ok", text: "Vegan" }) : h("span", { class: "badge", text: d.vegan === "no" ? "Not vegan" : "Vegan: not sure" }), d.ekadasi === "yes" ? h("span", { class: "badge sky", text: d.strict ? "Strict Ekadasi" : "Ekadasi" }) : h("span", { class: "badge", text: d.ekadasi === "no" ? "Not for Ekadasi" : "Ekadasi: not sure" })),
      d.vegan !== "yes" || d.ekadasi !== "yes" ? h("p", { class: "note", text: [d.vegan !== "yes" ? "Vegan: " + d.veganWhy[0].toLowerCase() + d.veganWhy.slice(1) + "." : null, d.ekadasi !== "yes" ? "Ekadasi: " + d.ekadasiWhy[0].toLowerCase() + d.ekadasiWhy.slice(1) + "." : null].filter(Boolean).join(" ") }) : null, ekadasiWhy(d));
    const p = Object.entries(picks).filter(([, n]) => n).map((x) => x.join(".")).join("-");
    menuNote.hidden = !p; tweak.href = "#/recipe-tweak/" + id + (p ? "?choices=" + p : "");
  };
  scaleIn.oninput = draw; draw();
  const vote = async (patch) => { if (!S.user) { toast("Sign in to rate"); return; } try { await run(sb.from("recipe_votes").upsert({ recipe_id: id, user_id: S.user.id, ...mine, ...patch })); render(); } catch (e) { oops(e); } };
  const rate = h("div", { class: "rate", role: "group", "aria-label": "Your rating" }, [1, 2, 3, 4, 5].map((n) => h("button", { class: (mine.stars || 0) >= n ? "f" : null, "aria-label": `${n} star${n > 1 ? "s" : ""}`, onclick: () => vote({ stars: n }) }, "★")));
  let addMenu = null;
  const leadOrgs = S.orgs.filter((o) => isLeader(o.id));
  if (leadOrgs.length && !local) {
    const evs = await run(sb.from("events").select("id,title,starts_at,expected,kind,kids_pct,hours,setting,settings").in("org_id", leadOrgs.map((o) => o.id)).order("starts_at", { ascending: false }).limit(30));
    if (evs.length) {
      const es = sel(evs.map((e) => [e.id, `${e.title} (${fmtDate(e.starts_at, { month: "short", day: "numeric" })})`]), evs[0].id, { "aria-label": "Program", style: "width:auto" });
      addMenu = h("div", {}, h("form", { class: "row", onsubmit: async (e) => { e.preventDefault(); const ev = evs.find((x) => x.id === es.value); try { await run(sb.from("menu_items").insert({ event_id: ev.id, recipe_id: id, plates: calc(ev).plates })); toast("Added to the menu"); } catch (er) { oops(er); } } }, es, h("button", { class: "btn ghost small", type: "submit" }, "Add to program menu")), menuNote);
    }
  }
  const canEdit = local || (S.user && (r.author === S.user.id || S.appAdmin));
  const facts = [r.prep_minutes ? `Prep ${mins(r.prep_minutes)}` : null, r.cook_minutes ? `${r.category === "Baking" ? "Bake" : "Cook"} ${mins(r.cook_minutes)}` : null, r.yield || `Serves ${r.serves}`].filter(Boolean);
  app.replaceChildren(h("a", { class: "note", href: "#/recipes", style: "display:inline-block;padding-top:16px", onclick: (e) => { if (S.fromList) { e.preventDefault(); history.back(); } } }, "← All recipes"),
    h("div", { class: "hero" }, h("div", {}, h("div", { class: "photo" }, pic(r)), r.photos?.length > 1 ? h("div", { class: "row", style: "margin-top:8px" }, r.photos.slice(1).map((p) => h("img", { src: picUrl(p), alt: "", style: "width:90px;height:68px;object-fit:cover;border-radius:10px" }))) : null),
      h("div", { class: "stack" }, h("span", { class: "kick", text: [r.category, ...fests(r)].join(" · ") }), h("h1", { text: r.title }), h("p", { class: "facts", text: facts.join(" · ") }), diet,
        r.story ? h("p", { class: "story", text: r.story }) : null,
        h("div", { class: "row" }, tweak, canEdit ? h("a", { class: "btn ghost", href: "#/recipe-edit/" + r.id }, "Edit") : null),
        local ? h("p", { class: "info", text: "Saved on this device only. Sign in and press Edit to put it in the shared library." }) : h("div", { class: "row" }, rate, avg ? h("span", { class: "stars", text: starsTxt(avg) + ` (${rated.length})` }) : null, h("button", { class: "pill", "aria-pressed": mine.liked ? "true" : "false", onclick: () => vote({ liked: !mine.liked }) }, `♥ ${votes.filter((v) => v.liked).length}`), h("button", { class: "pill", "aria-pressed": mine.cooked ? "true" : "false", onclick: () => vote({ cooked: !mine.cooked }) }, `I cooked this · ${votes.filter((v) => v.cooked).length}`)),
        addMenu, h("p", { class: "note" }, base ? ["Based on ", h("a", { href: "#/recipe/" + base.id, text: base.title }), r.author_name || r.source ? " · " : null] : null, [r.author_name ? "Shared by " + r.author_name : null, r.source ? "Source: " + r.source : null].filter(Boolean).join(" · ")),
        S.appAdmin && !local ? levelPicker(r) : null)),
    h("div", { class: "cols" }, h("div", { class: "panel" }, h("h2", { text: "Ingredients" }), h("label", { class: "row", style: "font-weight:600" }, "Servings", scaleIn), ingBox),
      h("div", { class: "panel" }, h("h2", { text: "Method" }), steps)),
    h("div", { class: "cols3", style: "margin-top:18px" }, r.tips ? h("div", { class: "panel" }, h("h3", { text: "Kitchen tips" }), h("p", { style: "white-space:pre-line", text: r.tips })) : null,
      r.vegan_note ? h("div", { class: "panel" }, h("h3", { text: "Vegan option" }), h("p", { style: "white-space:pre-line", text: r.vegan_note })) : null), r.category === "Baking" ? eggPanel() : null);
}
function levelPicker(r) {
  const s = sel(Object.entries(LEVELS).map(([k, v]) => [k, v[0]]), r.level, { "aria-label": "Trust level", style: "width:auto;min-height:38px" });
  s.onchange = async () => { try { await run(sb.from("recipes").update({ level: s.value, confirmed_by: S.user.id }).eq("id", r.id)); toast("Trust level updated"); } catch (e) { oops(e); } };
  return s;
}
// One form for three jobs: share a new recipe, edit your own, or change anyone's into your own version (tweak).
async function renderRecipeForm(id, tweak, q) {
  const local = isLocal(id);
  if (!S.user && !tweak && !local) return renderSignIn();
  let r = id ? await loadRecipe(id) : { category: "Sabji", serves: 10, ingredients: [{ q: "", unit: "", name: "" }], steps: [""], festivals: [], photos: [] };
  if (!r) { app.replaceChildren(h("div", { class: "pad" }, empty("Recipe not found", "It may have been removed.", h("a", { class: "btn primary", href: "#/recipes" }, "All recipes")))); return; }
  const orig = r;
  if (tweak) {
    const picks = Object.fromEntries((q?.get("choices") || "").split("-").filter(Boolean).map((x) => x.split(".")));
    r = { ...RR.choose(r, picks), photos: r.photos?.filter((p) => p.startsWith("/recipes/")) || [], title: r.title + " (my version)", source: null };
    r.ingredients = r.ingredients.map(({ alts, note, ...g }) => g);
  }
  const title = inp({ required: true, value: r.title || "" }), cat = sel(CATS.includes(r.category) ? CATS : [r.category, ...CATS], r.category), serves = inp({ type: "number", min: 1, value: r.serves });
  const prep = inp({ type: "number", min: 0, max: 10000, value: r.prep_minutes ?? "" }), cook = inp({ type: "number", min: 0, max: 10000, value: r.cook_minutes ?? "" }), makes = inp({ value: r.yield || "", maxlength: 200, placeholder: "1 loaf, 24 laddus" });
  const story = h("textarea", { placeholder: "Where this recipe comes from, who taught it, when it's served.", value: r.story || "" });
  const tips = h("textarea", { placeholder: "Large-batch tips, timing, pot sizes.", value: r.tips || "" });
  const source = inp({ value: r.source || "", placeholder: "Family recipe, temple kitchen, book title and page" });
  const chosen = new Set(fests(r)); const photos = [...(r.photos || [])];
  const ingBox = h("div", { class: "stack" }), stepBox = h("div", { class: "stack" }), photoBox = h("div", { class: "row" }), diet = h("div", { class: "stack", role: "status" });
  let ings = (r.ingredients?.length ? r.ingredients : [{ q: "", unit: "", name: "" }]).map((g) => ({ ...g })), steps = [...(r.steps?.length ? r.steps : [""])], named = !tweak;
  title.oninput = () => { named = true; };
  const warn = h("div"), said = h("div", { class: "stack" });
  const now = () => ({ ingredients: ings, steps });
  const check = () => { const bad = [...new Set(RR.blocked(ings.map((g) => g.name).join(" ") + " " + steps.join(" ")))]; warn.replaceChildren(...(bad.length ? [h("p", { class: "warn" }, `Not offerable to Krishna: ${bad.join(", ")}. Please remove or change these. `, bad.some((b) => /^egg/.test(b)) ? h("a", { href: "#/eggs", target: "_blank", text: "See egg alternatives" }) : null)] : [])); drawDiet(); return !bad.length; };
  const addTip = (t) => { if (t && !tips.value.includes(t)) tips.value = (tips.value.trim() + "\n" + t).trim(); };
  const load = (n) => { ings = n.ingredients; steps = n.steps; drawIng(); drawSteps(); check(); };
  const goal = (g) => {
    const c = RR.convert({ ingredients: ings.filter((x) => x.name.trim()), steps }, g), word = g === "vegan" ? "vegan" : "Ekadasi";
    if (c.stuck.length) { said.replaceChildren(h("p", { class: "caution" }, `${c.stuck.join(", ")} can't simply be swapped here: the dish would need a different method. `, g === "ekadasi" ? h("a", { href: "#/recipes?ekadasi=1", text: "See Ekadasi recipes" }) : "Change that line yourself below.")); return; }
    load(c.recipe); c.notes.forEach(addTip);
    const d = RR.diet(c.recipe);
    if (!named) title.value = `${orig.title} (${[d.vegan === "yes" ? "vegan" : null, d.ekadasi === "yes" ? "Ekadasi" : null].filter(Boolean).join(", ") || "my version"})`;
    said.replaceChildren(h("div", { class: "info" }, h("strong", { text: d[g] === "yes" ? `Now ${word}` : "Changed, but check the method" }), h("ul", { class: "tight" }, c.changed.map((t) => h("li", { text: t[0].toUpperCase() + t.slice(1) }))), h("p", { class: "note", text: "Try a small batch first. Cooking time and texture can change." })));
  };
  const drawDiet = () => {
    const d = RR.diet(now()), row = (k, yes, why) => h("div", { class: "spread" }, h("div", { style: "flex:1 1 200px" }, h("strong", { text: (k === "vegan" ? "Vegan: " : "Ekadasi: ") + ({ yes: yes, no: "no", unsure: "not sure" })[d[k]] }), why ? h("span", { class: "note", style: "display:block", text: why }) : null), d[k] === "no" ? h("button", { type: "button", class: "btn ghost small", onclick: () => goal(k) }, k === "vegan" ? "Make it vegan" : "Make it Ekadasi") : null);
    diet.replaceChildren(row("vegan", "yes", d.veganWhy), row("ekadasi", d.strict ? "yes, strict" : "yes", d.ekadasiWhy), ekadasiWhy(d));
  };
  const swapSel = (g, i) => {
    const l = RR.swapsFor(g.name); if (!l.length) return null;
    const tag = (s) => s.to ? [s.vegan ? "vegan" : null, s.ek ? "Ekadasi" : null].filter(Boolean).join(", ") : "";
    const s = sel([["", "Swap for…"], ...l.map((x, n) => [n, x.to ? x.to + (tag(x) ? ` (${tag(x)})` : "") : "leave it out"])], "", { "aria-label": `Swap ${g.name}`, class: "swap" });
    s.onchange = () => { const x = l[s.value]; if (!x) return; const key = g.name; let n = RR.swap(now(), i, x); if (!x.to) n.steps = n.steps.map((t) => RR.dropMention(t, RR.look(key).keys[0])); load(n); addTip(x.note && `${x.to[0].toUpperCase() + x.to.slice(1)}: ${x.note}`); toast(x.to ? `${key} changed to ${x.to}` : `${key} left out`); };
    return s;
  };
  const drawIng = () => ingBox.replaceChildren(...ings.flatMap((g, i) => [g.group && g.group !== ings[i - 1]?.group ? h("h3", { text: g.group }) : null, h("div", { class: "irow" },
    inp({ value: g.q, placeholder: "2", "aria-label": "Amount", oninput: (e) => { g.q = e.target.value; } }), inp({ value: g.unit, placeholder: "cups", list: "units", "aria-label": "Unit", oninput: (e) => { g.unit = e.target.value; } }),
    inp({ value: g.name, placeholder: "basmati rice", "aria-label": "Ingredient", oninput: (e) => { g.name = e.target.value; check(); },
      // Typing a different food also updates the method, as a swap does.
      onfocus: (e) => { e.target._was = g.name; }, onchange: (e) => { steps = RR.renameInSteps(steps, e.target._was || "", g.name.trim(), ings); drawIng(); drawSteps(); check(); } }), h("button", { type: "button", class: "btn ghost", "aria-label": "Remove " + (g.name || "ingredient"), onclick: () => { ings.splice(i, 1); drawIng(); check(); } }, "×"), swapSel(g, i),
    g.alts?.length ? h("p", { class: "note swap", text: "Other choices on this line: " + g.alts.map((a) => a.name).join(", ") }) : null)]), h("button", { type: "button", class: "btn ghost small", onclick: () => { ings.push({ q: "", unit: "", name: "", ...(ings.at(-1)?.group ? { group: ings.at(-1).group } : {}) }); drawIng(); } }, "+ Ingredient"));
  const drawSteps = () => stepBox.replaceChildren(...steps.map((s, i) => h("div", { class: "row", style: "align-items:start" }, h("textarea", { value: s, style: "flex:1;min-height:84px", "aria-label": `Step ${i + 1}`, oninput: (e) => { steps[i] = e.target.value; check(); } }), h("button", { type: "button", class: "btn ghost", "aria-label": `Remove step ${i + 1}`, onclick: () => { steps.splice(i, 1); drawSteps(); check(); } }, "×"))), h("button", { type: "button", class: "btn ghost small", onclick: () => { steps.push(""); drawSteps(); } }, "+ Step"));
  const drawPhotos = () => photoBox.replaceChildren(...photos.map((p, i) => h("div", { style: "position:relative" }, h("img", { src: picUrl(p), alt: "", style: "width:96px;height:72px;object-fit:cover;border-radius:10px" }), h("button", { type: "button", class: "btn ghost small", onclick: () => { photos.splice(i, 1); drawPhotos(); } }, "Remove"))),
    S.user ? h("label", { class: "btn ghost small" }, "+ Photo", h("input", { type: "file", accept: "image/*", style: "display:none", onchange: async (e) => { const f = e.target.files[0]; if (!f) return; try { photos.push(await upload(f)); drawPhotos(); } catch (er) { oops(er); } } })) : null);
  drawIng(); drawSteps(); drawPhotos(); check();
  const whole = (v) => v.value === "" ? null : Math.max(0, Math.round(num(v.value)));
  const save = async (e) => {
    e.preventDefault(); if (!check()) { toast("Please remove items that can't be offered"); return; }
    const row = { title: title.value.trim(), category: cat.value, serves: Math.max(1, Math.round(num(serves.value))), prep_minutes: whole(prep), cook_minutes: whole(cook), yield: makes.value.trim() || null, story: story.value.trim() || null, tips: tips.value.trim() || null, source: source.value.trim() || null, festivals: [...chosen], photos,
      ingredients: ings.filter((g) => g.name.trim()).map((g) => ({ ...g, q: num(g.q), unit: String(g.unit || "").trim(), name: g.name.trim() })), steps: steps.map((s) => s.trim()).filter(Boolean), updated_at: new Date().toISOString() };
    if (!row.ingredients.length) { toast("Add at least one ingredient"); return; }
    row.vegan = RR.diet(row).vegan === "yes"; // kept for backups; pages work the label out again
    try {
      if (id && !tweak && !local) await run(sb.from("recipes").update(row).eq("id", id));
      else {
        row.based_on = tweak && !local ? id : orig.based_on || null;
        const old = local && !tweak ? id : null;
        if (S.user) { const made = await run(sb.from("recipes").insert({ ...row, author: S.user.id, author_name: S.profile?.name || null }).select("id").single()); if (old) setMyRecipes(myRecipes().filter((x) => x.id !== old)); id = made.id; }
        else { const nid = old || "local-" + crypto.randomUUID(); try { setMyRecipes([{ ...row, id: nid, level: "community" }, ...myRecipes().filter((x) => x.id !== nid)]); } catch { toast("This browser doesn't allow saving here. Sign in to save."); return; } id = nid; }
      }
      toast(S.user ? "Recipe saved" : "Saved on this device"); S.fromList = false; go("#/recipe/" + id);
    } catch (er) { oops(er); }
  };
  const del = id && !tweak ? h("button", { type: "button", class: "btn ghost danger", onclick: async () => { if (!confirm("Delete this recipe?")) return; try { if (local) setMyRecipes(myRecipes().filter((x) => x.id !== id)); else await run(sb.from("recipes").delete().eq("id", id)); go("#/recipes"); } catch (er) { oops(er); } } }, "Delete") : null;
  const about = h("fieldset", { class: "panel" }, h("legend", { text: "About" }), field("Title", title), h("div", { class: "two" }, field("Type", cat), field("Serves", serves), field("Prep minutes", prep), field("Cooking minutes", cook)), field("Makes", makes), tweak ? null : field("Story", story),
        tweak ? null : h("div", { class: "chips", role: "group", "aria-label": "Festivals" }, FESTS.map((f) => { const b = h("button", { type: "button", class: "chip", "aria-pressed": chosen.has(f) ? "true" : "false" }, f); b.onclick = () => { chosen.has(f) ? chosen.delete(f) : chosen.add(f); b.setAttribute("aria-pressed", chosen.has(f)); }; return b; })));
  const kitchen = [h("fieldset", { class: "panel" }, h("legend", { text: "Ingredients" }), ingBox, warn),
      h("fieldset", { class: "panel" }, h("legend", { text: "Method" }), stepBox)];
  app.replaceChildren(h("div", { class: "head" }, h("h1", { text: tweak ? "Make it your own" : id ? "Edit recipe" : "Share a recipe" }), h("p", { class: "note" }, tweak ? ["Starting from ", h("a", { href: "#/recipe/" + id, text: orig.title }), ". The original stays as it is."] : "Write it the way you cook it. Others will confirm and rate it.")),
    h("datalist", { id: "units" }, Object.keys(UNITS).map((u) => h("option", { value: u }))),
    h("form", { class: "f", style: "max-width:800px", onsubmit: save },
      h("fieldset", { class: "panel" }, h("legend", { text: "Labels" }), h("p", { class: "note", text: "Worked out from the ingredients and method as you change them." }), diet, said),
      ...(tweak ? [...kitchen, about] : [about, ...kitchen]),
      h("fieldset", { class: "panel" }, h("legend", { text: tweak ? "Tips" : "Photos and tips" }), tweak && !S.user ? null : photoBox, field("Kitchen tips", tips), tweak ? null : field("Source", source, "Please don't copy whole recipes from books without the author's permission.")),
      h("div", { class: "row" }, h("button", { class: "btn primary", type: "submit" }, S.user ? (tweak || local ? "Save to the shared library" : "Save recipe") : "Save on this device"), del, !S.user ? h("span", { class: "note" }, h("a", { href: "#/signin", text: "Sign in" }), " to share your version with everyone.") : null)));
}

// ---------- calendar ----------
// ---------- holidays (Nager.Date, free, no key) ----------
const HOLI_CACHE = {};
async function holidays(year, cc) {
  const k = year + cc; if (HOLI_CACHE[k]) return HOLI_CACHE[k];
  const [ph, lw] = await Promise.all([
    fetch(`https://date.nager.at/api/v3/PublicHolidays/${year}/${cc}`).then((r) => r.ok ? r.json() : []).catch(() => []),
    fetch(`https://date.nager.at/api/v3/LongWeekend/${year}/${cc}`).then((r) => r.ok ? r.json() : []).catch(() => []),
  ]);
  return (HOLI_CACHE[k] = { ph: Array.isArray(ph) ? ph : [], lw: Array.isArray(lw) ? lw : [] });
}
const myCountry = () => localStorage.getItem("fs_country") || "US";
async function holidayNote(dayISO) {
  if (!dayISO) return null;
  const y = +dayISO.slice(0, 4), cc = myCountry();
  const { ph, lw } = await holidays(y, cc);
  const hit = ph.filter((x) => x.date === dayISO && (x.global || !x.counties));
  const regional = ph.filter((x) => x.date === dayISO && !(x.global || !x.counties));
  const long = lw.find((w) => dayISO >= w.startDate && dayISO <= w.endDate);
  const out = [];
  if (hit.length) out.push(`${hit.map((x) => x.name).join(", ")} (public holiday in ${cc}). Many people are free, but some travel; venues and suppliers may be closed.`);
  if (regional.length) out.push(`Regional holiday: ${regional.map((x) => x.name).join(", ")}.`);
  if (long) out.push(`Falls in a ${long.dayCount}-day long weekend (${fmtDate(long.startDate + "T12:00", { month: "short", day: "numeric" })} to ${fmtDate(long.endDate + "T12:00", { month: "short", day: "numeric" })}).`);
  return out.length ? h("div", { class: "caution" }, h("strong", { text: "Holiday check: " }), out.join(" ")) : h("p", { class: "info", text: `Not a public holiday in ${cc}.` });
}
function holidayPanel() {
  const cc = sel([["US", "United States"], ["CA", "Canada"], ["GB", "United Kingdom"], ["IE", "Ireland"], ["AU", "Australia"], ["NZ", "New Zealand"], ["ZA", "South Africa"], ["DE", "Germany"], ["FR", "France"], ["NL", "Netherlands"], ["IT", "Italy"], ["ES", "Spain"], ["SE", "Sweden"], ["NO", "Norway"], ["BR", "Brazil"], ["MX", "Mexico"], ["AR", "Argentina"], ["SG", "Singapore"], ["JM", "Jamaica"]], myCountry(), { "aria-label": "Country", style: "width:auto" });
  const yr = sel([new Date().getFullYear(), new Date().getFullYear() + 1].map(String), String(new Date().getFullYear()), { "aria-label": "Year", style: "width:auto" });
  const box = h("div", { class: "stack" });
  const draw = async () => {
    localStorage.setItem("fs_country", cc.value);
    box.replaceChildren(h("p", { class: "note", text: "Loading holidays…" }));
    const { ph, lw } = await holidays(+yr.value, cc.value);
    if (!ph.length) { box.replaceChildren(h("p", { class: "note", text: "Holidays for this country aren't available right now." })); return; }
    const today = new Date().toISOString().slice(0, 10);
    box.replaceChildren(
      h("table", {}, h("thead", {}, h("tr", {}, h("th", { text: "Date" }), h("th", { text: "Holiday" }), h("th", { text: "Where" }))),
        h("tbody", {}, ph.map((x) => h("tr", { class: x.date < today ? "past" : null }, h("td", { style: "white-space:nowrap", text: fmtDate(x.date + "T12:00", { weekday: "short", month: "short", day: "numeric" }) }), h("td", { text: x.name + (x.localName && x.localName !== x.name ? ` (${x.localName})` : "") + (x.date < today ? " · past" : "") }), h("td", { class: "note", text: x.global || !x.counties ? "Nationwide" : x.counties.join(", ").replace(/[A-Z]{2}-/g, "") }))))),
      lw.length ? h("div", {}, h("h3", { text: "Long weekends" }), h("ul", { class: "list" }, lw.map((w) => h("li", { class: w.endDate < today ? "past" : null }, h("span", { class: "grow", text: `${fmtDate(w.startDate + "T12:00", { month: "short", day: "numeric" })} to ${fmtDate(w.endDate + "T12:00", { month: "short", day: "numeric" })}` }), h("span", { class: "badge sky", text: `${w.dayCount} days${w.needBridgeDay ? " with a bridge day" : ""}` }))))) : null,
      h("p", { class: "note", text: "Public holidays from Nager.Date. School holiday periods differ by district; check your local school calendar." }));
  };
  cc.onchange = draw; yr.onchange = draw; draw();
  return h("div", { class: "panel" }, h("div", { class: "spread" }, h("h2", { text: "Public holidays and long weekends" }), h("div", { class: "row" }, cc, yr)), box);
}

// ---------- find temples near you (OpenStreetMap, free) ----------
const miles = (a, b) => { const R = 3958.8, t = (x) => x * Math.PI / 180; const d = Math.sin(t(b.lat - a.lat) / 2) ** 2 + Math.cos(t(a.lat)) * Math.cos(t(b.lat)) * Math.sin(t(b.lng - a.lng) / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(d)); };
function templeFinder() {
  const city = inp({ type: "search", placeholder: "City, State", "aria-label": "Search near", value: S.orgs[0]?.city || "" });
  const radius = sel([["16000", "10 miles"], ["40000", "25 miles"], ["80000", "50 miles"], ["160000", "100 miles"]], "40000", { "aria-label": "Distance", style: "width:auto" });
  const filter = inp({ type: "search", placeholder: "Filter results", "aria-label": "Filter results" });
  const isk = h("input", { type: "checkbox" });
  const out = h("div", { class: "stack" });
  let results = [], center = null, label = "";
  const draw = () => {
    const t = filter.value.toLowerCase();
    const l = results.filter((r) => (!t || JSON.stringify(r).toLowerCase().includes(t)) && (!isk.checked || /iskcon|hare krishna|radha|gaura|nitai|jagannath|krishna/i.test(r.name)));
    const iskCount = results.filter((r) => /iskcon|hare krishna/i.test(r.name)).length;
    const summary = results.length ? `Found ${results.length} Hindu temple${results.length === 1 ? "" : "s"} within ${radius.selectedOptions[0].text} of ${label}${iskCount ? `, including ${iskCount} ISKCON or Hare Krishna centre${iskCount === 1 ? "" : "s"}` : ""}. Nearest: ${results.slice(0, 3).map((r) => `${r.name} (${fmtN(r.mi, 1)} mi)`).join("; ")}.` : "";
    out.replaceChildren(
      results.length ? h("p", { class: "info", text: summary }) : null,
      results.length ? h("div", { class: "row" }, h("label", { class: "check" }, isk, "ISKCON and Krishna temples only"), h("div", { style: "flex:1 1 200px" }, filter),
        S.user && S.orgs.length ? h("button", { class: "btn ghost small", onclick: () => saveItem({ title: `Temples near ${label}`, note: summary + "\n\n" + l.map((r) => `${r.name} · ${fmtN(r.mi, 1)} mi${r.addr ? " · " + r.addr : ""}${r.web ? " · " + r.web : ""}`).join("\n"), category: "Local temples and events" }) }, "Save this list") : null) : null,
      ...l.map((r) => h("div", { class: "card" }, h("span", { class: "kick", text: `${fmtN(r.mi, 1)} miles away` }), h("h3", { text: r.name }), r.addr ? h("p", { class: "note", text: r.addr }) : null, r.phone ? h("p", { class: "note", text: r.phone }) : null,
        h("div", { class: "row" }, r.web ? h("a", { class: "btn ghost small", href: r.web, target: "_blank", rel: "noopener" }, "Website") : h("a", { class: "btn ghost small", href: "https://www.google.com/search?q=" + encodeURIComponent(r.name + " " + label), target: "_blank", rel: "noopener" }, "Search the web"),
          h("a", { class: "btn ghost small", href: `https://www.google.com/maps/search/?api=1&query=${r.lat},${r.lng}`, target: "_blank", rel: "noopener" }, "Map"),
          S.user && S.orgs.length ? h("button", { class: "btn ghost small", onclick: () => saveItem({ title: r.name, url: r.web || `https://www.openstreetmap.org/${r.type}/${r.id}`, note: [r.addr, r.phone, `${fmtN(r.mi, 1)} miles from ${label}`].filter(Boolean).join("\n"), category: "Local temples and events" }) }, "Save") : null))),
      results.length ? h("p", { class: "note", text: "Map data © OpenStreetMap contributors. Some temples may be missing or out of date; add them at openstreetmap.org." }) : null);
  };
  filter.oninput = draw; isk.onchange = draw;
  const go2 = async (e) => {
    e?.preventDefault();
    out.replaceChildren(h("p", { class: "note", text: "Searching…" }));
    try {
      const g = await geocode(city.value); if (!g) { out.replaceChildren(h("p", { class: "caution", text: "That place wasn't found. Try \"City, State\"." })); return; }
      center = g; label = g.label;
      const q = `[out:json][timeout:25];(nwr["amenity"="place_of_worship"]["religion"="hindu"](around:${radius.value},${g.lat},${g.lng}););out center tags 200;`;
      const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 30000);
      const ask = (u) => fetch(u, { method: "POST", body: "data=" + encodeURIComponent(q), headers: { "Content-Type": "application/x-www-form-urlencoded" }, signal: ctl.signal }).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); });
      const j = await Promise.any(["https://overpass-api.de/api/interpreter", "https://maps.mail.ru/osm/tools/overpass/api/interpreter", "https://overpass.private.coffee/api/interpreter"].map(ask));
      clearTimeout(timer); ctl.abort();
      results = (j.elements || []).map((x) => { const t = x.tags || {}; const lat = x.lat ?? x.center?.lat, lng = x.lon ?? x.center?.lon;
        return { id: x.id, type: x.type, name: t.name || t["name:en"] || "Hindu temple (name not listed)", lat, lng, mi: miles(g, { lat, lng }), web: t.website || t["contact:website"] || null, phone: t.phone || t["contact:phone"] || null, addr: [t["addr:housenumber"], t["addr:street"], t["addr:city"]].filter(Boolean).join(" ") || null }; })
        .filter((x) => x.lat != null).sort((a, b) => a.mi - b.mi);
      if (!results.length) { out.replaceChildren(h("p", { class: "note", text: "No temples found on the map in that area. Try a larger distance, or search online below." })); return; }
      draw();
    } catch { out.replaceChildren(h("p", { class: "caution", text: "The map search is busy right now. Please try again in a minute, or use the online search below." })); }
  };
  return h("div", { class: "panel" }, h("h2", { text: "Find temples near you" }),
    h("form", { class: "row", onsubmit: go2 }, h("div", { style: "flex:1 1 220px" }, city), radius, h("button", { class: "btn primary", type: "submit" }, "Search")), out);
}
async function saveItem(item) {
  if (!S.user) { toast("Sign in to save"); return; }
  const org = S.orgs[0]; if (!org) { toast("Join or create a group first"); return; }
  let orgId = org.id;
  if (S.orgs.length > 1) { const pick = prompt("Save to which group?\n" + S.orgs.map((o, i) => `${i + 1}. ${o.name}`).join("\n"), "1"); if (pick === null) return; orgId = (S.orgs[Math.max(0, Math.round(num(pick)) - 1)] || org).id; }
  try { await run(sb.from("saves").insert({ org_id: orgId, user_id: S.user.id, title: item.title || null, url: item.url || null, note: item.note || null, category: item.category || "General", share_with: item.share_with || "Everyone in the group" })); toast("Saved to your group's Saved tab"); } catch (e) { oops(e); }
}

// ---------- search events online and ask any AI ----------
function eventSearch() {
  const city = inp({ type: "search", value: S.orgs[0]?.city || "", placeholder: "City, State", "aria-label": "City" });
  const from = h("input", { type: "date", value: new Date().toISOString().slice(0, 10), "aria-label": "From" });
  const to = h("input", { type: "date", value: new Date(Date.now() + 60 * 864e5).toISOString().slice(0, 10), "aria-label": "To" });
  const links = h("div", { class: "stack" });
  const paste = h("textarea", { placeholder: "Paste what the AI or website found, then save it as a summary for your group.", "aria-label": "Results to save", style: "min-height:140px" });
  const prompt_ = () => `List upcoming Hindu, ISKCON and Indian cultural festivals, temple programs and community events within 50 miles of ${city.value || "my city"} between ${from.value} and ${to.value}. Include major Vaishnava festival dates in that period and any public holidays. For each event give: name, date, time, venue, address, organizer and a link. Then write a short summary of the best dates for a new festival that avoids clashes. Only include events you can source; say if you are unsure.`;
  const AIS = [["ChatGPT", (p) => "https://chatgpt.com/?q=" + encodeURIComponent(p)], ["Claude", (p) => "https://claude.ai/new?q=" + encodeURIComponent(p)], ["Perplexity", (p) => "https://www.perplexity.ai/search?q=" + encodeURIComponent(p)], ["Gemini", () => "https://gemini.google.com/app"], ["Copilot", () => "https://copilot.microsoft.com/"]];
  const draw = () => {
    const c = city.value || "near me", q = (x) => encodeURIComponent(x);
    links.replaceChildren(
      h("div", {}, h("strong", { text: "Search the web" }), h("div", { class: "row", style: "margin-top:6px" },
        h("a", { class: "btn ghost small", href: "https://www.google.com/search?q=" + q(`Hindu ISKCON temple festival events ${c}`), target: "_blank", rel: "noopener" }, "Google"),
        h("a", { class: "btn ghost small", href: "https://www.google.com/search?q=" + q(`ISKCON ${c}`) + "&tbm=lcl", target: "_blank", rel: "noopener" }, "ISKCON nearby"),
        h("a", { class: "btn ghost small", href: "https://www.google.com/search?q=" + q(`site:eventbrite.com Hindu kirtan festival ${c}`), target: "_blank", rel: "noopener" }, "Eventbrite"),
        h("a", { class: "btn ghost small", href: "https://www.google.com/search?q=" + q(`site:facebook.com/events Hindu temple ${c}`), target: "_blank", rel: "noopener" }, "Facebook events"),
        h("a", { class: "btn ghost small", href: "https://www.meetup.com/find/?keywords=" + q("kirtan") + "&location=" + q(c), target: "_blank", rel: "noopener" }, "Meetup"))),
      h("div", {}, h("strong", { text: "Ask an AI" }), h("p", { class: "note", text: "Opens the AI with your question ready (for Gemini and Copilot it's copied, so paste it in). Use whichever AI you have." }),
        h("div", { class: "row" }, AIS.map(([n, f]) => h("a", { class: "btn ghost small", href: f(prompt_()), target: "_blank", rel: "noopener", onclick: () => { navigator.clipboard?.writeText(prompt_()).catch(() => {}); } }, n)), h("button", { type: "button", class: "btn ghost small", onclick: () => copy(prompt_()) }, "Copy question"))));
  };
  [city, from, to].forEach((x) => x.addEventListener("input", draw)); draw();
  return h("div", { class: "panel" }, h("h2", { text: "Find events online" }),
    h("div", { class: "two" }, field("Near", city), field("From", from), field("To", to)), links,
    h("div", { class: "f" }, h("strong", { text: "Save what you found" }), paste,
      h("div", { class: "row" }, h("button", { class: "btn primary small", onclick: () => { if (!paste.value.trim()) { toast("Paste the results first"); return; } saveItem({ title: `Events near ${city.value} (${from.value} to ${to.value})`, note: paste.value.trim(), category: "Local temples and events" }).then(() => { paste.value = ""; }); } }, "Save summary"),
        h("span", { class: "note", text: "AI answers can be wrong. Check dates with the organizer before planning around them." }))));
}
function addOutsideEvent() {
  const leadOrgs = S.orgs.filter((o) => isLeader(o.id)); if (!leadOrgs.length) return null;
  const org = sel(leadOrgs.map((o) => [o.id, o.name]), leadOrgs[0].id);
  const title = inp({ required: true, placeholder: "Diwali Mela at Hindu Temple of …" }), when = h("input", { type: "datetime-local", required: true }), venue = inp({}), city = inp({ value: leadOrgs[0].city || "" }), link = inp({ type: "url", placeholder: "https://" });
  const vis = sel([["members", "Only my group"], ["public", "Everyone (festival calendar)"]], "members");
  return h("form", { class: "panel f", onsubmit: async (e) => {
    e.preventDefault();
    try { const g = await geocode(city.value).catch(() => null);
      await run(sb.from("events").insert({ org_id: org.value, title: title.value.trim(), kind: "Other", starts_at: new Date(when.value).toISOString(), venue: venue.value.trim() || null, city: city.value.trim() || null, lat: g?.lat, lng: g?.lng, visibility: vis.value, expected: 0, description: link.value.trim() ? "More information: " + link.value.trim() : null, settings: { external: true, link: link.value.trim() || null } }));
      toast("Added to the calendar"); render(); } catch (er) { oops(er); }
  } }, h("h2", { text: "Add an outside event" }), h("p", { class: "note", text: "Put other temples' programs and local events on your calendar so your team can avoid clashes or attend together." }),
    h("div", { class: "two" }, field("Group", org), field("Event", title), field("When", when), field("Venue", venue), field("City", city), field("Web page", link), field("Show to", vis)), h("button", { class: "btn primary", type: "submit" }, "Add to calendar"));
}

async function renderCalendar() {
  const since = new Date(Date.now() - 864e5).toISOString();
  const pub = await run(sb.from("events").select("id,title,kind,starts_at,city,venue,slug,org_id,settings,visibility").eq("visibility", "public").gte("starts_at", since).order("starts_at").limit(200));
  const mine = S.orgs.length ? await run(sb.from("events").select("id,title,kind,starts_at,city,venue,slug,org_id,settings,visibility").in("org_id", S.orgs.map((o) => o.id)).gte("starts_at", since).order("starts_at").limit(200)) : [];
  const all = [...mine, ...pub.filter((p) => !mine.some((m) => m.id === p.id))].sort((a, b) => String(a.starts_at).localeCompare(String(b.starts_at)));
  const city = inp({ type: "search", placeholder: "Filter by city or name", "aria-label": "Filter programs", value: "" });
  const list = h("div", { class: "grid" });
  const draw = () => { const t = city.value.toLowerCase().trim(); const l = all.filter((e) => !t || `${e.city || ""} ${e.title} ${e.venue || ""}`.toLowerCase().includes(t));
    list.replaceChildren(...(l.length ? l.map((e) => { const ext = e.settings?.external, link = e.settings?.link; const mineEv = inGroup(e) || S.festivals.has(e.id);
      return h("div", { class: "card" }, h("span", { class: "kick", text: ext ? "Outside event" : e.kind }), h("h3", { text: e.title }), h("span", { class: "note", text: `${fmtDate(e.starts_at)} · ${fmtTime(e.starts_at)}` }), h("span", { class: "note", text: [e.venue, e.city].filter(Boolean).join(", ") }),
        h("div", { class: "row" }, !ext && (e.visibility === "public" || e.visibility === "unlisted") ? h("a", { class: "btn primary small", href: "#/e/" + e.slug }, "RSVP") : null, mineEv && !ext ? h("a", { class: "btn ghost small", href: "#/event/" + e.id }, "Open") : null, link ? h("a", { class: "btn ghost small", href: link, target: "_blank", rel: "noopener" }, "Web page") : null,
          S.user ? h("button", { class: "btn ghost small", onclick: () => saveItem({ title: e.title, url: link || (e.slug ? guestLink(e) : null), note: `${fmtDate(e.starts_at)} ${fmtTime(e.starts_at)} · ${[e.venue, e.city].filter(Boolean).join(", ")}`, category: "Local temples and events" }) }, "Save") : null)); })
      : [h("p", { class: "note", text: t ? "Nothing matches." : "No coming programs yet." })])); };
  city.oninput = draw; draw();
  app.replaceChildren(h("div", { class: "head" }, h("h1", { text: "Festival calendar" }), h("p", { class: "sub", text: "Coming programs, public holidays, temples nearby and events around you." })),
    h("div", { class: "stack" },
      h("section", { class: "stack" }, h("div", { class: "spread" }, h("h2", { text: "Coming programs" }), h("div", { style: "width:min(280px,100%)" }, city)), list),
      S.user ? addOutsideEvent() : null,
      h("div", { class: "cols" }, templeFinder(), eventSearch()),
      h("div", { class: "cols" }, holidayPanel(),
        h("div", { class: "stack" },
          h("div", { class: "panel" }, h("h2", { text: "Vaishnava calendar" }), h("p", { text: "Festival and Ekadasi dates, and break-fast times, depend on your location. Use a calendar calculated for your city:" }),
            h("ul", {}, h("li", {}, h("a", { href: "https://www.vaisnavacalendar.info/", target: "_blank", rel: "noopener" }, "Vaisnava Calendar online"), " (choose your location)"), h("li", {}, "Your temple's printed or posted calendar"), h("li", {}, "GCal (Gaurabda Calendar) software used by ISKCON temples"))),
          h("div", { class: "panel" }, h("h2", { text: "Fasting guide" }), h("ul", { class: "list" }, Object.entries(FASTING).map(([k, v]) => h("li", { style: "display:block" }, h("strong", { text: k }), h("p", { class: "note", text: v })))))))));
}

// ---------- my account ----------
async function renderAccount(q) {
  const { data: { user } } = await sb.auth.getUser();
  const ids = user?.identities || [];
  const has = (p) => ids.some((i) => i.provider === p);
  const name = inp({ value: S.profile?.name || "", required: true, autocomplete: "name" }), phone = inp({ type: "tel", value: S.profile?.phone || "", autocomplete: "tel", placeholder: "For WhatsApp and your teams" });
  const pw = h("input", { type: "password", minlength: 8, autocomplete: "new-password" }), pw2 = h("input", { type: "password", minlength: 8, autocomplete: "new-password" });
  const reset = q.get("reset") === "1";
  app.replaceChildren(h("div", { class: "head" }, h("h1", { text: "My account" }), h("p", { class: "note", text: user?.email || "" })),
    reset ? h("p", { class: "info", text: "Choose a new password below." }) : null,
    h("div", { class: "cols" },
      h("form", { class: "panel f", onsubmit: async (e) => { e.preventDefault(); try { await run(sb.from("profiles").update({ name: name.value.trim(), phone: phone.value.trim() || null }).eq("id", S.user.id)); await loadMe(); drawWho(); toast("Saved"); } catch (er) { oops(er); } } },
        h("h2", { text: "Profile" }), field("Name", name, "Shown to your groups and teams"), field("Phone", phone), h("button", { class: "btn primary", type: "submit" }, "Save profile")),
      h("div", { class: "stack" },
        h("div", { class: "panel" }, h("h2", { text: "Ways to sign in" }),
          h("ul", { class: "list" },
            h("li", {}, h("span", { class: "grow", text: "Email " + (user?.email || "") }), h("span", { class: "badge ok", text: "On" })),
            ...(C.providers || []).filter((p) => PROVIDERS[p]).map((p) => h("li", {}, h("span", { class: "grow", text: PROVIDERS[p].replace("Continue with ", "") }),
              has(p) ? h("span", { class: "badge ok", text: "Connected" }) : h("button", { class: "btn ghost small", onclick: async () => { try { rememberReturn("#/account"); await run(sb.auth.linkIdentity({ provider: p, options: { redirectTo: AUTH_BACK() } })); } catch (er) { oops(er); } } }, "Connect")))),
          h("p", { class: "note", text: "Signing in with Google using the same email always opens this same account." })),
        h("form", { class: "panel f", onsubmit: async (e) => { e.preventDefault(); if (pw.value.length < 8) { toast("At least 8 characters"); return; } if (pw.value !== pw2.value) { toast("The passwords don't match"); return; } try { await run(sb.auth.updateUser({ password: pw.value })); pw.value = pw2.value = ""; toast("Password saved"); if (reset) go("#/"); } catch (er) { oops(er); } } },
          h("h2", { text: reset ? "Set a new password" : "Password" }), h("p", { class: "note", text: "Optional. You can always sign in with an email link or Google instead." }), h("div", { class: "two" }, field("New password", pw), field("Again", pw2)), h("button", { class: "btn ghost", type: "submit" }, "Save password")),
        h("div", { class: "panel" }, h("h2", { text: "Plan" }), h("p", {}, (S.profile?.plan || "free") === "supporter" ? "Supporter. Thank you!" : "Free"), h("a", { class: "btn ghost small", href: "#/support" }, "Plans and support"),
          h("button", { class: "btn ghost small", onclick: async () => { gisOff(); await sb.auth.signOut(); go("#/signin"); } }, "Sign out")),
        h("div", { class: "panel" }, h("h2", { text: "Security" }), h("p", { class: "note", text: "Signs you out on every phone, computer and browser, including any you don't recognize. You'll need to sign in again here too." }),
          h("button", { class: "btn ghost danger", onclick: async () => { if (!confirm("Sign out of Festival Seva on all devices?")) return; try { gisOff(); await run(sb.auth.signOut({ scope: "global" })); toast("Signed out everywhere"); go("#/signin"); } catch (e) { oops(e); } } }, "Sign out of all devices")))));
}

// ---------- activity log (main admins only) ----------
const visitorId = () => { try { let v = localStorage.getItem("fs_vid"); if (!v) { v = crypto.randomUUID(); localStorage.setItem("fs_vid", v); } return v; } catch { return null; } };
const deviceKind = () => { const u = navigator.userAgent; return /iPad|Tablet/i.test(u) || (/Android/i.test(u) && !/Mobile/i.test(u)) ? "tablet" : /Mobi|iPhone|Android/i.test(u) ? "phone" : "computer"; };
let visitLogged = false;
async function logVisit() {
  if (!sb || visitLogged) return;
  visitLogged = true;
  const v = visitorId(); if (!v) return;
  let ref = ""; try { const r = document.referrer ? new URL(document.referrer) : null; if (r && r.host !== location.host) ref = r.host; } catch {}
  const page = (location.hash.replace(/^#\/?/, "").split(/[/?]/)[0] || "home").slice(0, 40);
  try { await sb.rpc("log_visit", { p_visitor: v, p_page: page, p_referrer: ref, p_device: deviceKind() }); } catch {}
}
const METHOD = { email: "Email", google: "Google", facebook: "Facebook", github: "GitHub", azure: "Microsoft", apple: "Apple" };
async function renderActivity(q) {
  if (!S.logAdmin) { app.replaceChildren(h("div", { class: "pad" }, empty("Not available", "The activity log is only for the main admin accounts.", h("a", { class: "btn primary", href: "#/" }, "Go home")))); return; }
  const days = [7, 30, 90].includes(+q.get("days")) ? +q.get("days") : 30;
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Chicago";
  const since = new Date(Date.now() - days * 864e5).toISOString();
  const [daily, people, visits] = await Promise.all([
    run(sb.rpc("activity_daily", { p_days: days, p_tz: tz })),
    run(sb.from("activity_log").select("created_at,kind,email,method").in("kind", ["signin", "signup"]).gte("created_at", since).order("created_at", { ascending: false }).limit(300)),
    run(sb.from("activity_log").select("created_at,page,referrer,device,user_id").eq("kind", "visit").gte("created_at", since).order("created_at", { ascending: false }).limit(1000)),
  ]);
  const sum = (k) => daily.reduce((a, r) => a + Number(r[k] || 0), 0);
  const today = daily[0] || {};
  const tally = (arr, key) => Object.entries(arr.reduce((m, r) => { const k = r[key] || "direct"; m[k] = (m[k] || 0) + 1; return m; }, {})).sort((a, b) => b[1] - a[1]).slice(0, 8);
  const csv = () => {
    const rows = [["Day", "Visitors", "Visits", "Signed-in visitors", "Sign-ins", "Sign-ups"], ...daily.map((r) => [r.day, r.visitors, r.visits, r.signed_in, r.signins, r.signups])];
    const a = h("a", { href: URL.createObjectURL(new Blob([rows.map((r) => r.join(",")).join("\n")], { type: "text/csv" })), download: `festival-seva-activity-${daily.at(-1)?.day}-to-${daily[0]?.day}.csv` }); a.click();
  };
  const dayLabel = (d) => new Date(d + "T12:00:00").toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  app.replaceChildren(
    h("div", { class: "head" }, h("h1", { text: "Activity log" }), h("p", { class: "note", text: `Visitors, sign-ins and sign-ups by day (${tz}). Only the main admin accounts can see this page.` })),
    h("div", { class: "row", style: "margin-bottom:14px;gap:8px;flex-wrap:wrap" }, [7, 30, 90].map((n) => h("a", { class: "btn small " + (n === days ? "primary" : "ghost"), href: "#/activity?days=" + n }, `Last ${n} days`)), h("button", { class: "btn small ghost", onclick: csv }, "Download daily totals (CSV)")),
    h("div", { class: "stats", style: "margin-bottom:18px" },
      [["Visitors today", today.visitors], ["Sign-ins today", today.signins], ["Sign-ups today", today.signups], [`Visitors, ${days} days`, sum("visitors")], [`Sign-ins, ${days} days`, sum("signins")], [`Sign-ups, ${days} days`, sum("signups")]]
        .map(([l, v]) => h("div", { class: "stat" }, h("b", { text: fmtN(Number(v || 0)) }), h("span", { text: l })))),
    h("div", { class: "cols" },
      h("div", { class: "panel", style: "overflow-x:auto" }, h("h2", { text: "Daily log" }),
        h("table", {}, h("thead", {}, h("tr", {}, ["Day", "Visitors", "Visits", "Signed in", "Sign-ins", "Sign-ups"].map((t) => h("th", { text: t })))),
          h("tbody", {}, daily.map((r) => h("tr", {}, h("td", { text: dayLabel(r.day) }), [r.visitors, r.visits, r.signed_in, r.signins, r.signups].map((v) => h("td", { text: fmtN(Number(v)) })))))),
        h("p", { class: "note", text: "Visitors: different devices that opened the app. Visits: a device counts again after 30 minutes away. Signed in: visitors who were signed in." })),
      h("div", { class: "stack" },
        h("div", { class: "panel" }, h("h2", { text: "Recent sign-ins and sign-ups" }),
          people.length ? h("ul", { class: "list" }, people.slice(0, 60).map((p) => h("li", {}, h("span", { class: "badge " + (p.kind === "signup" ? "ok" : "sky"), text: p.kind === "signup" ? "New account" : "Sign-in" }), h("span", { class: "grow", text: p.email || "(no email)" }), h("span", { class: "note", text: `${METHOD[p.method] || p.method || ""} · ${fmtDate(p.created_at, { month: "short", day: "numeric" })} ${fmtTime(p.created_at)}` }))))
            : h("p", { class: "note", text: "No sign-ins or sign-ups in this period." })),
        h("div", { class: "panel" }, h("h2", { text: "Where visitors came from" }),
          visits.length ? h("ul", { class: "list" }, tally(visits, "referrer").map(([k, n]) => h("li", {}, h("span", { class: "grow", text: k === "direct" ? "Direct or a shared link" : k }), h("b", { text: fmtN(n) })))) : h("p", { class: "note", text: "No visits yet." }),
          h("h3", { text: "Devices" }), h("ul", { class: "list" }, tally(visits, "device").map(([k, n]) => h("li", {}, h("span", { class: "grow", text: k[0].toUpperCase() + k.slice(1) }), h("b", { text: fmtN(n) })))),
          h("h3", { text: "First page opened" }), h("ul", { class: "list" }, tally(visits, "page").map(([k, n]) => h("li", {}, h("span", { class: "grow", text: k }), h("b", { text: fmtN(n) }))))))));
}

// ---------- plans and support ----------
function renderSupport() {
  const plan = S.profile?.plan || "free";
  const thanks = parse().q.get("thanks") === "1";
  const buy = (url, label, primary) => url ? h("a", { class: "btn " + (primary ? "primary" : "ghost"), style: "width:100%", href: url + "?" + (S.user ? "client_reference_id=" + S.user.id + (S.user.email ? "&prefilled_email=" + encodeURIComponent(S.user.email) : "") : ""), target: "_blank", rel: "noopener" }, label) : h("span", { class: "note", text: "Online payment opens soon." });
  const perks = ["Everything in Free", "Supports development of new features", "Early access to AI helpers and the WhatsApp bridge"];
  const tier = (name, price, sub, url, label, hl, extra) => h("div", { class: "plan" + (hl ? " hl" : "") }, h("h2", { text: name }), h("div", { class: "price", text: price }), h("p", { class: "note", text: sub }), h("ul", {}, [...perks, ...(extra || [])].map((x) => h("li", { text: x }))), plan === "supporter" ? null : buy(url, label, hl));
  app.replaceChildren(h("div", { class: "head" }, h("h1", { text: "Plans and support" }), h("p", { class: "sub", text: "Simple programs are free. Supporters keep Festival Seva growing." })),
    thanks ? h("div", { class: "info", style: "margin-bottom:16px" }, h("strong", { text: "Thank you for supporting Festival Seva! " }), "Your payment went through. Your Supporter badge will be switched on shortly; if it isn't within a day, write to ", h("a", { href: "mailto:" + (C.developerEmail || ""), text: C.developerEmail || "us" }), ".") : null,
    plan === "supporter" ? h("p", { class: "info", text: "You're a Supporter. Thank you!" }) : null,
    h("div", { class: "cols3" },
      h("div", { class: "plan" + (plan === "free" ? " hl" : "") }, h("h2", { text: "Free" }), h("div", { class: "price", text: "$0" }), h("p", { class: "note", text: "For every group" }), h("ul", {}, ["Groups, programs and checklists", "Prasadam calculator, menus and shopping lists", "Recipe library", "Guest page with RSVP, questions and check-in", "Group and program chat", "Calendar, holidays and temple finder"].map((x) => h("li", { text: x }))), plan === "free" ? h("span", { class: "badge", text: "Your plan" }) : null),
      tier("Monthly", "$1.99", "per month, cancel any time", C.stripeMonthly, "Support monthly"),
      tier("Yearly", "$16.99", "per year (save 29%)", C.stripeYearly, "Support yearly", true),
      tier("3 years", "$24.99", "one payment for 3 years", C.stripe3Year, "Get 3 years"),
      tier("Lifetime", "$99", "one payment, forever", C.stripeLifetime, "Get lifetime", false, ["Founding supporter badge"]),
      h("div", { class: "plan" }, h("h2", { text: "Large events" }), h("div", { class: "price", text: "Let's talk" }), h("p", { class: "note", text: "Custom setup and support" }), h("ul", {}, ["Ratha Yatras and festivals of thousands", "Custom setup, training and features", "Multiple temples and regions"].map((x) => h("li", { text: x }))),
        h("a", { class: "btn ghost", href: "mailto:" + (C.developerEmail || "") + "?subject=" + encodeURIComponent("Festival Seva for a large event") }, "Contact the developer"))),
    h("p", { class: "note", style: "margin-top:14px", text: "Secure payment by Stripe. Sales tax is added where it applies. Monthly and yearly plans renew automatically and can be cancelled any time; 3-year and lifetime are single payments that don't renew." }));
}


// ---------- festival archive: past programs, festival files, templates ----------
const ARCHIVE_FORMAT = "festival-seva-archive";
async function exportGroup(orgId) {
  const org = S.orgs.find((o) => o.id === orgId); if (!org) return;
  toast("Preparing your backup…");
  const evs = await run(sb.from("events").select("*").eq("org_id", orgId));
  const ids = evs.map((e) => e.id);
  const inEv = (t, cols = "*") => ids.length ? run(sb.from(t).select(cols).in("event_id", ids)) : Promise.resolve([]);
  const [members, tasks, teams, rsvps, gq, menu, msgs, saves, sups, garlands, give, signed] = await Promise.all([
    run(sb.from("org_members").select("user_id, role, joined_at").eq("org_id", orgId)),
    inEv("tasks"), inEv("teams"), inEv("rsvps"), inEv("guest_questions"), inEv("menu_items", "*, recipes(*)"),
    run(sb.from("messages").select("*").eq("org_id", orgId).order("created_at")),
    run(sb.from("saves").select("*").eq("org_id", orgId)),
    run(sb.from("suppliers").select("*").eq("org_id", orgId)),
    run(sb.from("garland_sizes").select("*").eq("org_id", orgId)),
    run(sb.from("donation_methods").select("*").eq("org_id", orgId)),
    run(sb.from("waiver_signatures").select("*").eq("org_id", orgId)).catch(() => []),
  ]);
  const profs = members.length ? await run(sb.from("profiles").select("id,name,phone").in("id", members.map((m) => m.user_id))) : [];
  const P = Object.fromEntries(profs.map((p) => [p.id, p]));
  const { invite_code, ...orgCopy } = org;
  const bundle = { format: "festival-seva-group-backup", version: 1, exported_at: new Date().toISOString(), group: orgCopy,
    members: members.map((m) => ({ ...m, name: P[m.user_id]?.name || null, phone: P[m.user_id]?.phone || null })),
    programs: evs, tasks, teams, rsvps, guest_questions: gq, menu, messages: msgs, saved: saves, suppliers: sups, garlands, donation_methods: give, signed_forms: signed };
  const name = `${org.name.replace(/[^\w\s-]+/g, "").trim().replace(/\s+/g, "-") || "group"}-backup-${new Date().toISOString().slice(0, 10)}.json`;
  const a = h("a", { href: URL.createObjectURL(new Blob([JSON.stringify(bundle, null, 1)], { type: "application/json" })), download: name });
  document.body.append(a); a.click(); a.remove();
  toast("Backup downloaded. Keep it somewhere safe; it includes guests' contact details.");
}
async function archiveList(body, orgIds) {
  const evs = await run(sb.from("events").select("*").in("org_id", orgIds).order("starts_at", { ascending: false }));
  const past = evs.filter((e) => e.archived_at || (e.starts_at && new Date(e.starts_at).getTime() < Date.now() - 864e5));
  const q = inp({ type: "search", placeholder: "Search by name, type or year", "aria-label": "Search the archive" });
  const grid = h("div", { class: "grid" });
  const draw = () => {
    const t = q.value.toLowerCase().trim();
    const l = past.filter((e) => !t || `${e.title} ${e.kind} ${e.city || ""} ${e.starts_at ? new Date(e.starts_at).getFullYear() : ""}`.toLowerCase().includes(t));
    grid.replaceChildren(...(l.length ? l.map((e) => h("div", { class: "card" }, h("span", { class: "kick", text: `${e.kind} · ${e.starts_at ? new Date(e.starts_at).getFullYear() : "No date"}` }), h("h3", { text: e.title }),
      h("span", { class: "note", text: [fmtDate(e.starts_at), e.city, `${num(e.expected)} expected`].filter(Boolean).join(" · ") }), e.archived_at ? h("span", { class: "badge", text: "Archived" }) : h("span", { class: "badge sky", text: "Past" }),
      h("div", { class: "row" }, h("a", { class: "btn ghost small", href: "#/event/" + e.id }, "Open"), h("button", { class: "btn ghost small", onclick: () => exportEvent(e).catch(oops) }, "Download file"),
        isLeader(e.org_id) ? h("button", { class: "btn ghost small", onclick: () => reuseEvent(e).catch(oops) }, "Reuse") : null, programActions(e)))) : [h("p", { class: "note", text: past.length ? "Nothing matches." : "Past and archived programs will appear here." })]));
  };
  q.oninput = draw; draw();
  body.append(h("div", { class: "spread" }, h("h2", { text: "Archive" }), h("div", { class: "row" }, h("div", { style: "width:min(260px,100%)" }, q), h("a", { class: "btn ghost", href: "#/archive-file" }, "Open a festival file"))),
    h("p", { class: "note", text: "Every program is kept with its menu, checklist, teams, RSVPs, chat and saved links. Download any program as a festival file to keep offline or share, and open it again later, like opening a company file." }), grid);
}
async function renderArchive() {
  app.replaceChildren(h("div", { class: "head" }, h("h1", { text: "Festival archive" }), h("p", { class: "sub", text: "Look back, learn and reuse what worked." })));
  const body = h("div", { class: "stack" }); app.append(body);
  if (!S.orgs.length) { body.append(empty("No groups yet", "Join or create a group to keep an archive. You can still open a festival file.", h("a", { class: "btn primary", href: "#/archive-file" }, "Open a festival file"))); return; }
  await archiveList(body, S.orgs.map((o) => o.id));
}
async function buildBundle(ev, withGuests) {
  const [tasks, teams, menu, rsvps, gq, msgs, saves] = await Promise.all([
    run(sb.from("tasks").select("area,title,due,done,sort,team_id").eq("event_id", ev.id)),
    run(sb.from("teams").select("id,name,leader_name,assistants,contact,notes").eq("event_id", ev.id)),
    run(sb.from("menu_items").select("plates, recipes(id,title,category,serves,ingredients,steps,vegan,vegan_note,tips,source,festivals,story)").eq("event_id", ev.id)),
    run(sb.from("rsvps").select("name,contact,phone,email,address,adults,kids,note,status,arrives_at,checked_in,created_at").eq("event_id", ev.id)),
    run(sb.from("guest_questions").select("question,answer,created_at").eq("event_id", ev.id)),
    run(sb.from("messages").select("user_name,body,created_at").eq("event_id", ev.id).order("created_at")),
    run(sb.from("saves").select("url,title,note,category,share_with,created_at").eq("event_id", ev.id)),
  ]);
  const teamName = Object.fromEntries(teams.map((t) => [t.id, t.name]));
  const org = S.orgs.find((o) => o.id === ev.org_id) || { name: ev.org_name };
  const { id, org_id, slug, created_by, org_name, ...evCopy } = ev;
  return {
    format: ARCHIVE_FORMAT, version: 1, exported_at: new Date().toISOString(), group: org?.name || null,
    event: evCopy,
    teams: teams.map(({ id, ...t }) => t),
    tasks: tasks.map(({ team_id, ...t }) => ({ ...t, team: teamName[team_id] || null })),
    menu: menu.filter((m) => m.recipes).map((m) => ({ plates: m.plates, recipe: m.recipes })),
    rsvp_totals: { count: rsvps.length, ...rsvpTotals(rsvps) },
    rsvps: withGuests ? rsvps : rsvps.map((r) => ({ adults: r.adults, kids: r.kids, status: r.status, arrives_at: r.arrives_at, checked_in: r.checked_in, created_at: r.created_at })),
    guest_questions: gq, chat: msgs, saved: saves,
  };
}
async function exportEvent(ev) {
  const withGuests = confirm("Include guests' names and contact details in the file?\n\nOK = include them (keep the file private)\nCancel = counts only");
  const b = await buildBundle(ev, withGuests);
  const name = `${ev.title.replace(/[^\w\s-]+/g, "").trim().replace(/\s+/g, "-") || "festival"}.festival.json`;
  const a = h("a", { href: URL.createObjectURL(new Blob([JSON.stringify(b, null, 1)], { type: "application/json" })), download: name });
  document.body.append(a); a.click(); a.remove();
  toast("Festival file downloaded");
}
async function reuseEvent(ev) {
  const b = await buildBundle(ev, false);
  await restoreBundle(b, ev.org_id);
}
async function restoreBundle(b, orgId) {
  if (!isLeader(orgId)) { toast("Only leaders can add programs to this group"); return; }
  const when = prompt(`New date and time for "${b.event.title}" (YYYY-MM-DD HH:MM), or leave blank to set later:`, "");
  if (when === null) return;
  const start = when.trim() ? new Date(when.trim().replace(" ", "T")) : null;
  if (start && isNaN(start)) { toast("Please use the format 2027-08-14 18:00"); return; }
  const old = b.event.starts_at ? new Date(b.event.starts_at) : null;
  const shift = start && old ? start.getTime() - old.getTime() : null;
  const e = b.event;
  const year = start ? start.getFullYear() : null;
  const title = (e.title || "Program").replace(/\b(19|20)\d\d\b/, year || "$&");
  // Forms name the group that uses them, so another group has to choose its own before guests see them.
  const settings = { ...(e.settings || {}) }, formsOff = settings.waiver?.on && b.group !== S.orgs.find((o) => o.id === orgId)?.name;
  if (formsOff) settings.waiver = { ...settings.waiver, on: false, docs: settings.waiver.docs.filter((d) => d.id === "own" || d.auto === false ? false : true) };
  if (settings.rsvp?.closes) settings.rsvp = { ...settings.rsvp, closes: shift != null ? new Date(new Date(settings.rsvp.closes).getTime() + shift).toISOString() : null };
  const made = await run(sb.from("events").insert({ org_id: orgId, title, kind: e.kind, starts_at: start ? start.toISOString() : null, hours: e.hours, venue: e.venue, address: e.address, city: e.city, lat: e.lat, lng: e.lng, expected: e.expected, kids_pct: e.kids_pct, setting: e.setting, fasting: e.fasting, visibility: "members", description: e.description, faq: e.faq || [], settings, notes: `Made from "${e.title}" (${fmtDate(e.starts_at)})` }).select().single());
  const teams = b.teams?.length ? await run(sb.from("teams").insert(b.teams.map((t) => ({ event_id: made.id, name: t.name, leader_name: t.leader_name, assistants: t.assistants, contact: t.contact, notes: t.notes }))).select("id,name")) : [];
  const T = Object.fromEntries(teams.map((t) => [t.name, t.id]));
  if (b.tasks?.length) await run(sb.from("tasks").insert(b.tasks.map((t, i) => ({ event_id: made.id, area: t.area, title: t.title, sort: t.sort ?? i, done: false, team_id: T[t.team] || null, due: t.due && shift != null ? new Date(new Date(t.due + "T12:00").getTime() + shift).toISOString().slice(0, 10) : null }))));
  for (const m of b.menu || []) {
    let rid = m.recipe?.id;
    const found = rid ? await run(sb.from("recipes").select("id").eq("id", rid).maybeSingle()) : null;
    if (!found && m.recipe) { const { id, ...r } = m.recipe; rid = (await run(sb.from("recipes").insert({ ...r, author: S.user.id, author_name: S.profile?.name || null, level: "community" }).select("id").single())).id; }
    if (rid) await run(sb.from("menu_items").insert({ event_id: made.id, recipe_id: rid, plates: m.plates }));
  }
  toast(formsOff ? "Program made. Sign off is off until you check its forms under Guests" : "New program made from the archive"); go("#/event/" + made.id);
}
function renderArchiveFile() {
  const out = h("div", { class: "stack" });
  const file = h("input", { type: "file", accept: ".json,application/json", "aria-label": "Festival file" });
  file.onchange = async () => {
    const f = file.files[0]; if (!f) return;
    try { const b = JSON.parse(await f.text()); if (b.format !== ARCHIVE_FORMAT) throw new Error("This isn't a Festival Seva festival file"); viewBundle(b, out); }
    catch (e) { out.replaceChildren(h("p", { class: "warn", text: e.message || "The file could not be read" })); }
  };
  app.replaceChildren(h("div", { class: "head" }, h("h1", { text: "Open a festival file" }), h("p", { class: "sub", text: "Load a saved festival to look through it here. Nothing is uploaded until you choose to restore it." })),
    h("div", { class: "panel" }, field("Choose a .festival.json file", file)), out);
}
function viewBundle(b, out) {
  const e = b.event, c = calc(e);
  const items = (b.menu || []).map((m) => ({ plates: m.plates, recipes: m.recipe }));
  const list = shoppingList(items);
  const leadOrgs = S.orgs.filter((o) => isLeader(o.id));
  const orgSel = leadOrgs.length ? sel(leadOrgs.map((o) => [o.id, o.name]), leadOrgs[0].id, { "aria-label": "Group", style: "width:auto" }) : null;
  const areas = [...new Set((b.tasks || []).map((t) => t.area))];
  out.replaceChildren(
    h("div", { class: "guest-hero" }, h("span", { class: "kick", style: "color:#e0b13a", text: `${b.group || "Festival file"} · ${e.kind} · saved ${fmtDate(b.exported_at)}` }), h("h1", { text: e.title }), h("p", { text: [fmtDate(e.starts_at), e.venue, e.city].filter(Boolean).join(" · ") })),
    h("div", { class: "row noprint" }, orgSel && S.user ? h("form", { class: "row", onsubmit: (ev) => { ev.preventDefault(); restoreBundle(b, orgSel.value).catch(oops); } }, orgSel, h("button", { class: "btn primary", type: "submit" }, "Restore as a new program")) : h("p", { class: "note", text: "Sign in as a group leader to restore this festival as a new program." }), h("button", { class: "btn ghost", onclick: () => print() }, "Print")),
    h("div", { class: "stats" }, stat(num(e.expected), "expected"), stat(b.rsvp_totals?.count ?? 0, "RSVPs"), stat(fmtN(c.plates), "plates planned"), stat(`${(b.tasks || []).filter((t) => t.done).length}/${(b.tasks || []).length}`, "checklist done"), stat((b.chat || []).length, "chat messages")),
    e.notes ? h("p", { class: "note", text: e.notes }) : null,
    h("div", { class: "cols" },
      h("div", { class: "panel" }, h("h2", { text: "Menu" }), items.length ? h("ul", { class: "list" }, items.map((m) => h("li", {}, h("span", { class: "grow", text: m.recipes.title }), h("span", { class: "note", text: `${m.plates} plates` })))) : h("p", { class: "note", text: "No menu saved." })),
      h("div", { class: "panel" }, h("h2", { text: "Shopping list" }), list.length ? h("ul", { class: "ing" }, list.map((l) => h("li", {}, h("span", { class: "q", text: showQty(l.qty, l.unit) }), h("span", { text: l.name })))) : h("p", { class: "note", text: "No list." }))),
    h("div", { class: "panel" }, h("h2", { text: "Teams" }), (b.teams || []).length ? h("ul", { class: "list" }, b.teams.map((t) => h("li", {}, h("strong", { text: t.name }), h("span", { class: "grow note", text: [t.leader_name && "Leader: " + t.leader_name, t.assistants && "Assistants: " + t.assistants, t.notes].filter(Boolean).join(" · ") })))) : h("p", { class: "note", text: "No teams saved." })),
    ...areas.map((a) => h("div", { class: "panel" }, h("h2", { text: a }), h("ul", { class: "list" }, b.tasks.filter((t) => t.area === a).map((t) => h("li", { class: "task" + (t.done ? " done" : "") }, h("span", { text: t.done ? "✓" : "○" }), h("span", { class: "grow", text: t.title }), t.team ? h("span", { class: "note", text: t.team }) : null))))),
    (b.guest_questions || []).length ? h("div", { class: "panel" }, h("h2", { text: "Guest questions" }), h("ul", { class: "list" }, b.guest_questions.map((q) => h("li", { style: "display:block" }, h("strong", { text: q.question }), h("p", { class: "note", text: q.answer || "No answer recorded" }))))) : null,
    (b.chat || []).length ? h("div", { class: "panel" }, h("h2", { text: "Chat log" }), h("div", { class: "msgs", style: "max-height:420px;padding:0" }, b.chat.map((m) => h("div", { class: "m" }, h("span", { class: "who", text: `${m.user_name || "Member"} · ${fmtDate(m.created_at, { month: "short", day: "numeric" })} ${fmtTime(m.created_at)}` }), m.body)))) : null,
    (b.saved || []).length ? h("div", { class: "panel" }, h("h2", { text: "Saved links and notes" }), h("ul", { class: "list" }, b.saved.map((x) => h("li", { style: "display:block" }, h("strong", { text: x.title || x.url || x.category }), x.url ? h("a", { href: x.url, target: "_blank", rel: "noopener", style: "display:block;word-break:break-all", text: x.url }) : null, x.note ? h("p", { class: "note", text: x.note }) : null)))) : null);
}

// ---------- feedback inbox (app admins) ----------
async function renderInbox() {
  if (!S.appAdmin) { app.replaceChildren(empty("Admins only", "This inbox is for the app's developers.")); return; }
  const list = await run(sb.from("feedback").select("*").order("created_at", { ascending: false }).limit(300));
  app.replaceChildren(h("div", { class: "head" }, h("h1", { text: "Feedback inbox" })),
    list.length ? h("div", { class: "stack" }, list.map((f) => {
      const rep = h("textarea", { value: f.reply || "", placeholder: "Reply to the user", "aria-label": "Reply" });
      const st = sel(["new", "seen", "planned", "done"], f.status, { "aria-label": "Status", style: "width:auto" });
      return h("form", { class: "panel f", onsubmit: async (e) => { e.preventDefault(); try { await run(sb.from("feedback").update({ reply: rep.value.trim() || null, status: st.value }).eq("id", f.id)); toast("Saved"); } catch (er) { oops(er); } } },
        h("div", { class: "spread" }, h("span", { class: "badge", text: f.kind }), h("span", { class: "note", text: `${fmtDate(f.created_at)} · ${f.page || ""}` })), h("p", { style: "white-space:pre-line", text: f.body }), rep, h("div", { class: "row" }, st, h("button", { class: "btn ghost small", type: "submit" }, "Save")));
    })) : h("p", { class: "note", text: "No feedback yet." }));
}

// ---------- help and feedback dock ----------
const HELP = [
  ["create account sign up register new user google password forgot login", "Choose Create account at the top. Use Sign up with Google, or your name, email and a password. Forgot your password? Use Forgot password on the Sign in tab. Manage everything on My account."],
  ["create group start temple centre", "Go to Home and choose Create a group. You become its admin and get an invite code to share."],
  ["join invite code member", "Sign in, then type the invite code on the Home page and press Join."],
  ["new program event festival plan create", "Open your group and choose + New program. Pick the type, date, place and expected guests; a checklist and teams are made for you."],
  ["prasadam quantity plates how much rice dal calculate", "Open the program, then Prasadam. It shows plates needed (with extra for unexpected guests) and a rice, dal and sabji guide. Add recipes to the menu to get a scaled shopping list."],
  ["sound pa speaker mic microphone stage venue hall tent chairs equipment rent rental hire deposit return", "Open the program, then Equipment. It suggests sound power, microphones, stage size, space and chairs from your headcount, and lets you track each item: ours, hired or borrowed, cost, deposit, pickup and return. Your group's own gear and usual rental suppliers live under the group's Equipment and rentals tab."],
  ["shopping list ingredients scale", "Add dishes on the program's Prasadam tab. The shopping list combines every ingredient, scaled to the plates you set."],
  ["recipe share add rate like vegan find search", "Recipes are free for everyone. Search by name or ingredient, pick a type, and tick Vegan, Ekadasi or both. Choose + Share a recipe to add your own. Others can rate, like and mark I cooked this."],
  ["change swap tweak ingredient recipe version substitute replace", "Open a recipe and choose Change ingredients. Swap one ingredient, or press Make it vegan or Make it Ekadasi, then save it as your own version. The original stays as it is, and the labels update by themselves."],
  ["egg eggless alternative substitute replacer baking cake", "Go to Recipes, then Egg alternatives. It lists what to use in place of an egg from home or the store, and which ones are vegan or suitable for Ekadasi."],
  ["ekadasi recipe fasting grain beans strict", "Go to Recipes, then Ekadasi. Strict only leaves out any food that one of our three lists leaves out. Open Why Ekadasi is kept, and how we decide, for the reasons and sources. If you are unsure, ask your temple, guru or local authority."],
  ["team leader assistant volunteer seva assign", "On the program's Teams tab, add teams, choose a leader and list assistants. Assign checklist tasks to a team."],
  ["online busy status presence hide", "Use the status menu at the top: Online, Busy (you say how many minutes until you reply), Away, or Hide my status."],
  ["chat message whatsapp log summary", "Each group and program has a chat that keeps a log. Use Summarize and suggest tasks to spot questions and to-dos, and Share on WhatsApp to send a summary."],
  ["rsvp check in door walk-in attendance maybe going", "Home shows RSVPs for each coming program. Use + Add RSVP for phone or walk-in guests, and Check-in at the door to tick people off as they arrive. Guests can answer Yes, Maybe or Can't come."],
  ["guest rsvp link faq question page share", "Make the program Public or Unlisted in Settings. The Plan tab then shows the guest page link with RSVP, a question helper and ways to give."],
  ["donate donation zelle venmo cash app qr bank give", "Group admins open the group's Donations tab to add Zelle, Venmo, Cash App, card links, checks or QR codes. Bank details can be members-only."],
  ["save link ai chatgpt bookmark smart", "Use Smart save from Home, or drag the Save to Festival Seva button to your bookmarks bar to save any page or selected AI answer."],
  ["holiday public government long weekend school vacation", "The Calendar page lists public holidays and long weekends for your country. When planning a program, Check date also tells you if the day is a holiday."],
  ["temple near nearby local find search events online ai chatgpt", "On the Calendar page, Find temples near you searches the map for Hindu temples nearby. Find events online opens web searches or any AI (ChatGPT, Claude, Perplexity, Gemini, Copilot) with your question ready; paste the answer back to save a summary."],
  ["weather date clash conflict", "When planning a program, press Check date, clashes and weather. It looks for other programs that day and shows the 16-day forecast."],
  ["find temple near me local events search ai chatgpt summarize nearby", "Open Calendar and scroll to Find temples and events near you. Search the map for temples, open event sites, or use Ask an AI; paste the answer back and press Save summary."],
  ["calendar ekadasi fasting vaishnava", "The Calendar page lists public programs and links to a location-based Vaishnava calendar, plus a fasting guide."],
  ["garland size deity flowers", "Open your group, then Garlands, for typical sizes, how to string a garland, and your saved Deity sizes."],
  ["supplier vendor contact grocery flowers rental", "Open your group, then Suppliers, to save contacts, phone numbers and order links."],
  ["archive past history old file export download load open template reuse last year", "Past programs are in each group's Archive tab (or Festival archive on Home). Download a program as a festival file, open it later with Open a festival file, or use Reuse to copy it for next year."],
  ["invite link admin co-admin add leader role google gmail login", "Group admins open the group's People tab and create an invite link for a role: member, leader or admin. People who open it sign in with Google or email and join with that role."],
  ["switch group change company temple multiple", "Use the group menu at the top of the page to switch between your groups, like switching company files."],
  ["price cost plan supporter pay stripe subscription", "Simple features are free. Supporter plans are $1.99 a month, $16.99 a year, $24.99 for 3 years or $99 for life. For large events, contact the developer from the Support page."],
];
function helpAnswer(q) {
  const qw = words(q); let best = null, score = 0;
  for (const [k, a] of HELP) { const kw = k.split(" "); const s = qw.filter((w) => kw.some((x) => x.startsWith(w.slice(0, 4)) || w.startsWith(x.slice(0, 4)))).length / Math.max(1, qw.length); if (s > score) { score = s; best = a; } }
  return score >= 0.3 ? best : null;
}
const dock = document.getElementById("dock"), fab = document.getElementById("fab");
let dockTab = "ask";
const helpLog = [{ who: "a", text: "Hare Krishna! Ask me how to do anything in Festival Seva, or send feedback to the developer." }];
function closeDock() { dock.hidden = true; fab.setAttribute("aria-expanded", "false"); fab.focus(); }
fab.onclick = () => { if (dock.hidden) { dock.hidden = false; fab.setAttribute("aria-expanded", "true"); drawDock(); } else closeDock(); };
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !dock.hidden) closeDock(); });
async function sendFeedback(kind, body) {
  if (!S.user) { toast("Please sign in to send feedback"); return false; }
  try { await run(sb.from("feedback").insert({ user_id: S.user.id, kind, body, page: location.hash || "#/" })); toast("Sent to the developer. Thank you!"); return true; } catch (e) { oops(e); return false; }
}
async function drawDock() {
  const body = h("div", { class: "dbody" });
  dock.replaceChildren(h("header", {}, h("h2", { text: "Help and feedback" }), h("button", { class: "x", "aria-label": "Close", onclick: closeDock }, "×")),
    h("div", { class: "dtabs", role: "tablist" }, [["ask", "Ask"], ["feedback", "Feedback"]].map(([k, l]) => h("button", { role: "tab", "aria-selected": dockTab === k ? "true" : "false", onclick: () => { dockTab = k; drawDock(); } }, l))), body);
  if (dockTab === "ask") {
    const draw = () => { body.replaceChildren(...helpLog.map((m) => h("div", { class: "m" + (m.who === "u" ? " me" : ""), text: m.text })), ...(helpLog.at(-1).offer ? [h("button", { class: "btn ghost small", onclick: async () => { if (await sendFeedback("Question", helpLog.at(-1).offer)) { helpLog.push({ who: "a", text: "Sent. The developer will reply in your Feedback tab." }); draw(); } } }, "Send this question to the developer")] : [])); body.scrollTop = body.scrollHeight; };
    draw();
    const ta = h("textarea", { placeholder: "How do I…", "aria-label": "Your question", rows: 1 });
    dock.append(h("form", { class: "ask", onsubmit: (e) => { e.preventDefault(); const q = ta.value.trim(); if (!q) return; ta.value = ""; helpLog.push({ who: "u", text: q }); const a = helpAnswer(q); helpLog.push(a ? { who: "a", text: a } : { who: "a", text: "I don't know that one yet.", offer: q }); draw(); } }, ta, h("button", { class: "btn blue", type: "submit" }, "Ask")));
  } else {
    const kind = sel(["Idea", "Problem", "Question", "Request for admin"], "Idea", { "aria-label": "Type" });
    const ta = h("textarea", { placeholder: "Tell us what would help, or what went wrong.", "aria-label": "Feedback" });
    body.append(h("form", { class: "f", onsubmit: async (e) => { e.preventDefault(); if (!ta.value.trim()) return; if (await sendFeedback(kind.value, ta.value.trim())) drawDock(); } }, kind, ta, h("button", { class: "btn primary", type: "submit" }, "Send to the developer")));
    if (S.user) {
      const mine = await run(sb.from("feedback").select("*").eq("user_id", S.user.id).order("created_at", { ascending: false }).limit(20)).catch(() => []);
      if (mine.length) body.append(h("h3", { text: "Your messages" }), ...mine.map((f) => h("div", { class: "card", style: "padding:10px" }, h("span", { class: "note", text: `${f.kind} · ${f.status}` }), h("p", { text: f.body }), f.reply ? h("p", { class: "info", text: "Reply: " + f.reply }) : null)));
    } else body.append(h("p", { class: "note", text: "Sign in to send feedback and see replies." }));
  }
}

// ---------- start ----------
app.addEventListener("input", () => { S.typing = true; });
// A double tap on Save or Add never saves the same thing twice.
document.addEventListener("submit", (e) => {
  const t = Date.now(), f = e.target;
  if (t - (f._sentAt || 0) < 700) { e.preventDefault(); e.stopImmediatePropagation(); return; }
  f._sentAt = t;
}, true);
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
if (location.search.includes("url=") || location.search.includes("text=")) { if (!location.hash.startsWith("#/save")) location.hash = "#/save"; }
window.addEventListener("hashchange", (e) => { S.fromList = /#\/recipes(\?|$)/.test(e.oldURL); render(); if (S.user) drawWho(); });
let lastUid = null;
if (sb) sb.auth.onAuthStateChange((evt, session) => {
  if (evt === "PASSWORD_RECOVERY") { setTimeout(() => go("#/account?reset=1"), 0); }
  setTimeout(scrubAuthFromUrl, 0);
  const uid = session?.user?.id || null;
  if (uid === lastUid) return;
  lastUid = uid;
  setTimeout(async () => { await loadMe(); drawWho(); render(); }, 0); // never await Supabase calls inside this callback
});
(async () => { try { if (sb) await sb.auth.getSession(); scrubAuthFromUrl(); await loadMe(); lastUid = S.user?.id || null; } catch (e) { console.error(e); } drawWho(); render(); logVisit(); })();
