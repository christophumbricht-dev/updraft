// CluPdraft (formerly Updraft) pilot app: Woche (proposals, approve), Medien (photos and videos), Profil (onboarding, Instagram), Zahlen; «QNH» for Christoph.
import "./style.css";
import * as realApi from "./api.js";
import { demoApi, demoState } from "./demo.js";
import { answersFrom, collect, startView, stepProblem, STEPS, tenantPatch } from "./start.js";
import { FORMAT, IG_TYPE, STATUS, change, day, duration, esc, fromLocalInput, kpis, journey, mediaProblem, setupSteps, toLocalInput, when } from "./logic.js";

const app = document.getElementById("app");
const S = {
  filter: "alle", session: null, admin: false, tenants: [], tenant: null, posts: [], media: [], urls: {},
  busy: "", msg: null, open: {}, pick: {}, stats: null, adminData: null, start: null, startSkipped: false, fresh: null,
};
let unsubscribe = null;
// demo: build with VITE_DEMO=1 (shareable link) or open with ?demo. Nothing reaches Supabase, Claude, R2 or Instagram.
const DEMO = import.meta.env.VITE_DEMO === "1" || new URLSearchParams(location.search).has("demo");
let A = realApi;
const ask = (q) => DEMO || confirm(q);
const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } } };

// ---------- small helpers ----------
const route = () => (location.hash.slice(1).split("?")[0] || "woche");
const routeParams = () => new URLSearchParams(location.hash.split("?")[1] ?? "");
let msgTimer = null;
function flash(text, kind = "ok") {
  S.msg = { text, kind }; render();
  clearTimeout(msgTimer);
  if (kind === "ok") msgTimer = setTimeout(() => { if (S.msg?.text === text) { S.msg = null; render(); } }, 4000);
}
async function guarded(label, fn) {
  S.busy = label; render();
  try { await fn(); } catch (err) { flash(err.message || String(err), "error"); } finally { S.busy = ""; render(); }
}
// writes to the same post go one after the other (a caption saved on «change» and «Freigeben» right after)
let queue = Promise.resolve();
const serial = (fn) => (queue = queue.then(fn, fn));
let ownWriteAt = 0;   // realtime echoes of our own writes are not reloaded again
const write = (fn) => serial(async () => { ownWriteAt = Date.now(); return await fn(); });

const tid = () => S.tenant?.id;
// empty a form in the page as it is now (the busy render replaced the one that was sent)
const clearForm = (kind) => { for (const el of app.querySelectorAll(`form[data-form="${kind}"] input`)) el.value = ""; };
const byId = (id) => S.media.find((m) => m.id === id);
const I = (d) => `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON = {
  woche: I('<rect x="3.5" y="5" width="17" height="15" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/>'),
  medien: I('<rect x="3.5" y="4.5" width="17" height="15" rx="3"/><circle cx="9" cy="10" r="1.8"/><path d="m20.5 16-4.5-4.5L6 19.5"/>'),
  profil: I('<circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20c1.2-3.6 4-5.3 7.5-5.3s6.3 1.7 7.5 5.3"/>'),
  zahlen: I('<path d="M5 20V11M12 20V5M19 20v-6"/>'),
  qnh: I('<path d="m6 15 6-6 6 6M6 19l6-6 6 6M6 11l6-6 6 6"/>'),
  plus: I('<path d="M12 5v14M5 12h14"/>'),
  play: I('<path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/>'),
};
const initial = (name) => esc(String(name ?? "?").trim().charAt(0).toUpperCase() || "?");
const ACCEPT = "image/*,video/mp4,video/quicktime,video/*";

// ---------- loading ----------
async function boot() {
  if (DEMO) { Object.assign(S, demoState(new URLSearchParams(location.search).get("demo") === "neu")); A = demoApi(S); render(); return; }
  if (!A.configured) { app.innerHTML = `<main class="wrap"><h1>CluPdraft</h1><p>Die App ist noch nicht eingerichtet (VITE_SUPABASE_URL fehlt).</p></main>`; return; }
  S.session = await A.session().catch(() => null);
  const h = new URLSearchParams(location.hash.slice(1));   // an old or used sign-in link comes back with #error=…
  if (h.get("error")) { S.msg = { text: /expired|invalid/i.test(h.get("error_description") ?? "") ? "Der Anmelde-Link ist abgelaufen oder schon gebraucht. Bitte unten einen neuen anfordern." : "Anmeldung fehlgeschlagen. Bitte nochmals.", kind: "error" }; history.replaceState(null, "", location.pathname + location.search); }
  A.sb.auth.onAuthStateChange((_e, s) => { const was = Boolean(S.session); S.session = s; if (Boolean(s) !== was) start(); });
  await start();
}

async function start() {
  if (!S.session) { render(); return; }
  try {
    [S.admin, S.tenants] = await Promise.all([A.isAdmin(), A.tenants()]);
    const saved = store.get("kmu-tenant");
    S.tenant = S.tenants.find((t) => t.id === saved) ?? S.tenants[0] ?? null;
    if (S.tenant) await loadTenant(true);
    else if (S.admin) location.hash = "qnh";
    await finishInstagram();
  } catch (err) { S.msg = { text: err.message, kind: "error" }; }
  render();
}

// back from Meta with a one-time code: the server connects only if this signed-in person started «Instagram verbinden»
async function finishInstagram() {
  const q = routeParams();
  if (!q.get("ig_code")) return;
  history.replaceState(null, "", location.pathname + location.search + "#profil");   // the code works once, never keep it
  try {
    const r = await A.call("instagram-finish", { state: q.get("ig_state"), code: q.get("ig_code") });
    const before = tid();
    S.tenants = await A.tenants();
    S.tenant = S.tenants.find((t) => t.id === r.tenant_id) ?? S.tenant;
    if (tid() !== before) await loadTenant(true);
    history.replaceState(null, "", `#profil?instagram=ok${r.missing?.length ? "&fehlt=" + encodeURIComponent(r.missing.join(",")) : ""}`);
  } catch (err) {
    history.replaceState(null, "", "#profil?instagram=fehler&grund=" + encodeURIComponent(err.message));
  }
}

async function loadTenant(first = false) {
  if (!S.tenant) return;
  store.set("kmu-tenant", S.tenant.id);
  const [posts, media] = await Promise.all([A.posts(tid()), A.media(tid())]);
  S.posts = posts; S.media = media;
  S.urls = await A.mediaUrls(tid(), media.filter((m) => m.status === "ready").map((m) => m.id));
  if (first) {
    if (!S.admin) A.logOpen(tid());
    unsubscribe?.();
    unsubscribe = A.onChanges(tid(), () => { if (Date.now() - ownWriteAt > 2500) refreshSoon(); });
  }
}
let refreshTimer = null;
function refreshSoon() { clearTimeout(refreshTimer); refreshTimer = setTimeout(async () => { try { await loadTenant(); render(); } catch { /* next change tries again */ } }, 800); }
// videos the gaming PC is converting: look again every 30 s while this page is open
setInterval(() => { if (S.media.some((m) => ["uploaded", "processing"].includes(m.status)) && !document.hidden && !S.busy) refreshSoon(); }, 30000);

// ---------- render without losing what the person is typing ----------
// a field is found again by data-k, or by its form and name (profile, Startfragen: selects, boxes, times)
const fieldKey = (el) => el.dataset.k
  ?? (el.name && el.form?.dataset.form ? [el.form.dataset.form, el.form.dataset.id ?? "", el.name, /checkbox|radio/.test(el.type) ? el.value : ""].join("|") : null);
const changed = (el) => /checkbox|radio/.test(el.type) ? el.checked !== el.defaultChecked
  : el.tagName === "SELECT" ? [...el.options].some((o) => o.selected !== o.defaultSelected) : el.value !== el.defaultValue;
function render() {
  // what the person typed or ticked survives a re-render (flash, realtime, 30 s poll, busy); the field in focus keeps the cursor
  const drafts = new Map();
  for (const el of app.querySelectorAll("input, textarea, select")) {
    const k = fieldKey(el);
    if (k && changed(el)) drafts.set(k, /checkbox|radio/.test(el.type) ? { checked: el.checked } : { value: el.value });
  }
  const active = document.activeElement, focus = active && app.contains(active) ? fieldKey(active) : null;
  let sel = null;
  try { sel = focus ? [active.selectionStart, active.selectionEnd] : null; } catch { /* not a text field */ }
  app.innerHTML = page();
  if (!drafts.size && !focus) return;
  for (const el of app.querySelectorAll("input, textarea, select")) {
    const k = fieldKey(el), d = k && drafts.get(k);
    if (!d) continue;
    if ("checked" in d) el.checked = d.checked; else el.value = d.value;
    // a value set from code fires no «change» when the field is left: do it ourselves, so the draft is saved
    el.addEventListener("blur", () => { if (changed(el)) el.dispatchEvent(new Event("change", { bubbles: true })); }, { once: true });
  }
  if (focus) {
    const el = [...app.querySelectorAll("input, textarea, select")].find((x) => fieldKey(x) === focus);
    if (el) { el.focus({ preventScroll: true }); try { if (sel) el.setSelectionRange(...sel); } catch { /* not a text field */ } }
  }
}

