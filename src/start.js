// «Startfragen»: opens on the first sign-in (Christoph 3.12.2026). One small screen per topic, about 5 minutes.
// The answers fill the profile and the rhythm; the AI writes from them. Draft kept in the browser until «Fertig».
import { esc } from "./logic.js";

const ZIELE = ["Mehr Besucher an unseren Anlässen", "Neue Mitglieder gewinnen", "Im Dorf bekannter werden", "Mitglieder auf dem Laufenden halten", "Sponsoren und Gönner zeigen", "Helferinnen und Helfer finden"];
const THEMEN = ["Anlässe und Termine", "Training und Proben", "Blick hinter die Kulissen", "Mitglieder und Vorstand", "Erfolge und Rückblicke", "Nachwuchs und Jugend (ohne Namen von Kindern)", "Sponsoren und Dank", "Ort und Umgebung", "Geschichte des Vereins"];
const DAYS = [[1, "Mo"], [2, "Di"], [3, "Mi"], [4, "Do"], [5, "Fr"], [6, "Sa"], [7, "So"]];

const lines = (v) => String(v ?? "").split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
const list = (v) => (Array.isArray(v) ? v : v ? [v] : []);

// tenant → answers (when the questions are opened again later)
export function answersFrom(t) {
  const p = t.profile ?? {};
  const themen = lines(p.themen);
  const ziele = lines(p.ziel);
  return {
    name: t.name ?? "", instagram: p.instagram ?? "", branche: p.branche ?? "", ort: p.ort ?? "", angebot: p.angebot ?? "", besonders: p.besonders ?? "",
    ziel: ziele.filter((z) => ZIELE.includes(z)), ziel_eigen: ziele.filter((z) => !ZIELE.includes(z)).join("\n"), zielgruppe: p.zielgruppe ?? "",
    themen: themen.filter((x) => THEMEN.includes(x)), themen_eigen: themen.filter((x) => !THEMEN.includes(x)).join("\n"), regelmaessig: p.regelmaessig ?? "",
    anrede: p.anrede ?? "du", ton: p.ton ?? "herzlich", emojis: p.emojis ?? "wenige", beispiel: p.beispiel ?? "",
    posts_per_week: String(t.posts_per_week ?? 3), day: (t.post_days ?? [2, 4, 6]).map(String), post_time: String(t.post_time ?? "18:00").slice(0, 5),
    stories_per_week: String(t.stories_per_week ?? 2), story_time: String(t.story_time ?? "12:00").slice(0, 5),
    hashtags: p.hashtags ?? "", hinweis: p.hinweis ?? "", website: p.website ?? "", nogos: p.nogos ?? "", ai_label: t.ai_label ? "on" : "",
  };
}

// one screen's form → answers (checkbox groups become lists; an unticked group becomes empty)
export function collect(form, answers) {
  const fd = new FormData(form);
  const out = { ...answers };
  for (const el of form.elements) {
    if (!el.name) continue;
    if (el.type === "checkbox" && form.querySelectorAll(`[name="${el.name}"]`).length > 1) out[el.name] = fd.getAll(el.name);
    else if (el.type === "checkbox") out[el.name] = el.checked ? "on" : "";
    else if (el.type === "radio") out[el.name] = fd.get(el.name) ?? out[el.name];
    else out[el.name] = String(fd.get(el.name) ?? "").trim();
  }
  return out;
}

const clamp = (x, lo, hi, d) => { const n = Number(x); return Number.isFinite(n) && x !== "" ? Math.min(hi, Math.max(lo, Math.round(n))) : d; };

