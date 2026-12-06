// Swiss time, posting slots, the weekly mix of formats and choosing media/topics. Pure functions (tests: kmu.test.ts).

export const TZ = "Europe/Zurich";
const DAY = 86_400_000;

// minutes Zurich is ahead of UTC at this moment (60 in winter, 120 in summer)
export function zurichOffset(d: Date): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(d).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return Math.round((asUtc - Math.floor(d.getTime() / 1000) * 1000) / 60_000);
}

// "2026-12-08" + "18:00" Swiss time → Date
export function zurichToUtc(day: string, time: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  let t = guess - zurichOffset(new Date(guess)) * 60_000;
  t = guess - zurichOffset(new Date(t)) * 60_000; // second pass for the night the clock changes
  return new Date(t);
}

export const zurichDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(d);
// ISO weekday in Zurich: 1 = Monday … 7 = Sunday
export function zurichWeekday(d: Date): number {
  const w = new Intl.DateTimeFormat("en-US", { timeZone: TZ, weekday: "short" }).format(d);
  return ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(w) + 1;
}
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);

// Monday 00:00 to the next Monday 00:00 (Swiss time) of the week after `now`
export function nextWeek(now: Date): { from: Date; to: Date } {
  const today = zurichDay(now);
  const monday = addDays(today, 8 - zurichWeekday(now));
  return { from: zurichToUtc(monday, "00:00"), to: zurichToUtc(addDays(monday, 7), "00:00") };
}

// Free posting times between from and to: on the customer's weekdays at their time,
// not within 3 hours of a post that already exists (not rejected), at most `max`.
export function openSlots(o: { days: number[]; time: string; from: Date; to: Date; taken: Date[]; max: number }): Date[] {
  const out: Date[] = [];
  if (o.max <= 0) return out;
  let day = zurichDay(o.from);
  for (let i = 0; i < 40 && out.length < o.max; i++, day = addDays(day, 1)) {
    const slot = zurichToUtc(day, o.time.slice(0, 5));
    if (slot.getTime() >= o.to.getTime()) break;
    if (slot.getTime() <= o.from.getTime()) continue;
    if (!o.days.includes(zurichWeekday(slot))) continue;
    if (o.taken.some((t) => Math.abs(t.getTime() - slot.getTime()) < 3 * 3600_000)) continue;
    out.push(slot);
  }
  return out;
}

export type PhotoChoice = { id: string; used_count: number; last_used_at: string | null; created_at: string };
// least used first, then the one not used for the longest time; never one already planned in this run
export function pickPhoto<T extends PhotoChoice>(photos: T[], exclude: Set<string>): T | null {
  const free = photos.filter((p) => !exclude.has(p.id));
  const list = free.length ? free : photos;
  if (!list.length) return null;
  return [...list].sort((a, b) =>
    a.used_count - b.used_count
    || (a.last_used_at ?? "").localeCompare(b.last_used_at ?? "")
    || a.created_at.localeCompare(b.created_at))[0];
}

export type Format = "post" | "carousel" | "reel" | "story";
export type MediaChoice = PhotoChoice & { kind: "image" | "video"; duration_s: number | null };
export type Planned = { format: Format; at: Date; mediaIds: string[] };
export const FEED: Format[] = ["post", "carousel", "reel"];