function page() {
  if (!S.session) return loginView();
  const r = route();
  const view = r === "qnh" && S.admin ? adminView()
    : !S.tenant ? `<section class="card">
        <p class="steps">Schritt 2 von 7</p><div class="bar"><span style="width:14%"></span></div>
        <h1>Willkommen bei CluPdraft</h1>
        <p class="lead">Du bist angemeldet. Jetzt legst du deinen Verein an.</p>
        <ol class="way"><li class="done"><span class="dot">✓</span><span><b>Konto erstellt</b></span></li>
          <li class="now"><span class="dot">2</span><span><b>Verein anlegen</b></span></li>
          <li class="later"><span class="dot">3</span><span><b>Verein beschreiben</b><small>7 kurze Fragen</small></span></li>
          <li class="later"><span class="dot">4</span><span><b>Fotos hochladen</b></span></li>
          <li class="later"><span class="dot">5</span><span><b>Freischaltung durch QNH</b></span></li>
          <li class="later"><span class="dot">6</span><span><b>Instagram verbinden</b></span></li>
          <li class="later"><span class="dot">7</span><span><b>Erste Vorschläge holen</b></span></li></ol>
        <form data-form="create-club"><label>Name des Vereins<input name="name" maxlength="120" required placeholder="z. B. Musikgesellschaft Beispiel"></label>
          <div class="actions"><button class="primary">Verein anlegen und weiter</button></div></form>
        <p class="hint">Ist dein Verein schon bei CluPdraft? Dann leg ihn nicht nochmals an. Schreib an hello@setqnh.ch, QNH fügt dich dort hinzu.</p>
        <button class="quiet" data-action="logout">Abmelden</button></section>`
    : !S.tenant.profile?.blocked && (r === "start" || needStart()) ? startScreen()
    : r === "medien" || r === "fotos" ? mediaView() : r === "profil" ? profileView() : r === "zahlen" ? statsView() : weekView();
  return `
    <header class="top">
      <div class="brand"><img src="./icon.svg" alt="" width="40" height="40"><div><b>CluPdraft</b><span>Social Media für Vereine</span></div></div>
      ${S.tenants.length > 1 ? `<select class="firm" data-action="switch" aria-label="Verein">${S.tenants.map((t) => `<option value="${t.id}" ${t.id === tid() ? "selected" : ""}>${esc(t.name)}</option>`).join("")}</select>`
        : S.tenant ? `<a class="avatar" href="#profil" title="${esc(S.tenant.name)}">${initial(S.tenant.name)}</a>` : ""}
    </header>
    ${DEMO ? `<div class="demo-note">Demo mit Beispieldaten. Nichts wird gespeichert oder veröffentlicht.</div>` : ""}
    ${S.msg ? `<div class="msg ${S.msg.kind}" role="status">${esc(S.msg.text)} <button class="link" data-action="dismiss">OK</button></div>` : ""}
    ${S.busy ? `<div class="busy" role="status"><span class="spin"></span>${esc(S.busy)}</div>` : ""}
    <main class="wrap ${S.busy ? "locked" : ""}">${view}</main>
    ${!S.tenant && !S.admin ? "" : `<nav class="tabs">
      ${[["woche", "Woche"], ["medien", "Medien"], ["profil", "Profil"], ["zahlen", "Zahlen"], ...(S.admin ? [["qnh", "QNH"]] : [])]
        .map(([k, l]) => `<a href="#${k}" class="${route() === k || (k === "medien" && route() === "fotos") ? "on" : ""}">${ICON[k]}<span>${l}</span></a>`).join("")}
    </nav>`}`;
}

function loginView() {
  const sent = S.loginEmail;
  return `<main class="wrap login">
    <img src="./icon.svg" alt="" width="56" height="56">
    <h1>CluPdraft</h1>
    <p class="lead">Social Media für deinen Verein: Vorschläge prüfen, freigeben, fertig.</p>
    ${!sent ? `<ol class="intro"><li>E-Mail eingeben. Neu hier? Das Konto entsteht dabei von selbst, ohne Passwort.</li>
      <li>In der Mail auf den Link tippen.</li><li>Verein anlegen, kurz beschreiben, Fotos hochladen. Die App führt dich Schritt für Schritt.</li></ol>` : ""}
    <p class="hint"><a href="?demo">Demo ansehen</a>, ohne Anmeldung.</p>
    ${S.msg ? `<div class="msg ${S.msg.kind}">${esc(S.msg.text)}</div>` : ""}
    ${!sent ? `<form data-form="login" class="card">
        <label>Deine E-Mail<input name="email" type="email" autocomplete="email" required data-k="login-email" placeholder="name@beispiel.ch"></label>
        <button class="primary" ${S.busy ? "disabled" : ""}>Anmelde-Link senden</button>
      </form>`
      : `<form data-form="code" class="card">
        <p><b>Schau jetzt in dein Postfach.</b> Wir haben an <b>${esc(sent)}</b> eine E-Mail geschickt. Tippe auf den Link darin, dann bist du angemeldet.</p>
        <p class="hint">Keine Mail nach 2 Minuten? Im Spam-Ordner nachsehen. Sonst «Andere E-Mail» und nochmals senden. Steht in der Mail ein Code, kannst du ihn auch hier eingeben.</p>
        <label>Code<input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6,10}" maxlength="10" required data-k="login-code"></label>
        <button class="primary" ${S.busy ? "disabled" : ""}>${S.busy ? "Prüfen …" : "Anmelden"}</button>
        <button type="button" class="link" data-action="login-again">Andere E-Mail</button>
      </form>`}
  </main>`;
}

// ---------- «Startfragen» on the first sign-in ----------
const startKey = () => `kmu-start-${tid()}`;
const needStart = () => !S.admin && !S.startSkipped && !S.tenant.profile?.onboarded && !String(S.tenant.profile?.angebot ?? "").trim();
function startScreen() {
  if (S.start?.tenant !== tid()) {
    let draft = null;
    try { draft = JSON.parse(store.get(startKey()) ?? "null"); } catch { /* none */ }
    S.start = { tenant: tid(), step: Math.min(draft?.step ?? 0, STEPS.length - 1), a: draft?.a ?? answersFrom(S.tenant) };
  }
  return startView(S.start.a, S.start.step, { skip: true });
}
const saveStart = () => store.set(startKey(), JSON.stringify({ step: S.start.step, a: S.start.a }));

// the way for a new club: every step visible, exactly one «Weiter» button
function journeyCard() {
  const j = journey({ tenant: S.tenant, media: S.media, posts: S.posts });
  if (j.done || S.admin) return "";
  const n = j.steps.length, at = j.steps.filter((s) => s.done).length;
  const mark = (s) => (s.state === "done" ? "✓" : s.state === "wait" ? "…" : String(j.steps.indexOf(s) + 1));
  const btn = (s) => s.action ? `<button class="primary" data-action="${s.action}">${esc(s.button)}</button>` : `<a class="button primary" href="${s.go}">${esc(s.button)}</a>`;
  const waiting = j.steps.find((s) => s.state === "wait");
  return `<section class="card journey">
    <p class="steps">Schritt ${Math.min(at + 1, n)} von ${n}</p><div class="bar"><span style="width:${Math.round((at / n) * 100)}%"></span></div>
    <h1>${j.next ? `Jetzt: ${esc(j.next.title)}` : waiting ? "Jetzt ist QNH dran" : "Fast fertig"}</h1>
    ${j.next?.text ? `<p class="lead">${esc(j.next.text)}</p>` : waiting ? `<p class="lead">${esc(waiting.text)}</p>` : ""}
    ${j.next ? `<div class="actions">${btn(j.next)}</div>` : ""}
    <ol class="way">${j.steps.map((s) => `<li class="${s.state}"><span class="dot" aria-hidden="true">${mark(s)}</span><span><b>${esc(s.title)}</b>${
      s.state === "wait" ? `<small>wartet auf QNH</small>` : s.state === "later" && s.needs?.includes("frei") && waiting ? `<small>geht nach der Freischaltung</small>` : s.state === "later" ? `<small>danach</small>` : ""}</span></li>`).join("")}</ol>
    <p class="hint">Danach schreibt CluPdraft jeden Donnerstag Vorschläge für die nächste Woche. Nichts geht raus, bevor du freigibst.</p></section>`;
}