// answers → update of kmu_tenants (only columns the customer may change)
export function tenantPatch(t, a) {
  const days = list(a.day).map(Number).filter((d) => d >= 1 && d <= 7);
  return {
    name: a.name || t.name,
    profile: {
      ...(t.profile ?? {}),
      instagram: a.instagram, branche: a.branche, ort: a.ort, angebot: a.angebot, besonders: a.besonders,
      ziel: [...list(a.ziel), ...lines(a.ziel_eigen)].join("\n"), zielgruppe: a.zielgruppe,
      themen: [...list(a.themen), ...lines(a.themen_eigen)].join("\n"), regelmaessig: a.regelmaessig,
      anrede: a.anrede, ton: a.ton, emojis: a.emojis, beispiel: a.beispiel,
      hashtags: a.hashtags, hinweis: a.hinweis, website: a.website, nogos: a.nogos, onboarded: true,
    },
    posts_per_week: clamp(a.posts_per_week, 1, 7, 3), stories_per_week: clamp(a.stories_per_week, 0, 7, 2),
    post_days: days.length ? [...new Set(days)].sort() : [2, 4, 6], post_time: a.post_time || "18:00", story_time: a.story_time || "12:00",
    ai_label: a.ai_label === "on",
  };
}

// what must be there before going on (null = fine)
export function stepProblem(step, a) {
  if (step === 0 && !a.name) return "Bitte den Namen des Vereins angeben.";
  if (step === 1 && !a.angebot) return "Bitte kurz sagen, was euer Verein macht.";
  if (step === 3 && !list(a.themen).length && !lines(a.themen_eigen).length) return "Bitte mindestens ein Thema wählen oder selbst schreiben.";
  if (step === 5 && !list(a.day).length) return "Bitte mindestens einen Tag wählen.";
  return null;
}

// ---------- screens ----------
const input = (name, label, a, o = {}) => `<label>${label}${o.hint ? `<small>${o.hint}</small>` : ""}<input name="${name}" data-k="st-${name}" value="${esc(a[name])}" maxlength="${o.max ?? 200}" ${o.type ? `type="${o.type}"` : ""} ${o.ph ? `placeholder="${esc(o.ph)}"` : ""}></label>`;
const area = (name, label, a, o = {}) => `<label>${label}${o.hint ? `<small>${o.hint}</small>` : ""}<textarea name="${name}" data-k="st-${name}" rows="${o.rows ?? 3}" maxlength="${o.max ?? 800}" ${o.ph ? `placeholder="${esc(o.ph)}"` : ""}>${esc(a[name])}</textarea></label>`;
const checks = (name, options, a) => `<div class="choice">${options.map((o) => `<label class="pill"><input type="checkbox" name="${name}" value="${esc(o)}" ${list(a[name]).includes(o) ? "checked" : ""}>${esc(o)}</label>`).join("")}</div>`;
const radios = (name, options, a) => `<div class="choice cards">${options.map(([v, title, text]) => `<label class="opt"><input type="radio" name="${name}" value="${v}" ${String(a[name]) === v ? "checked" : ""}><b>${title}</b>${text ? `<span>${text}</span>` : ""}</label>`).join("")}</div>`;