// The week's plan. Feed times (posts_per_week on the customer's days) get, in this order of preference:
//   a reel for every fresh video (at most every second feed time), one carousel of 3 photos when there are
//   enough photos and at least 2 feed times, otherwise a post with one photo.
// Story times (stories_per_week, at story_time on the customer's days) take a fresh short video, else a photo.
// Videos are fresh when never used: they are deleted once posted. `busy` = media already planned in open posts.
export function planWeek(o: {
  feed: { days: number[]; time: string; max: number }; story: { days: number[]; time: string; max: number };
  from: Date; to: Date; taken: { format: Format; at: Date }[]; media: MediaChoice[]; busy: Set<string>;
}): Planned[] {
  const isFeed = (f: Format) => f !== "story";
  const feedTaken = o.taken.filter((t) => isFeed(t.format));
  const storyTaken = o.taken.filter((t) => !isFeed(t.format));
  const feedSlots = openSlots({ days: o.feed.days, time: o.feed.time, from: o.from, to: o.to, taken: feedTaken.map((t) => t.at), max: o.feed.max - feedTaken.length });
  const storySlots = openSlots({ days: o.story.days, time: o.story.time, from: o.from, to: o.to, taken: storyTaken.map((t) => t.at), max: o.story.max - storyTaken.length });
  const ready = o.media.filter((m) => !o.busy.has(m.id));
  const videos = ready.filter((m) => m.kind === "video" && m.used_count === 0).sort((a, b) => a.created_at.localeCompare(b.created_at));
  const photos = o.media.filter((m) => m.kind === "image");
  const used = new Set<string>(o.busy);
  const out: Planned[] = [];
  let reels = 0, carousels = 0;
  feedSlots.forEach((at, i) => {
    const freeVideo = videos.find((v) => !used.has(v.id));
    if (freeVideo && reels < Math.ceil(feedSlots.length / 2) && (i % 2 === 0 || !photos.length)) {
      used.add(freeVideo.id); reels++;
      out.push({ format: "reel", at, mediaIds: [freeVideo.id] });
      return;
    }
    const freePhotos = photos.filter((p) => !used.has(p.id));
    if (!carousels && feedSlots.length >= 2 && freePhotos.length >= 5 && i === 1) {
      const set: string[] = [];
      for (let k = 0; k < 3; k++) { const p = pickPhoto(photos, new Set([...used, ...set]))!; set.push(p.id); }
      set.forEach((id) => used.add(id)); carousels++;
      out.push({ format: "carousel", at, mediaIds: set });
      return;
    }
    const photo = pickPhoto(photos, used);
    if (!photo) return;
    used.add(photo.id);
    out.push({ format: "post", at, mediaIds: [photo.id] });
  });
  for (const at of storySlots) {
    const shortVideo = videos.find((v) => !used.has(v.id) && (v.duration_s ?? 0) <= 60);
    const pick = shortVideo ?? pickPhoto(photos, used);
    if (!pick) break;
    used.add(pick.id);
    out.push({ format: "story", at, mediaIds: [pick.id] });
  }
  return out.sort((a, b) => a.at.getTime() - b.at.getTime());
}

// the customer's topic that came up least in the recent posts
export function pickTopic(topics: string[], recent: string[]): string {
  const list = topics.map((t) => t.trim()).filter(Boolean);
  if (!list.length) return "";
  const count = (t: string) => recent.filter((r) => r.trim().toLowerCase() === t.toLowerCase()).length;
  return [...list].sort((a, b) => count(a) - count(b))[0];
}

// lines of a text field → list (also accepts commas for hashtags)
export function lines(v: unknown): string[] {
  if (Array.isArray(v)) return v.map(String).map((s) => s.trim()).filter(Boolean);
  return String(v ?? "").split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
}

// How far ahead proposals go (Christoph 3.12.2026: at most 8 weeks).
export const MAX_WEEKS = 8;
// The 7 days to fill: from a given start (the app continues a run), after the last planned post («weitere 7 Tage»),
// or from now. Never earlier than 2 hours from now, never later than MAX_WEEKS ahead. null = nothing left to plan.
export function planRange(now: Date, o: { from?: Date | null; after?: Date | null } = {}): { from: Date; to: Date } | null {
  const earliest = new Date(now.getTime() + 2 * 3600_000);
  const horizon = new Date(now.getTime() + MAX_WEEKS * 7 * DAY);
  let from = earliest;
  if (o.from) from = o.from;
  else if (o.after) from = zurichToUtc(addDays(zurichDay(o.after), 1), "00:00");
  if (from < earliest) from = earliest;
  const to = new Date(Math.min(from.getTime() + 7 * DAY, horizon.getTime()));
  return to.getTime() - from.getTime() < 3600_000 ? null : { from, to };
}