// ---------- pictures and videos ----------
const thumbOf = (m) => S.urls[m?.id]?.thumb;
function still(m, alt = "", cls = "photo") {
  const src = thumbOf(m);
  if (!m) return `<div class="${cls} missing">Gelöscht</div>`;
  if (!src) return `<div class="${cls} missing">${m.kind === "video" ? (["uploaded", "processing"].includes(m.status) ? "Video wird vorbereitet …" : "Video gelöscht") : "Kein Bild"}</div>`;
  return `<img class="${cls}" src="${esc(src)}" alt="${esc(alt || m.note)}" loading="lazy">`;
}
function videoBox(m, cls) {
  const u = S.urls[m?.id];
  if (!u?.video) return `<div class="vwrap ${cls}">${still(m, "", "photo")}${m?.duration_s ? `<span class="badge">${duration(m.duration_s)}</span>` : ""}</div>`;
  return `<div class="vwrap ${cls}"><video class="photo" src="${esc(u.video)}" poster="${esc(u.thumb ?? "")}" controls playsinline preload="none"></video></div>`;
}
function mediaBlock(p) {
  const list = (p.media_ids ?? []).map(byId);
  if (p.format === "carousel") {
    return `<div class="strip" aria-label="Karussell mit ${list.length} Bildern">${list.map((m, i) => `<div class="slide">${still(m, p.alt_text)}<span class="badge">${i + 1}/${list.length}</span></div>`).join("")}</div>`;
  }
  if (p.format === "reel") return videoBox(list[0], "reel");
  if (p.format === "story") {
    const m = list[0];
    if (m?.kind === "video") return videoBox(m, "story");
    const src = S.urls[m?.id]?.story;
    return `<div class="vwrap story">${src ? `<img class="photo" src="${esc(src)}" alt="${esc(m.note)}" loading="lazy">` : still(m)}</div>`;
  }
  return still(list[0], p.alt_text);
}

// what can be chosen for this post's format
function choices(p) {
  return S.media.filter((m) => m.status === "ready" && (p.format === "reel" ? m.kind === "video"
    : p.format === "story" ? (m.kind === "image" || (m.duration_s ?? 0) <= 60) : m.kind === "image"));
}
function pickPanel(p) {
  const multi = p.format === "carousel";
  const chosen = S.pick[p.id] ?? p.media_ids;
  const list = choices(p);
  if (!list.length) return `<div class="panel"><p>${p.format === "reel" ? "Noch kein fertiges Video da. Unter «Medien» eines hochladen." : "Keine passenden Fotos. Unter «Medien» welche hochladen."}</p></div>`;
  return `<div class="panel"><p>${multi ? "Tippe auf 2 bis 10 Fotos, in der Reihenfolge, wie sie erscheinen sollen. Dann «Übernehmen»." : "Tippe auf ein Foto oder Video. Danach kannst du den Text dazu neu schreiben lassen."}</p>
    <div class="pick">${list.map((m) => {
      const n = chosen.indexOf(m.id);
      return `<button class="thumb ${n >= 0 ? "on" : ""}" data-action="pick" data-id="${p.id}" data-m="${m.id}">${still(m, "", "")}${m.kind === "video" ? `<span class="badge">${duration(m.duration_s)}</span>` : ""}${multi && n >= 0 ? `<span class="num">${n + 1}</span>` : ""}</button>`;
    }).join("")}</div>
    ${multi ? `<div class="actions"><button class="primary" data-action="pick-save" data-id="${p.id}">Übernehmen (${chosen.length})</button></div>` : ""}</div>`;
}

function postCard(p) {
  const open = S.open[p.id] ?? "";
  const editable = p.status === "proposed";
  const story = p.format === "story";
  const label = p.format === "carousel" ? `${FORMAT.carousel} · ${p.media_ids.length}` : FORMAT[p.format] ?? "Beitrag";
  return `<article class="post s-${p.status}" id="p-${p.id}">
    <div class="post-head"><span class="avatar sm">${initial(S.tenant?.name)}</span>
      <div class="who"><b>${esc(label)}</b><span>${esc(when(p.scheduled_at))}${S.tenant?.ig_username ? ` · @${esc(S.tenant.ig_username)}` : ""}</span></div>
      <span class="chip">${STATUS[p.status] ?? p.status}</span></div>
    ${mediaBlock(p)}
    ${story ? `<p class="hint">Stories haben keinen Text. Sie sind 24 Stunden sichtbar.</p>`
      : editable ? `<textarea data-field="caption" data-id="${p.id}" data-k="cap-${p.id}" rows="7" maxlength="2200" aria-label="Text">${esc(p.caption)}</textarea>`
      : `<p class="caption">${esc(p.caption)}</p>`}
    ${editable ? `<label class="inline">Zeitpunkt <input type="datetime-local" data-field="time" data-id="${p.id}" data-k="time-${p.id}" value="${toLocalInput(p.scheduled_at)}"></label>` : ""}
    ${p.last_error ? `<p class="err">${esc(p.last_error)}</p>` : ""}
    <div class="actions">
      ${editable ? `<button class="primary" data-action="approve" data-id="${p.id}">Freigeben</button>
        ${story ? `<button data-action="story-other" data-id="${p.id}">Anderes Bild</button>`
          : `<button data-action="toggle" data-panel="rewrite" data-id="${p.id}">Neu schreiben</button>`}
        <button data-action="toggle" data-panel="pick" data-id="${p.id}">${p.format === "carousel" ? "Fotos wählen" : p.format === "reel" ? "Video wechseln" : "Bild wechseln"}</button>
        <button class="quiet" data-action="toggle" data-panel="reject" data-id="${p.id}">Ablehnen</button>` : ""}
      ${p.status === "approved" ? `<span class="hint">Geht am ${esc(when(p.scheduled_at))} raus.</span>
        <button data-action="unapprove" data-id="${p.id}">Zurücknehmen</button>
        ${S.admin ? `<button class="quiet" data-action="publish-now" data-id="${p.id}">Jetzt veröffentlichen (QNH)</button>` : ""}` : ""}
      ${p.status === "failed" ? `<button data-action="reopen" data-id="${p.id}">Wieder aufnehmen</button>` : ""}
      ${p.status === "published" && p.permalink ? `<a class="button" href="${esc(p.permalink)}" target="_blank" rel="noopener">Auf Instagram ansehen</a>` : ""}
    </div>
    ${open === "rewrite" ? `<form class="panel" data-form="rewrite" data-id="${p.id}">
        <label>Was soll anders sein?<textarea name="feedback" rows="2" maxlength="1000" data-k="fb-${p.id}" placeholder="z. B. kürzer, mehr zum Angebot, ohne Emojis"></textarea></label>
        <div class="chips">${["kürzer", "lockerer", "sachlicher", "mehr zum Angebot", "ohne Emojis", "andere erste Zeile"].map((c) => `<button type="button" class="chip-btn" data-action="addfb" data-text="${c}">${c}</button>`).join("")}</div>
        <label class="inline"><input type="checkbox" name="new_media"> ${p.format === "reel" ? "Anderes Video nehmen" : "Andere Bilder nehmen"}</label>
        <button class="primary">Neuen Vorschlag schreiben</button>
      </form>` : ""}
    ${open === "pick" ? pickPanel(p) : ""}
    ${open === "reject" ? `<form class="panel" data-form="reject" data-id="${p.id}">
        <label>Warum nicht? (hilft für die nächsten Vorschläge)<textarea name="feedback" rows="2" maxlength="1000" data-k="rj-${p.id}"></textarea></label>
        <button>Ablehnen ohne neuen Vorschlag</button>
      </form>` : ""}
  </article>`;
}

// the coming 7 days at a glance: one mark per day, filled when a post is approved or out.
// Weeks planned further ahead (up to 8) follow as small rows, same columns as the first week (Christoph 3.12.2026).
const MAX_WEEKS = 8;
function weekHero(toCheck) {
  const dayKey = (iso) => toLocalInput(iso).slice(0, 10);
  const WD = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
  const live = S.posts.filter((p) => p.scheduled_at && p.status !== "rejected");
  const byDay = new Map();
  for (const p of live) { const k = dayKey(p.scheduled_at); byDay.set(k, [...(byDay.get(k) ?? []), p]); }
  const dayOf = (i) => {
    const key = dayKey(new Date(Date.now() + i * 86400000).toISOString());
    const list = byDay.get(key) ?? [];
    const state = list.some((p) => p.status === "failed") ? "bad" : list.some((p) => p.status === "proposed") ? "open"
      : list.some((p) => ["approved", "publishing"].includes(p.status)) ? "ok" : list.some((p) => p.status === "published") ? "out" : "none";
    const fresh = !!list.length && S.fresh && key >= S.fresh.from && key < S.fresh.to;
    return { key, fresh, label: i === 0 ? "heute" : WD[new Date(key + "T12:00:00Z").getUTCDay()], state, n: list.length, done: list.filter((p) => ["approved", "publishing", "published"].includes(p.status)).length };
  };
  const mark = (d) => (d.state === "open" ? "?" : d.state === "bad" ? "!" : d.state === "none" ? "" : "✓");
  const days = Array.from({ length: 7 }, (_, i) => dayOf(i));
  const planned = days.reduce((a, d) => a + d.done, 0);
  const weekPosts = days.reduce((a, d) => a + d.n, 0);
  // later weeks: only those with something planned, and nothing after a gap of empty weeks is lost
  const later = [];
  for (let w = 1; w < MAX_WEEKS; w++) {
    const wd = Array.from({ length: 7 }, (_, i) => dayOf(w * 7 + i));
    const n = wd.reduce((a, d) => a + d.n, 0);
    if (!n) continue;
    const open = wd.filter((d) => d.state === "open").reduce((a, d) => a + d.n, 0);
    const span = `ab ${short(wd[0].key)}`;
    later.push(`<div class="wk" aria-label="${span}: ${n} geplant, ${open} offen">
      <span class="wk-lbl">${span}</span>
      <div class="wk-days">${wd.map((d) => `<span class="m ${d.state}${d.fresh ? " new" : ""}">${mark(d)}</span>`).join("")}</div>
      <span class="wk-n">${open ? `${open} offen` : "✓"}</span></div>`);
  }
  return `<section class="hero">
    <div class="hero-top"><b class="big">${planned}</b><span class="cap">von ${weekPosts || S.tenant.posts_per_week + (S.tenant.stories_per_week ?? 0)}<br>freigegeben</span></div>
    <div class="days7">${days.map((d) => `<div class="d ${d.state}${d.fresh ? " new" : ""}"><span class="dot">${mark(d)}</span><span>${d.label}</span></div>`).join("")}</div>
    ${later.length ? `<div class="weeks"><p class="wk-head">Weitere Wochen</p>${later.join("")}</div>` : ""}
    <p class="hero-foot">${toCheck ? `${toCheck} ${toCheck === 1 ? "Vorschlag wartet" : "Vorschläge warten"} auf dich` : weekPosts || later.length ? "Alles geprüft, danke!" : "Noch nichts geplant"}</p>
  </section>`;
}
const short = (key) => `${Number(key.slice(8, 10))}.${Number(key.slice(5, 7))}.`;