export const STEPS = [
  ["Dein Verein", (a) => `<p class="lead">7 kurze Fragen, etwa 5 Minuten. Daraus schreibt die KI eure Beiträge. Sie erfindet nichts dazu. Du kannst alles später im Profil ändern.</p>
    ${input("name", "Name des Vereins", a, { max: 120 })}
    ${input("branche", "Art des Vereins", a, { ph: "z. B. Turnverein, Musikgesellschaft, Fussballclub" })}
    ${input("ort", "Ort", a, { ph: "z. B. Thun" })}
    ${input("instagram", "Instagram-Konto des Vereins", a, { hint: "falls es schon eines gibt. QNH braucht den Namen, um euch für den Pilot freizuschalten.", ph: "z. B. @tv-beispiel" })}`],
  ["Was ihr macht", (a) => `${area("angebot", "Was macht euer Verein?", a, { rows: 4, hint: "so, wie du es einem neuen Mitglied erzählen würdest", ph: "z. B. Turnen für alle ab 5 Jahren, Riegen für Kinder, Aktive und Senioren" })}
    ${area("besonders", "Was ist bei euch besonders?", a, { hint: "optional", ph: "z. B. gegründet 1898, eigener Turnplatz, Turnfest jedes Jahr" })}`],
  ["Was soll Instagram bringen?", (a) => `<p class="hint">Mehrere möglich.</p>${checks("ziel", ZIELE, a)}
    ${area("ziel_eigen", "Etwas anderes?", a, { rows: 2 })}
    ${input("zielgruppe", "Wen willst du erreichen?", a, { ph: "z. B. Familien im Dorf, neue Mitglieder, Sponsoren" })}`],
  ["Was zeigst du gern?", (a) => `<p class="hint">Daraus wählt die KI die Themen. Mehrere möglich.</p>${checks("themen", THEMEN, a)}
    ${area("themen_eigen", "Eigene Themen (eins pro Zeile)", a, { rows: 3, ph: "z. B. Training, Vorstand stellt sich vor" })}
    ${area("regelmaessig", "Gibt es etwas, das regelmässig passiert?", a, { rows: 2, hint: "optional", ph: "z. B. Training Dienstag 19:00 in der Turnhalle" })}`],
  ["Wie du klingst", (a) => `<h3>Anrede</h3>${radios("anrede", [["du", "du", "locker, persönlich"], ["Sie", "Sie", "höflich, klassisch"]], a)}
    <h3>Ton</h3>${radios("ton", [["herzlich", "herzlich", "warm, nahbar"], ["locker", "locker", "mit einem Augenzwinkern"], ["sachlich", "sachlich", "kurz und klar"]], a)}
    <h3>Emojis</h3>${radios("emojis", [["keine", "keine", ""], ["wenige", "wenige", ""], ["gerne", "gerne", ""]], a)}
    ${area("beispiel", "Ein Beitrag, der dir gefällt (optional)", a, { rows: 3, hint: "von dir oder von jemand anderem, als Vorbild für den Stil" })}`],
  ["Wie oft posten?", (a) => `<h3>Beiträge pro Woche</h3><p class="hint">Fotos, Karussells und Reels. Du prüfst jeden einzeln, rechne mit etwa 2 Minuten pro Beitrag.</p>
    ${radios("posts_per_week", [["2", "2", "wenig Aufwand"], ["3", "3", "guter Start"], ["5", "5", "sehr aktiv"]], a)}
    <fieldset class="days"><legend>An diesen Tagen</legend>${DAYS.map(([n, l]) => `<label class="day"><input type="checkbox" name="day" value="${n}" ${list(a.day).includes(String(n)) ? "checked" : ""}>${l}</label>`).join("")}</fieldset>
    ${input("post_time", "Uhrzeit", a, { type: "time", hint: "Am meisten Leute schauen am Abend, etwa 18 Uhr." })}
    <h3>Stories pro Woche</h3><p class="hint">Kurz und 24 Stunden sichtbar, ohne Text.</p>
    ${radios("stories_per_week", [["0", "keine", ""], ["2", "2", ""], ["5", "5", ""]], a)}
    ${input("story_time", "Uhrzeit Stories", a, { type: "time" })}`],
  ["Zum Schluss", (a) => `${area("hashtags", "Deine Hashtags", a, { rows: 2, hint: "optional", ph: "#untersiggenthal #turnverein" })}
    ${input("hinweis", "Hinweis am Schluss", a, { hint: "optional, z. B. Telefon oder «Link im Profil»" })}
    ${input("website", "Website", a, { hint: "optional" })}
    ${area("nogos", "Was soll nie vorkommen?", a, { rows: 2, hint: "optional, z. B. Preise, Mitbewerber, bestimmte Wörter" })}
    <label class="inline"><input type="checkbox" name="ai_label" ${a.ai_label === "on" ? "checked" : ""}> Beiträge auf Instagram als «mit KI erstellt» kennzeichnen</label>`],
];

export function startView(a, step, { skip = true } = {}) {
  const [title, body] = STEPS[step];
  const last = step === STEPS.length - 1;
  return `<section class="head-row"><p class="steps">Schritt 3 von 7, Verein beschreiben · Frage ${step + 1} von ${STEPS.length}</p><div class="bar"><span style="width:${Math.round(((step + 1) / STEPS.length) * 100)}%"></span></div>
      <h1>${title}</h1></section>
    <form class="card start" data-form="start">${body(a)}
      <div class="actions">
        ${step ? `<button type="button" data-action="start-back">Zurück</button>` : ""}
        <button class="primary">${last ? "Fertig" : "Weiter"}</button>
        ${skip ? `<button type="button" class="link" data-action="start-skip">Später weitermachen</button>` : ""}
      </div>
    </form>`;
}
