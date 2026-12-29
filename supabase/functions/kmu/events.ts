// «Anlass ankündigen» (CluPdraft, 29.12.2026): a club enters an event and picks a photo; the AI writes the
// announcement (feed post 7 days before, at the usual post time) and a story the day before (story time).
// Both arrive as proposals in «Woche», nothing goes out before someone approves it.
import { caption, checkBudget, EVENT, insert, load, UserError, type Deps } from "./proposals.ts";
import { zurichToUtc } from "./slots.ts";

export type EventIn = { title: string; date: string; time: string; place: string; details: string; media_id: string };

const DAY = /^\d{4}-\d{2}-\d{2}$/, TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const clip = (s: unknown, n: number) => String(s ?? "").trim().slice(0, n);
const shift = (day: string, days: number) => new Date(Date.parse(day + "T12:00:00Z") + days * 86400_000).toISOString().slice(0, 10);
export const longDate = (day: string) => new Intl.DateTimeFormat("de-CH", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })
  .format(new Date(day + "T12:00:00Z"));

export function readEvent(b: Record<string, unknown>): EventIn {
  const e = { title: clip(b.title, 120), date: clip(b.date, 10), time: clip(b.time, 5), place: clip(b.place, 160), details: clip(b.details, 800), media_id: clip(b.media_id, 40) };
  if (!e.title) throw new UserError("Bitte angeben, was stattfindet.");
  if (!DAY.test(e.date)) throw new UserError("Bitte das Datum angeben.");
  if (e.time && !TIME.test(e.time)) throw new UserError("Die Zeit bitte als HH:MM angeben, zum Beispiel 19:30.");
  if (!e.media_id) throw new UserError("Bitte ein Foto für die Ankündigung wählen.");
  return e;
}

export function eventText(e: EventIn): string {
  return [`Was: ${e.title}`, `Datum: ${longDate(e.date)}`, e.time ? `Zeit: ${e.time} Uhr` : "Zeit: nicht angegeben",
    e.place ? `Ort: ${e.place}` : "Ort: nicht angegeben", e.details ? `Weitere Angaben: ${e.details}` : ""].filter(Boolean).join("\n");
}

// announcement 7 days before at the post time; if that is past, the next post time from tomorrow on, but before the event.
// story the day before at the story time, left out when that is past. Times at least 30 minutes ahead.
export function eventTimes(e: EventIn, o: { postTime: string; storyTime: string; now: Date }) {
  const soon = o.now.getTime() + 30 * 60_000;
  const eventStart = zurichToUtc(e.date, e.time || "23:59").getTime();
  if (eventStart <= soon) throw new UserError("Dieser Anlass ist schon vorbei oder beginnt gleich. Bitte ein späteres Datum wählen.");
  let announce: Date | null = null;
  for (let d = -7; d <= 0; d++) {
    const at = zurichToUtc(shift(e.date, d), o.postTime);
    if (at.getTime() >= soon && at.getTime() < eventStart) { announce = at; break; }
  }
  if (!announce) announce = new Date(Math.ceil((soon + 30 * 60_000) / 300_000) * 300_000);   // short notice: in about an hour
  const s = zurichToUtc(shift(e.date, -1), o.storyTime);
  const story = s.getTime() >= soon && s.getTime() > announce.getTime() ? s : null;
  return { announce, story };
}

export async function planEvent(deps: Deps, tenantId: string, raw: Record<string, unknown>) {
  const e = readEvent(raw);
  const { tenant, media, recent } = await load(deps, tenantId);
  const photo = media.find((m) => m.id === e.media_id && m.kind === "image");
  if (!photo) throw new UserError("Dieses Foto gibt es nicht mehr. Bitte ein anderes wählen.");
  const t = eventTimes(e, { postTime: String(tenant.post_time ?? "18:00").slice(0, 5), storyTime: String(tenant.story_time ?? "12:00").slice(0, 5), now: deps.now() });
  await checkBudget(deps, tenant);
  const topic = EVENT + eventText(e);
  const w = await caption(deps, { tenant, format: "post", media: [photo], topic, recent: recent.map((r) => r.caption) });
  // a taken time (same format, same minute) moves by 5 minutes
  const place = async (format: "post" | "story", at: Date, written: typeof w) => {
    for (let i = 0; i < 6; i++) {
      const row = await insert(deps, { tenant_id: tenantId, format, scheduled_at: new Date(at.getTime() + i * 300_000).toISOString(), media_ids: [photo.id], topic }, i ? null : written, tenantId, "event");
      if (row) return row.id as string;
      if (i === 0) written = null;   // cost is recorded once
    }
    return null;
  };
  const post = await place("post", t.announce, w);
  const story = t.story ? await place("story", t.story, null) : null;
  if (!post) throw new UserError("Zu dieser Zeit sind schon zu viele Beiträge geplant. Bitte in «Woche» einen verschieben.");
  return { created: story ? 2 : 1, announce_at: t.announce.toISOString(), story_at: story ? t.story!.toISOString() : null };
}