// «Vorschläge für weitere 7 Tage» up to 8 weeks ahead (Christoph 3.12.2026); the server checks the same limit
function planButtons() {
  const now = Date.now();
  const planned = S.posts.filter((p) => p.scheduled_at && new Date(p.scheduled_at).getTime() > now && ["proposed", "approved", "publishing", "published"].includes(p.status));
  if (!planned.length) return `<button class="wide" data-action="generate">Vorschläge für die nächsten 7 Tage</button>`;
  const last = planned.reduce((a, p) => (p.scheduled_at > a ? p.scheduled_at : a), planned[0].scheduled_at);
  const full = new Date(last).getTime() > now + (MAX_WEEKS * 7 - 3) * 86400000;
  return `${full ? "" : `<button class="wide" data-action="generate" data-more="1">Vorschläge für weitere 7 Tage</button>`}
    <p class="hint plan-hint">Geplant bis ${esc(when(last))}. ${full ? `Mehr als ${MAX_WEEKS} Wochen im Voraus geht nicht.` : `Höchstens ${MAX_WEEKS} Wochen im Voraus.`}
      <button class="link" data-action="generate">Lücken in den nächsten 7 Tagen füllen</button></p>`;
}

// «Anlass ankündigen» (CluPdraft): the AI writes the announcement 7 days before and a story the day before
function eventCard() {
  if (S.open.event !== "open") return `<button class="wide" data-action="toggle" data-panel="open" data-id="event">${ICON.plus} Anlass ankündigen</button>`;
  const f = S.eventForm ?? {};
  const imgs = S.media.filter((m) => m.kind === "image" && m.status === "ready");
  const today = toLocalInput(new Date().toISOString()).slice(0, 10);
  return `<section class="card">
    <h2>Anlass ankündigen</h2>
    <p class="hint">Die KI schreibt die Ankündigung (7 Tage vorher) und eine Story (am Vortag). Beides kommt hier als Vorschlag. Es geht nichts raus, bevor du freigibst.</p>
    <form data-form="event">
      <label>Was findet statt?<input name="title" maxlength="120" required value="${esc(f.title ?? "")}" placeholder="z. B. Jahreskonzert"></label>
      <div class="row2"><label>Datum<input type="date" name="date" min="${today}" required value="${esc(f.date ?? "")}"></label>
        <label>Zeit <span class="opt">(freiwillig)</span><input type="time" name="time" value="${esc(f.time ?? "")}"></label></div>
      <label>Ort <span class="opt">(freiwillig)</span><input name="place" maxlength="160" value="${esc(f.place ?? "")}" placeholder="z. B. Turnhalle Dorf"></label>
      <label>Was sollten die Leute wissen? <span class="opt">(freiwillig)</span><textarea name="details" rows="4" maxlength="800" placeholder="Programm, Eintritt, Anmeldung, Festwirtschaft …">${esc(f.details ?? "")}</textarea></label>
      <p class="label">Foto für die Ankündigung</p>
      ${imgs.length ? `<div class="pick">${imgs.slice(0, 24).map((m) => `<button type="button" class="thumb ${S.eventPick === m.id ? "on" : ""}" data-action="event-pick" data-m="${m.id}" aria-pressed="${S.eventPick === m.id}">${still(m, "", "")}</button>`).join("")}</div>`
        : `<p class="err">Noch keine Fotos da. Zuerst unter <a href="#medien">Medien</a> ein paar hochladen.</p>`}
      <div class="actions"><button class="primary" ${imgs.length ? "" : "disabled"}>Ankündigung schreiben lassen</button>
        <button type="button" class="quiet" data-action="toggle" data-panel="open" data-id="event">Abbrechen</button></div>
    </form></section>`;
}

function weekView() {
  if (S.tenant.active === false && S.tenant.profile?.blocked && !S.admin) return `<section class="card"><h1>Euer Zugang ist gesperrt</h1>
    <p class="lead">QNH hat ${esc(S.tenant.name)} gesperrt. Die KI schreibt nichts, und es wird nichts gepostet.</p>
    <p>Fragen dazu an <a href="mailto:hello@setqnh.ch">hello@setqnh.ch</a>.</p></section>`;
  if (S.tenant.active === false && !S.admin) return journeyCard();
  const upcoming = S.posts.filter((p) => ["proposed", "approved", "publishing", "failed"].includes(p.status));
  const done = S.posts.filter((p) => p.status === "published").sort((a, b) => (b.published_at ?? "").localeCompare(a.published_at ?? "")).slice(0, 6);
  const toCheck = upcoming.filter((p) => p.status === "proposed").length;
  const ready = setupSteps({ tenant: S.tenant, media: S.media }).slice(0, 2).every((s) => s.done);
  const shown = S.filter === "offen" ? upcoming.filter((p) => p.status === "proposed") : upcoming;
  const way = journeyCard();
  return `${way}
    ${way && !S.posts.length ? "" : weekHero(toCheck)}
    ${S.media.length ? eventCard() : ""}
    ${ready && !way ? planButtons() : ""}
    ${upcoming.length ? `<div class="seg" role="tablist">
      <button class="${S.filter === "alle" ? "on" : ""}" data-action="filter" data-f="alle">Alle</button>
      <button class="${S.filter === "offen" ? "on" : ""}" data-action="filter" data-f="offen">Zu prüfen · ${toCheck}</button></div>` : ""}
    ${shown.map(postCard).join("") || (upcoming.length ? `<p class="lead center">Alles geprüft. Danke!</p>` : "")}
    ${done.length && S.filter === "alle" ? `<h2>Veröffentlicht</h2>${done.map(postCard).join("")}` : ""}
    ${!S.tenant.ig_user_id ? `<p class="hint">Instagram ist noch nicht verbunden: freigegebene Beiträge warten, bis die Verbindung steht (<a href="#profil">Profil</a>).</p>` : ""}
    <p class="foot">Stand ${esc(new Date().toLocaleTimeString("de-CH", { hour: "2-digit", minute: "2-digit" }))}</p>`;
}

function mediaState(m) {
  if (m.kind === "image") return m.used_count ? `${m.used_count}× vorgeschlagen` : "noch nie";
  if (m.status === "uploaded" || m.status === "processing") return "wird vorbereitet (einige Minuten)";
  if (m.status === "failed") return `<span class="err">${esc(m.error ?? "Ging nicht.")}</span>`;
  return `${duration(m.duration_s)}${m.has_audio === false ? ", ohne Ton" : ""} · ${m.used_count ? "eingeplant" : "neu"}`;
}
function mediaWay() {
  const j = journey({ tenant: S.tenant, media: S.media, posts: S.posts }), step = j.steps.find((s) => s.key === "medien");
  if (j.done || S.admin) return "";
  if (!step.done) return `<div class="msg ok">Schritt 4 von 7: ${esc(step.text)} Danach geht es unter <a href="#woche">Woche</a> weiter.</div>`;
  return `<div class="msg ok">Fotos sind genug da. <a href="#woche">Weiter zum nächsten Schritt</a></div>`;
}
function mediaView() {
  const photos = S.media.filter((m) => m.kind === "image").length, videos = S.media.length - photos;
  return `<section class="head-row"><h1>Medien</h1><p class="lead">${photos} Fotos, ${videos} Videos. Gut sind 20 bis 50 Fotos und ein paar kurze Videos: Anlässe, Training, Proben, Mitglieder, Vereinslokal.</p></section>
    ${mediaWay()}
    <section class="card">
      <label class="button primary upload">${ICON.plus} Fotos und Videos hinzufügen<input type="file" accept="${ACCEPT}" multiple data-action="upload" hidden></label>
      <p class="hint">Nur, was du verwenden darfst. Personen nur mit ihrem Einverständnis. Fotos schneiden wir für Instagram zu. Videos am besten hochkant, 10 bis 60 Sekunden; aus ihnen werden Reels und Stories.</p>
      <p class="hint"><b>Videos werden nach dem Posten gelöscht.</b> Fotos bleiben, bis du sie löschst.</p>
      ${S.tenant.active === false && !S.admin ? `<p class="hint">Bis zur Freischaltung höchstens 30 Fotos und Videos.</p>` : ""}
    </section>
    <div class="grid">${S.media.map((m) => `<figure class="ph">
      <div class="vwrap">${still(m, "", "")}${m.kind === "video" && thumbOf(m) ? `<span class="badge">${ICON.play}${duration(m.duration_s)}</span>` : ""}</div>
      <figcaption>
        <textarea data-field="note" data-id="${m.id}" data-k="note-${m.id}" rows="2" maxlength="500" aria-label="Notiz zum Foto oder Video" placeholder="Was ist zu sehen? (optional, hilft der KI)">${esc(m.note)}</textarea>
        <div class="row"><span class="hint">${mediaState(m)}</span><button class="quiet" data-action="del-media" data-id="${m.id}">Löschen</button></div>
      </figcaption></figure>`).join("")}</div>`;
}

