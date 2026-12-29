// Pure helpers (tests: tests/logic.test.mjs). Swiss dates, the photo crop for Instagram, formats, pilot KPIs.

const TZ = "Europe/Zurich";
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const WD = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
// "Di 8.12., 18:00"
export function when(iso) {
  if (!iso) return "ohne Zeit";
  const d = new Date(iso);
  const p = Object.fromEntries(new Intl.DateTimeFormat("de-CH", { timeZone: TZ, weekday: "short", day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" })
    .formatToParts(d).map((x) => [x.type, x.value]));
  const wd = WD[new Date(new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(d) + "T12:00:00Z").getUTCDay()];
  return `${wd} ${p.day}.${p.month}., ${p.hour}:${p.minute}`;
}
export const day = (iso) => new Intl.DateTimeFormat("de-CH", { timeZone: TZ, day: "numeric", month: "numeric", year: "numeric" }).format(new Date(iso));

// ISO → value for <input type="datetime-local"> in Swiss time, and back
export function toLocalInput(iso) {
  if (!iso) return "";
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
    .formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
function offsetMin(d) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
    .formatToParts(d).map((x) => [x.type, x.value]));
  return Math.round((Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(d.getTime() / 1000) * 1000) / 60000);
}
export function fromLocalInput(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(v ?? "");
  if (!m) return null;
  const guess = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  let t = guess - offsetMin(new Date(guess)) * 60000;
  t = guess - offsetMin(new Date(t)) * 60000;
  return new Date(t).toISOString();
}

// Instagram feed images: aspect ratio between 4:5 and 1.91:1. Crop the middle to that range, long edge at most 1440 px.
export function cropFor(w, h, maxEdge = 1440) {
  let sw = w, sh = h;
  if (w / h < 0.8) sh = Math.round(w / 0.8);
  if (w / h > 1.91) sw = Math.round(h * 1.91);
  const sx = Math.round((w - sw) / 2), sy = Math.round((h - sh) / 2);
  const scale = Math.min(1, maxEdge / Math.max(sw, sh));
  return { sx, sy, sw, sh, dw: Math.round(sw * scale), dh: Math.round(sh * scale) };
}

// Story picture: the whole photo, long edge at most 1920 px (Instagram shows it 9:16 with a blurred edge if needed)
export function fitFor(w, h, maxEdge = 1920) {
  const scale = Math.min(1, maxEdge / Math.max(w, h));
  return { sx: 0, sy: 0, sw: w, sh: h, dw: Math.round(w * scale), dh: Math.round(h * scale) };
}

export const FORMAT = { post: "Beitrag", carousel: "Karussell", reel: "Reel", story: "Story" };
export const IG_TYPE = { FEED: "Beitrag", REELS: "Reel", STORY: "Story", AD: "Werbung" };

// "1:05"
export const duration = (s) => (s == null ? "" : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`);

// the same rules as kmu_media_problem in the database (null = fine)
export function mediaProblem(format, list) {
  const n = list.length, img = list.filter((m) => m.kind === "image").length, vid = n - img;
  if (!n) return "Bitte ein Foto oder Video wählen.";
  if (list.some((m) => m.status !== "ready")) return "Ein Foto oder Video ist noch nicht bereit.";
  if (format === "post") return n === 1 && img === 1 ? null : "Ein Beitrag braucht genau ein Foto.";
  if (format === "carousel") return n >= 2 && n <= 10 && !vid ? null : "Ein Karussell braucht 2 bis 10 Fotos.";
  if (format === "reel") return n === 1 && vid === 1 ? null : "Ein Reel braucht genau ein Video.";
  if (format === "story") return n === 1 && !list.some((m) => m.kind === "video" && m.duration_s > 60) ? null : "Eine Story braucht ein Foto oder ein Video von höchstens 60 Sekunden.";
  return "Unbekanntes Format.";
}

export function change(now, before) {
  if (typeof now !== "number" || typeof before !== "number" || before === 0) return null;
  return Math.round(((now - before) / before) * 100);
}

export const STATUS = {
  proposed: "Vorschlag", approved: "Freigegeben", rejected: "Abgelehnt", publishing: "Wird veröffentlicht", published: "Veröffentlicht", failed: "Nicht veröffentlicht",
};

// What a customer still has to do before the first proposals make sense
export function setupSteps({ tenant, media }) {
  const p = tenant?.profile ?? {};
  return [
    { key: "profil", label: "Verein beschreiben (was ihr macht, Themen)", done: Boolean(String(p.angebot ?? "").trim() && String(p.themen ?? "").trim()) },
    { key: "medien", label: "Mindestens 5 eigene Fotos oder Videos hochladen", done: (media ?? []).filter((m) => m.status === "ready").length >= 5 },
    { key: "instagram", label: "Instagram verbinden", done: Boolean(tenant?.ig_user_id) },
  ];
}

// The whole way for a new club, one step after the other (Christoph 29.12.2026: «es muss absolut glasklar sein»).
// state: done, now (the one next step), wait (QNH has to act), later (comes after an earlier step)
export function journey({ tenant, media, posts }) {
  const [desc, pics, ig] = setupSteps({ tenant, media });
  const ready = (media ?? []).filter((m) => m.status === "ready").length;
  const active = tenant?.active !== false;
  const steps = [
    { key: "konto", title: "Konto erstellt", done: true },
    { key: "verein", title: "Verein angelegt", done: Boolean(tenant) },
    { key: "start", title: "Verein beschreiben", text: "7 kurze Fragen, etwa 5 Minuten. Daraus schreibt die KI.", done: desc.done, go: "#start", button: "Fragen beantworten" },
    { key: "medien", title: "Fotos hochladen", text: pics.done ? "" : `Mindestens 5 eigene Fotos oder Videos. ${ready ? `Noch ${5 - ready}.` : "Am besten von Anlässen, Training, Proben."}`, done: pics.done, go: "#medien", button: "Fotos hochladen" },
    { key: "frei", title: "Freischaltung durch QNH", text: "Machst nicht du. QNH schaut euren Verein an und schaltet ihn in den nächsten Tagen frei. Du siehst es hier.", done: active, wait: !active },
    { key: "instagram", title: "Instagram verbinden", text: "Etwa 3 Minuten. Die Anleitung steht beim Knopf.", done: ig.done, go: "#profil", button: "Zu Instagram verbinden", needs: ["frei"] },
    { key: "plan", title: "Erste Vorschläge holen", text: "Die KI plant eine Woche. Du liest jeden Vorschlag und gibst frei. Erst dann wird gepostet.", done: (posts ?? []).length > 0, action: "generate", button: "Vorschläge holen", needs: ["start", "medien", "frei"] },
  ];
  const byKey = Object.fromEntries(steps.map((s) => [s.key, s]));
  let next = null;
  for (const s of steps) {
    s.state = s.done ? "done" : s.wait ? "wait" : (s.needs ?? []).some((k) => !byKey[k].done) || next ? "later" : (next = s, "now");
  }
  return { steps, next, done: steps.every((s) => s.done) };
}

// Pilot KPIs from the posts and the activity log of one customer.
// Time: activity events closer than 15 minutes form one session; each session counts at least 1 minute.
export function kpis({ posts, activity, usage = [], since }) {
  const s = since ? new Date(since).getTime() : 0;
  const mine = posts.filter((p) => new Date(p.created_at).getTime() >= s);
  const decided = mine.filter((p) => ["approved", "publishing", "published", "failed"].includes(p.status) || (p.status === "rejected" && !mine.some((q) => q.replaces === p.id) && p.rejected_at));
  const approved = mine.filter((p) => p.approved_at || ["publishing", "published"].includes(p.status));
  const rewrites = mine.filter((p) => p.replaces).length;
  const asIs = approved.filter((p) => !p.edited && !p.replaces).length;
  const published = mine.filter((p) => p.status === "published");
  const onTime = published.filter((p) => p.published_at && p.scheduled_at && new Date(p.published_at) - new Date(p.scheduled_at) <= 20 * 60000).length;
  const events = activity.map((a) => new Date(a.at).getTime()).filter((t) => t >= s).sort((a, b) => a - b);
  let minutes = 0, start = null, last = null;
  for (const t of events) {
    if (last === null || t - last > 15 * 60000) { if (start !== null) minutes += Math.max(1, (last - start) / 60000); start = t; }
    last = t;
  }
  if (start !== null) minutes += Math.max(1, (last - start) / 60000);
  const weeks = Math.max(1, (Date.now() - (s || (events[0] ?? Date.now()))) / (7 * 86400000));
  return {
    proposals: mine.length,
    approved: approved.length,
    approvedAsIs: asIs,
    approvalRate: decided.length ? Math.round((approved.length / decided.length) * 100) : null,
    asIsRate: approved.length ? Math.round((asIs / approved.length) * 100) : null,
    edited: approved.filter((p) => p.edited).length,
    rewrites,
    rejected: mine.filter((p) => p.status === "rejected" && !mine.some((q) => q.replaces === p.id)).length,
    published: published.length,
    onTime,
    failed: mine.filter((p) => p.status === "failed").length,
    minutesPerWeek: Math.round(minutes / weeks),
    costUsd: Math.round(usage.reduce((a, u) => a + Number(u.cost_usd || 0), 0) * 100) / 100,
  };
}