const FIELD = (name, label, value, o = {}) => o.area
  ? `<label>${label}${o.hint ? `<small>${o.hint}</small>` : ""}<textarea name="${name}" data-k="pf-${name}" rows="${o.rows ?? 3}" maxlength="${o.max ?? 800}" ${o.req ? "required" : ""}>${esc(value)}</textarea></label>`
  : `<label>${label}${o.hint ? `<small>${o.hint}</small>` : ""}<input name="${name}" data-k="pf-${name}" value="${esc(value)}" maxlength="${o.max ?? 200}" ${o.req ? "required" : ""} ${o.type ? `type="${o.type}"` : ""}></label>`;
const SELECT = (name, label, value, opts) => `<label>${label}<select name="${name}">${opts.map((o) => `<option ${o === value ? "selected" : ""}>${o}</option>`).join("")}</select></label>`;

// connecting Instagram, one step per line (in the pilot the Meta app only lets in invited testers)
const igSteps = (t) => `<ol class="steps-list">
  <li><b>Profi-Konto:</b> In Instagram auf euer Profil, oben rechts ☰, «Kontoart und Tools», «Zu professionellem Konto wechseln». Creator oder Business, beides geht. Kostet nichts.</li>
  <li><b>Tester-Einladung annehmen:</b> Im Pilot lädt QNH euer Konto ${t.profile?.instagram ? `<b>${esc(t.profile.instagram)}</b> ` : ""}als Tester ein. Am Computer instagram.com/accounts/manage_access öffnen, Reiter «Tester-Einladungen», annehmen.${t.profile?.instagram ? "" : ` Trag dafür unten bei «Instagram-Konto» euren Namen ein.`}</li>
  <li><b>Verbinden:</b> «Instagram verbinden» tippen, bei Meta anmelden (mit Facebook oder Instagram), euer Vereinskonto wählen und alles erlauben. Eine Facebook-Seite braucht ihr nicht. Danach landest du wieder hier.</li></ol>`;
function profileView() {
  const t = S.tenant, p = t.profile ?? {};
  const q = routeParams();
  const igMsg = q.get("instagram") === "ok" ? `<div class="msg ok">Instagram ist verbunden.${q.get("fehlt") ? ` Nicht erlaubt: ${esc(q.get("fehlt"))}. Ohne Statistik-Recht bleibt «Zahlen» leer.` : ""}</div>`
    : q.get("instagram") === "fehler" ? `<div class="msg error">Instagram: ${esc(q.get("grund") ?? "Verbindung fehlgeschlagen.")}</div>` : "";
  const days = [[1, "Mo"], [2, "Di"], [3, "Mi"], [4, "Do"], [5, "Fr"], [6, "Sa"], [7, "So"]];
  return `<section class="head-row"><h1>Profil</h1><p class="lead">Daraus schreibt die KI eure Beiträge. Sie erfindet nichts dazu, darum lohnt es sich, hier genau zu sein.</p></section>
    ${S.tenant.active !== false && !S.tenant.ig_user_id && !S.admin ? `<div class="msg ok">Schritt 6 von 7: Instagram verbinden. Die Anleitung steht gleich hier.</div>` : ""}
    ${igMsg}
    <section class="card">
      <h2>Instagram</h2>
      ${t.ig_user_id
        ? `<p>Verbunden mit <b>@${esc(t.ig_username ?? "")}</b>${t.token_expires_at ? `, gültig bis ${esc(day(t.token_expires_at))}, danach neu verbinden` : ""}.</p>
           <button class="quiet" data-action="ig-disconnect">Verbindung trennen</button>`
        : t.active === false && !S.admin
          ? `<p>Das geht nach der Freischaltung durch QNH. Schritt 1 kannst du schon jetzt machen.</p>${igSteps(t)}`
          : `<p class="lead">So verbindest du euer Instagram-Konto, etwa 3 Minuten:</p>${igSteps(t)}
           <button class="primary" data-action="ig-connect">Instagram verbinden</button>
           <p class="hint">Klappt es nicht? Schreib an hello@setqnh.ch, mit dem Namen eures Instagram-Kontos.</p>`}
    </section>
    <form class="card" data-form="profile">
      <h2>Dein Verein</h2>
      <p class="hint"><a href="#start">Startfragen nochmals durchgehen</a> (ändert die Angaben hier).</p>
      ${FIELD("name", "Name des Vereins", t.name, { req: true, max: 120 })}
      ${FIELD("instagram", "Instagram-Konto", p.instagram, { hint: "z. B. @tv-beispiel. QNH braucht den Namen für die Tester-Einladung." })}
      ${FIELD("branche", "Art des Vereins", p.branche, { hint: "z. B. Turnverein, Musikgesellschaft, Fussballclub" })}
      ${FIELD("ort", "Ort", p.ort)}
      ${FIELD("angebot", "Was macht euer Verein?", p.angebot, { area: true, req: true, hint: "so, wie du es einem neuen Mitglied erzählen würdest" })}
      ${FIELD("besonders", "Was ist bei euch besonders?", p.besonders, { area: true })}
      ${FIELD("ziel", "Was soll Instagram bringen?", p.ziel, { area: true, rows: 2, hint: "eins pro Zeile, z. B. Neue Mitglieder gewinnen" })}
      ${FIELD("zielgruppe", "Für wen?", p.zielgruppe, { hint: "z. B. Familien im Dorf, neue Mitglieder, Sponsoren" })}
      ${FIELD("themen", "Themen für Beiträge", p.themen, { area: true, rows: 5, req: true, hint: "eins pro Zeile, z. B. Anlässe und Termine, Training und Proben, Blick hinter die Kulissen" })}
      ${FIELD("regelmaessig", "Was passiert regelmässig?", p.regelmaessig, { area: true, rows: 2, hint: "z. B. Training Dienstag 19:00 in der Turnhalle" })}
      ${FIELD("hashtags", "Deine Hashtags", p.hashtags, { area: true, rows: 2, hint: "z. B. #thun #turnverein" })}
      ${SELECT("anrede", "Anrede", p.anrede ?? "du", ["du", "Sie"])}
      ${SELECT("ton", "Ton", p.ton ?? "herzlich", ["herzlich", "locker", "sachlich"])}
      ${SELECT("emojis", "Emojis", p.emojis ?? "wenige", ["keine", "wenige", "gerne"])}
      ${FIELD("hinweis", "Hinweis am Schluss", p.hinweis, { hint: "z. B. «Neue Mitglieder willkommen, Infos im Link im Profil»" })}
      ${FIELD("website", "Website", p.website)}
      ${FIELD("nogos", "Nie erwähnen", p.nogos, { area: true, rows: 2, hint: "z. B. Preise, Mitbewerber, bestimmte Wörter" })}
      ${FIELD("beispiel", "Ein Beitrag, der dir gefällt (optional)", p.beispiel, { area: true, rows: 3 })}
      <h2>Rhythmus</h2>
      <fieldset class="days"><legend>An diesen Tagen</legend>${days.map(([n, l]) => `<label class="day"><input type="checkbox" name="day" value="${n}" ${t.post_days.includes(n) ? "checked" : ""}>${l}</label>`).join("")}</fieldset>
      <div class="two">
        <label>Beiträge pro Woche<small>Fotos, Karussells, Reels</small><input name="posts_per_week" type="number" min="1" max="7" value="${t.posts_per_week}"></label>
        <label>Uhrzeit<small>&nbsp;</small><input name="post_time" type="time" value="${String(t.post_time).slice(0, 5)}"></label>
        <label>Stories pro Woche<small>0 = keine</small><input name="stories_per_week" type="number" min="0" max="7" value="${t.stories_per_week ?? 2}"></label>
        <label>Uhrzeit Stories<small>&nbsp;</small><input name="story_time" type="time" value="${String(t.story_time ?? "12:00").slice(0, 5)}"></label>
      </div>
      <label class="inline"><input type="checkbox" name="ai_label" ${t.ai_label ? "checked" : ""}> Beiträge auf Instagram als «mit KI erstellt» kennzeichnen</label>
      <button class="primary">Speichern</button>
    </form>
    <section class="card"><h2>Konto</h2><p>Angemeldet als ${esc(S.session.user.email)}.</p><button class="quiet" data-action="logout">Abmelden</button></section>`;
}

function tile(label, now, before, vs = "zur Vorwoche") {
  const c = change(now, before);
  return `<div class="tile"><span class="label">${label}</span><b>${typeof now === "number" ? now.toLocaleString("de-CH") : "–"}</b>
    <span class="delta ${c === null ? "" : c >= 0 ? "up" : "down"}">${c === null ? "kein Vergleich" : `${c >= 0 ? "+" : ""}${c} % ${vs}`}</span></div>`;
}
const failedCard = (title, text, action) => `<section class="card"><h1>${title}</h1><p class="err">${esc(text)}</p><button data-action="${action}">Nochmals versuchen</button></section>`;
function statsView() {
  if (!S.tenant.ig_user_id) return `<section class="card"><h1>Zahlen</h1><p>Zuerst <a href="#profil">Instagram verbinden</a>.</p></section>`;
  const st = S.stats?.tenant === tid() ? S.stats : null;
  if (st?.error) return failedCard("Zahlen", st.error, "reload-stats");
  if (!st?.data) { if (!st) setTimeout(loadStats, 0); return `<section class="card"><h1>Zahlen</h1><p>Wird geladen …</p></section>`; }
  const s = st.data;
  const P = Object.fromEntries(s.periods.map((p) => [p.key, p.metrics]));
  return `<section class="head-row"><h1>Zahlen</h1><p class="lead">Letzte 7 Tage gegen die 7 Tage davor. @${esc(s.username)}, ${Number(s.followers ?? 0).toLocaleString("de-CH")} Follower.</p>
      <button data-action="reload-stats">Neu laden</button></section>
    <div class="tiles">
      ${tile("Reichweite", P.last7?.reach, P.prev7?.reach)}
      ${tile("Aufrufe", P.last7?.views, P.prev7?.views)}
      ${tile("Interaktionen", P.last7?.total_interactions, P.prev7?.total_interactions)}
      ${tile("Aktive Konten", P.last7?.accounts_engaged, P.prev7?.accounts_engaged)}
    </div>
    <p class="hint">Reichweite: wie viele verschiedene Konten deine Inhalte gesehen haben. Interaktionen: Likes, Kommentare, Speichern, Teilen.</p>
    <h2>4 Wochen</h2>
    <div class="tiles small">
      ${tile("Reichweite", P.last28?.reach, P.prev28?.reach, "zu den 4 Wochen davor")}
      ${tile("Interaktionen", P.last28?.total_interactions, P.prev28?.total_interactions, "zu den 4 Wochen davor")}
    </div>
    <h2>Beiträge der letzten 4 Wochen</h2>
    <table class="list"><thead><tr><th>Beitrag</th><th>Reichw.</th><th>Likes</th><th>Komm.</th><th>Gesp.</th></tr></thead><tbody>
    ${s.media.map((m) => `<tr><td><a href="${esc(m.permalink)}" target="_blank" rel="noopener">${esc(when(m.timestamp))}</a> <small class="tag">${esc(IG_TYPE[m.type] ?? "")}</small><br><small>${esc(m.caption.split("\n")[0].slice(0, 60))}</small></td>
      <td>${m.metrics.reach ?? "–"}</td><td>${m.metrics.likes ?? "–"}</td><td>${m.metrics.comments ?? "–"}</td><td>${m.metrics.saved ?? "–"}</td></tr>`).join("") || `<tr><td colspan="5">Keine Beiträge in den letzten 4 Wochen.</td></tr>`}
    </tbody></table>`;
}
async function loadStats() {
  const t = tid();
  if (S.stats?.tenant === t) return;
  S.stats = { tenant: t };   // loading: no second request, no loop on errors
  render();
  try { S.stats = { tenant: t, data: await A.call("stats", { tenant_id: t }) }; }
  catch (err) { S.stats = { tenant: t, error: err.message || String(err) }; }
  render();
}

// self-made clubs wait here until Christoph approves them (29.12.2026)
function pendingCard(d) {
  const wait = d.list.filter(({ t }) => t.active === false && !t.profile?.blocked);
  const blocked = d.list.filter(({ t }) => t.active === false && t.profile?.blocked);
  const blockedCard = blocked.length ? `<section class="card"><h2>Gesperrt · ${blocked.length}</h2>${blocked.map(({ t }) => `<div class="pending"><b>${esc(t.name)}</b>
      <span class="hint">${esc((d.emails[t.id] ?? []).join(", ") || "keine Person")}</span>
      <div class="actions"><button class="quiet" data-action="set-active" data-id="${t.id}" data-on="1">Wieder freischalten</button></div></div>`).join("")}</section>` : "";
  if (!wait.length) return `<section class="card"><h2>Neue Vereine</h2><p class="hint">Niemand wartet auf eine Freischaltung.</p></section>${blockedCard}`;
  return `<section class="card"><h2>Warten auf Freischaltung · ${wait.length}</h2>
    ${wait.map(({ t }) => `<div class="pending">
      <b>${esc(t.name)}</b>
      <span class="hint">${esc((d.emails[t.id] ?? []).join(", ") || "keine Person")} · angemeldet ${esc(when(t.created_at))}</span>
      ${t.profile?.angebot ? `<p>${esc(String(t.profile.angebot).slice(0, 300))}</p>` : `<p class="hint">Hat den Verein noch nicht beschrieben.</p>`}
      ${t.profile?.ort ? `<span class="hint">Ort: ${esc(t.profile.ort)}</span>` : ""}
      <span class="hint">Instagram: ${t.profile?.instagram ? esc(t.profile.instagram) : "noch nicht angegeben"}</span>
      <div class="actions"><button class="primary" data-action="set-active" data-id="${t.id}" data-on="1">Freischalten</button>
        <button class="quiet" data-action="open-tenant" data-id="${t.id}">Ansehen</button></div></div>`).join("")}
    <p class="hint">Freigeschaltete Vereine können die KI nutzen und Instagram verbinden. Für Instagram brauchen sie bis zur Meta-Prüfung die Tester-Rolle in der Meta-App.</p></section>${blockedCard}`;
}

function adminView() {
  const d = S.adminData;
  if (d?.error) return failedCard("QNH", d.error, "reload-admin");
  if (!d?.list) { if (!d) setTimeout(loadAdmin, 0); return `<section class="card"><h1>QNH</h1><p>Wird geladen …</p></section>`; }
  return `<section class="head-row"><h1>QNH: Pilot</h1><p class="lead">Nur für dich sichtbar. Kennzahlen seit Start jeder Firma.</p><p class="hint">Angemeldet als ${esc(S.session.user.email)}. <button class="quiet" data-action="logout">Abmelden</button></p></section>
    ${pendingCard(d)}
    ${usageCard(d.usage)}
    ${d.list.filter(({ t }) => t.active !== false).map(({ t, k, waiting }) => `<section class="card">
      <h2>${esc(t.name)} ${t.ig_user_id ? `<small>@${esc(t.ig_username ?? "")}</small>` : `<small class="err">Instagram fehlt</small>`}</h2>
      <div class="tiles small">
        <div class="tile"><span class="label">Freigabequote</span><b>${k.approvalRate ?? "–"} %</b><span class="delta">Ziel 70 %</span></div>
        <div class="tile"><span class="label">Unverändert frei</span><b>${k.asIsRate ?? "–"} %</b><span class="delta">${k.approvedAsIs} von ${k.approved}</span></div>
        <div class="tile"><span class="label">Zeit pro Woche</span><b>${k.minutesPerWeek} Min.</b><span class="delta">Ziel ≤ 15</span></div>
        <div class="tile"><span class="label">Veröffentlicht</span><b>${k.published}</b><span class="delta">${k.onTime} pünktlich, ${k.failed} Fehler</span></div>
        <div class="tile"><span class="label">Neu geschrieben</span><b>${k.rewrites}</b><span class="delta">${k.edited} von Hand geändert, ${k.rejected} abgelehnt</span></div>
        <div class="tile"><span class="label">KI-Kosten</span><b>${k.costUsd.toFixed(2)} $</b><span class="delta">${k.proposals} Vorschläge</span></div>
      </div>
      ${waiting ? `<p class="hint">${waiting} ${waiting === 1 ? "Video wartet" : "Videos warten"} auf den Gaming-PC.</p>` : ""}
      <p class="hint">${esc((d.emails[t.id] ?? []).join(", "))}</p>
      <div class="actions"><button data-action="open-tenant" data-id="${t.id}">Öffnen</button>
        <button class="quiet" data-action="set-active" data-id="${t.id}" data-on="0">Sperren</button></div>
      <form class="panel" data-form="add-member" data-id="${t.id}"><label>Weitere Person (E-Mail)<input name="email" type="email" required data-k="am-${t.id}"></label><button>Hinzufügen</button></form>
    </section>`).join("")}
    <form class="card" data-form="invite">
      <h2>Neuer Verein</h2>
      <label>Name des Vereins<input name="name" required maxlength="120" data-k="inv-name"></label>
      <label>E-Mail der Inhaberin oder des Inhabers<input name="email" type="email" required data-k="inv-email"></label>
      <button class="primary">Anlegen</button>
      <p class="hint">Danach meldet sich die Person hier mit dieser E-Mail an. Für Instagram trägst du sie zuerst in der Meta-App als Tester ein (docs/einrichten.md).</p>
    </form>`;
}
// QNH Core in the free plan: yellow from 70 %, red from 85 % (the whole project, cockpit included)
const SIZE = (n, key) => key === "users" ? Number(n).toLocaleString("de-CH") : n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(2)} GB` : `${Math.round(n / 1024 ** 2)} MB`;
function usageCard(u) {
  if (!u) return "";
  if (u.error) return `<section class="card"><h2>Supabase</h2><p class="err">${esc(u.error)}</p></section>`;
  const note = { ok: "Alles im grünen Bereich.", gelb: "Gelb: über 70 %. Bald aufräumen oder über den Pro-Plan nachdenken.", rot: "Rot: über 85 %. Jetzt handeln, sonst bremst Supabase das Projekt." }[u.level];
  return `<section class="card usage ${u.level}"><h2>Supabase (Gratis-Plan)</h2>
    ${u.meters.map((m) => `<div class="meter ${m.level}"><div class="row"><span>${esc(m.label)}</span><span>${SIZE(m.used, m.key)} von ${SIZE(m.limit, m.key)} · ${m.pct} %</span></div>
      <div class="bar"><i style="width:${Math.min(100, m.pct)}%"></i></div></div>`).join("")}
    <p class="hint">${note} Ganz QNH Core zählt, auch das Cockpit. Datenverkehr und Funktionsaufrufe stehen nur im Supabase-Dashboard unter «Usage».</p></section>`;
}
async function loadAdmin() {
  if (S.adminData) return;
  S.adminData = { loading: true };
  render();
  try {
    const [list, usage, clubs] = await Promise.all([A.tenants(), A.call("supabase-usage").catch((err) => ({ error: err.message })), A.call("clubs").catch(() => ({ emails: {} }))]);
    S.adminData = { usage, emails: clubs.emails ?? {}, list: await Promise.all(list.map(async (t) => {
      const [posts, activity, usage, media] = await Promise.all([A.allPosts(t.id), A.activity(t.id), A.usage(t.id), A.media(t.id)]);
      return {
        t, waiting: media.filter((m) => ["uploaded", "processing"].includes(m.status)).length,
        k: kpis({ posts, activity: activity.filter((a) => a.kind !== "connect"), usage, since: t.created_at }),
      };
    })) };
  } catch (err) { S.adminData = { error: err.message || String(err) }; }
  render();
}

// ---------- events ----------
const SAFE = new Set(["dismiss", "filter", "toggle", "addfb", "login-again"]);   // allowed while something runs
app.addEventListener("click", async (e) => {
  const el = e.target.closest("[data-action]");
  if (!el || el.tagName === "INPUT" || el.tagName === "SELECT") return;
  const a = el.dataset.action, id = el.dataset.id;
  if (S.busy && !SAFE.has(a)) return;   // one thing at a time: no double taps
  const post = S.posts.find((p) => p.id === id);
  switch (a) {
    case "dismiss": S.msg = null; render(); break;
    case "filter": S.filter = el.dataset.f; render(); break;
    case "login-again": S.loginEmail = null; render(); break;
    case "logout": await guarded("Abmelden …", async () => {
      await A.signOut();
      unsubscribe?.(); unsubscribe = null;
      Object.assign(S, { tenant: null, tenants: [], posts: [], media: [], urls: {}, stats: null, adminData: null, admin: false, loginEmail: null, start: null });
      history.replaceState(null, "", location.pathname + location.search);
    }); break;
    case "toggle": S.open[id] = S.open[id] === el.dataset.panel ? "" : el.dataset.panel; delete S.pick[id]; render(); break;
    case "addfb": { const ta = el.closest("form").querySelector("textarea"); ta.value = ta.value ? `${ta.value}, ${el.dataset.text}` : el.dataset.text; break; }
    case "approve": await guarded("Freigeben …", () => write(async () => {
      const card = document.getElementById(`p-${id}`);
      const caption = card.querySelector('[data-field="caption"]')?.value ?? post.caption;
      const at = fromLocalInput(card.querySelector('[data-field="time"]')?.value) ?? post.scheduled_at;
      const patch = { status: "approved" };
      if (caption !== post.caption) patch.caption = caption;
      if (at && new Date(at).getTime() !== new Date(post.scheduled_at).getTime()) patch.scheduled_at = at;
      Object.assign(post, await A.updatePost(id, patch));
      flash(`Freigegeben für ${when(post.scheduled_at)}.`);
    })); break;
    case "unapprove": await guarded("Zurücknehmen …", () => write(async () => { Object.assign(post, await A.updatePost(id, { status: "proposed" })); })); break;
    case "reopen": await guarded("Wieder aufnehmen …", () => write(async () => { Object.assign(post, await A.updatePost(id, { status: "proposed" })); })); break;
    case "pick": {
      const m = el.dataset.m;
      if (post.format === "carousel") {
        const cur = [...(S.pick[id] ?? post.media_ids)];
        const i = cur.indexOf(m);
        if (i >= 0) cur.splice(i, 1); else if (cur.length < 10) cur.push(m);
        S.pick[id] = cur; render(); break;
      }
      await savePick(post, [m]); break;
    }
    case "event-pick": S.eventForm = Object.fromEntries(new FormData(el.closest("form"))); S.eventPick = el.dataset.m; render(); break;
    case "pick-save": await savePick(post, S.pick[id] ?? post.media_ids); break;
    case "story-other": await guarded("Anderes Bild …", async () => {
      await A.call("rewrite", { post_id: id, feedback: "", new_media: true });
      await loadTenant();
    }); break;
    case "publish-now": await guarded("Wird veröffentlicht (bei Videos bis 2 Minuten) …", async () => {
      const r = await A.call("publish-now", { post_id: id });
      await loadTenant();
      const res = r.results?.[0];
      if (!res) throw new Error("Nichts veröffentlicht (Instagram nicht verbunden oder schon unterwegs).");
      const text = { published: "Veröffentlicht.", processing: "Instagram verarbeitet das Video noch. Geht in den nächsten 10 Minuten automatisch raus.", waiting: "Tageslimit von Instagram erreicht. Geht später raus." }[res.status];
      flash(text ?? (res.error || "Nicht veröffentlicht. Bitte später nochmals."), text ? "ok" : "error");
    }); break;
    case "generate": await guarded("Die KI schreibt Vorschläge (je etwa 20 Sekunden) …", async () => {
      // «weitere 7 Tage»: the server picks the week after the last planned post; the next calls stay in that week (from)
      let made = 0, from = null, range = null, stop = "";
      try {
        for (let i = 0; i < 10; i++) {
          const r = await A.call("generate", { tenant_id: tid(), more: el.dataset.more === "1" && !from, from });
          from = r.from; range = r;
          made += r.created;
          if (r.created) { await loadTenant(); S.busy = `${made} fertig${r.remaining ? `, noch ${r.remaining} …` : ""}`; render(); }
          if (!r.remaining || !r.created) break;
        }
      } catch (err) { if (!made) throw err; stop = ` ${err.message}`; }
      const span = range ? ` (${day(range.from)} bis ${day(new Date(new Date(range.to).getTime() - 1).toISOString())})` : "";
      const atEnd = range && new Date(range.to).getTime() >= Date.now() + (MAX_WEEKS * 7 - 1) * 86400000;
      if (made && range) S.fresh = { from: toLocalInput(range.from).slice(0, 10), to: toLocalInput(range.to).slice(0, 10) };
      if (made) flash(`${made === 1 ? "1 neuer Vorschlag" : `${made} neue Vorschläge`}${span}.${stop}`, stop ? "error" : "ok");
      else flash(atEnd ? `Bis ${MAX_WEEKS} Wochen im Voraus ist alles geplant.` : `In diesen 7 Tagen${span} ist schon alles geplant. Mehr pro Woche? Unter «Profil» die Anzahl erhöhen.`);
    }); break;
    case "del-media": {
      const m = byId(id);
      if (!ask(m?.kind === "video" ? "Video löschen?" : "Foto löschen? Offene Vorschläge damit werden abgelehnt.")) break;
      await guarded("Löschen …", async () => { await A.deleteMedia(tid(), id); await loadTenant(); });
      break;
    }
    case "ig-connect": await guarded("Weiter zu Instagram …", async () => { location.href = (await A.call("instagram-url", { tenant_id: tid() })).url; }); break;
    case "ig-disconnect": if (ask("Verbindung zu Instagram trennen? Freigegebene Beiträge gehen dann nicht raus.")) await guarded("Trennen …", async () => {
      await A.call("instagram-disconnect", { tenant_id: tid() });
      S.tenants = await A.tenants(); S.tenant = S.tenants.find((t) => t.id === tid()) ?? S.tenant;
      history.replaceState(null, "", "#profil");   // no old «Instagram ist verbunden» message
    }); break;
    case "start-back": {
      S.start.a = collect(el.closest("form"), S.start.a);
      S.start.step = Math.max(0, S.start.step - 1); saveStart(); render(); window.scrollTo(0, 0); break;
    }
    case "start-skip": S.startSkipped = true; location.hash = "woche"; render(); break;
    case "reload-stats": S.stats = null; render(); break;
    case "set-active": {
      const on = el.dataset.on === "1", t = S.adminData?.list?.find((x) => x.t.id === id)?.t;
      if (!on && !ask(`${t?.name ?? "Diesen Verein"} sperren? Dann schreibt die KI nichts mehr und es wird nichts mehr gepostet.`)) break;
      await guarded(on ? "Freischalten …" : "Sperren …", async () => {
        await A.call("set-active", { tenant_id: id, active: on });
        S.adminData = null; await loadAdmin();
        flash(on ? `${t?.name ?? "Verein"} ist freigeschaltet. Gib der Person Bescheid.` : `${t?.name ?? "Verein"} ist gesperrt.`);
      });
      break;
    }
    case "reload-admin": S.adminData = null; render(); break;
    case "open-tenant": await guarded("Laden …", async () => {
      S.tenant = S.tenants.find((t) => t.id === id) ?? (await A.tenants()).find((t) => t.id === id); S.stats = null;
      await loadTenant(true);
    }); location.hash = "woche"; break;
  }
});

async function savePick(post, ids) {
  const problem = mediaProblem(post.format, ids.map(byId).filter(Boolean));
  if (problem) { flash(problem, "error"); return; }
  await guarded("Wechseln …", () => write(async () => {
    Object.assign(post, await A.updatePost(post.id, { media_ids: ids }));
    delete S.pick[post.id];
    S.open[post.id] = post.format === "story" ? "" : "rewrite";
    flash(post.format === "story" ? "Gewechselt." : "Gewechselt. Soll die KI den Text dazu neu schreiben? Dann unten «Neuen Vorschlag schreiben».");
  }));
}

app.addEventListener("change", async (e) => {
  const el = e.target;
  if (S.busy && (el.dataset.action === "switch" || el.dataset.action === "upload")) {
    if (el.dataset.action === "switch") el.value = tid(); else el.value = "";
    flash("Bitte warten, bis das Laufende fertig ist.", "error");
    return;
  }
  if (el.dataset.action === "switch") { S.tenant = S.tenants.find((t) => t.id === el.value); S.stats = null; await guarded("Laden …", () => loadTenant(true)); return; }
  if (el.dataset.action === "upload") {
    const files = [...el.files];
    el.value = "";
    if (!files.length) return;
    await guarded(`${files.length === 1 ? "1 Datei" : `${files.length} Dateien`} hochladen …`, async () => {
      const r = await A.upload(tid(), files, (n, total) => { S.busy = `${n} von ${total} hochgeladen …`; render(); });
      await loadTenant();
      const vids = files.filter((f) => f.type.startsWith("video/")).length;
      const note = vids ? " Videos werden jetzt vorbereitet, das dauert ein paar Minuten." : "";
      if (r.errors.length) flash(`${r.ok} hochgeladen. ${r.errors.join(" ")}`, "error"); else flash(`${r.ok} hochgeladen.${note}`);
    });
    if (route() !== "medien") location.hash = "medien";
    return;
  }
  const id = el.dataset.id;
  if (el.dataset.field === "note") {
    write(async () => { await A.updateMedia(id, { note: el.value }); const m = byId(id); if (m) m.note = el.value; el.defaultValue = el.value; }).catch((err) => flash(err.message, "error"));
    return;
  }
  if (el.dataset.field === "caption") {
    write(async () => {
      const p = S.posts.find((x) => x.id === id);
      if (p?.status !== "proposed" || p.caption === el.value) return;
      Object.assign(p, await A.updatePost(id, { caption: el.value }));
      el.defaultValue = el.value;
    }).catch((err) => flash(err.message, "error"));
    return;
  }
  if (el.dataset.field === "time") {
    const at = fromLocalInput(el.value);
    if (!at) return;
    write(async () => {
      const p = S.posts.find((x) => x.id === id);
      if (p?.status !== "proposed") return;
      Object.assign(p, await A.updatePost(id, { scheduled_at: at }));
      el.defaultValue = el.value;
      flash(`Neu: ${when(at)}`);
    }).catch((err) => flash(err.message, "error"));
  }
});

app.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (S.busy) return;
  const f = e.target, kind = f.dataset.form, id = f.dataset.id;
  const v = Object.fromEntries(new FormData(f));
  if (kind === "login") return guarded("Senden …", async () => { await A.sendLink(v.email.trim()); S.loginEmail = v.email.trim(); S.msg = null; });
  if (kind === "code") return guarded("Anmelden …", async () => { await A.verifyCode(S.loginEmail, String(v.code).trim()); });
  if (kind === "start") {
    S.start.a = collect(f, S.start.a);
    saveStart();
    const problem = stepProblem(S.start.step, S.start.a);
    if (problem) { flash(problem, "error"); return; }
    if (S.start.step < STEPS.length - 1) { S.start.step++; saveStart(); S.msg = null; render(); window.scrollTo(0, 0); return; }
    return guarded("Speichern …", async () => {
      S.tenant = await A.updateTenant(tid(), tenantPatch(S.tenant, S.start.a));
      S.tenants = S.tenants.map((t) => (t.id === S.tenant.id ? S.tenant : t));
      try { localStorage.removeItem(startKey()); } catch { /* private mode */ }
      S.start = null;
      location.hash = "woche";
      flash("Danke, der Verein ist beschrieben. Nächster Schritt: Fotos hochladen.");
    });
  }
  if (kind === "create-club") return guarded("Verein anlegen …", async () => {
    const r = await A.call("create-club", { name: String(v.name ?? "") });
    S.tenants = await A.tenants();
    S.tenant = S.tenants.find((t) => t.id === r.tenant_id) ?? S.tenants[0] ?? null;
    if (S.tenant) await loadTenant(true);
    location.hash = "start";
  });
  if (kind === "event") {
    S.eventForm = v;
    if (!S.eventPick) { flash("Bitte noch ein Foto für die Ankündigung antippen.", "error"); return; }
    return guarded("Die KI schreibt die Ankündigung (etwa 20 Sekunden) …", async () => {
      const r = await serial(() => A.call("event", { tenant_id: tid(), event: { ...v, media_id: S.eventPick } }));
      S.open.event = ""; S.eventForm = null; S.eventPick = null;
      await loadTenant();
      flash(`Geplant: Ankündigung ${when(r.announce_at)}${r.story_at ? `, Story ${when(r.story_at)}` : ""}. Bitte unten prüfen und freigeben.`);
    });
  }
  if (kind === "rewrite") return guarded("Die KI schreibt neu (etwa 20 Sekunden) …", async () => {
    await serial(() => A.call("rewrite", { post_id: id, feedback: String(v.feedback ?? ""), new_media: v.new_media === "on" }));
    S.open[id] = "";
    await loadTenant();
    flash("Neuer Vorschlag ist da.");
  });
  if (kind === "reject") return guarded("Ablehnen …", () => write(async () => {
    await A.updatePost(id, { status: "rejected", feedback: String(v.feedback ?? "") });
    S.open[id] = ""; S.posts = S.posts.filter((p) => p.id !== id);
  }));
  if (kind === "profile") return guarded("Speichern …", async () => {
    const days = new FormData(f).getAll("day").map(Number);
    if (!days.length) throw new Error("Bitte mindestens einen Tag wählen.");
    const keys = ["instagram", "branche", "ort", "angebot", "besonders", "ziel", "zielgruppe", "regelmaessig", "themen", "hashtags", "anrede", "ton", "emojis", "hinweis", "website", "nogos", "beispiel"];
    const profile = { ...(S.tenant.profile ?? {}), ...Object.fromEntries(keys.map((k) => [k, String(v[k] ?? "").trim()])) };
    const clamp = (x, lo, hi, d) => Math.min(hi, Math.max(lo, Number.isFinite(Number(x)) && x !== "" ? Number(x) : d));
    S.tenant = await A.updateTenant(tid(), {
      name: String(v.name).trim(), profile, posts_per_week: clamp(v.posts_per_week, 1, 7, 3), stories_per_week: clamp(v.stories_per_week, 0, 7, 2),
      post_days: days, post_time: v.post_time || "18:00", story_time: v.story_time || "12:00", ai_label: v.ai_label === "on",
    });
    S.tenants = S.tenants.map((t) => (t.id === S.tenant.id ? S.tenant : t));
    for (const el of f.querySelectorAll("[data-k]")) el.defaultValue = el.value;
    flash("Gespeichert.");
  });
  if (kind === "invite") return guarded("Anlegen …", async () => {
    await A.call("invite", { name: v.name, email: v.email });
    S.tenants = await A.tenants(); S.adminData = null;
    if (!S.tenant) { S.tenant = S.tenants[0] ?? null; if (S.tenant) await loadTenant(true); }   // first company: open it right away
    clearForm("invite");
    flash(`«${v.name}» angelegt. ${v.email} kann sich jetzt anmelden.`);
  });
  if (kind === "add-member") return guarded("Hinzufügen …", async () => { await A.call("add-member", { tenant_id: id, email: v.email }); clearForm("add-member"); flash(`${v.email} hinzugefügt.`); });
});

window.addEventListener("hashchange", () => {
  if (route() === "qnh") S.adminData = null;
  if (route() === "start" && S.start && !store.get(startKey())) S.start = null;   // opened again: start from the saved profile
  render(); window.scrollTo(0, 0);
});
boot();
