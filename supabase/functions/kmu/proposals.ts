// Proposals: fill the customer's open times with posts, carousels, reels and stories from their own media (planWeek),
// captions by the AI (stories need none). «Neu schreiben»: the old proposal is kept as rejected (with the reason),
// a new one takes its place.
import type Anthropic from "npm:@anthropic-ai/sdk";
// deno-lint-ignore no-explicit-any
type Db = any;
import { AiFailed, writeCaption, type Written } from "./ai.ts";
import { stills, type MediaRow, type R2 } from "./media.ts";
import { lines, pickPhoto, pickTopic, planWeek, type Format, type MediaChoice } from "./slots.ts";
import type { FetchFn } from "./graph.ts";

export type Deps = { db: Db; ai: Anthropic; r2: R2; fetch: FetchFn; now: () => Date; allPerDay?: number; write?: typeof writeCaption; stills?: typeof stills };

export class UserError extends Error {}
// posts that announce a club event keep the event in «topic», so «Neu schreiben» still knows it
export const EVENT = "Anlass: ";

const OPEN = ["proposed", "approved", "publishing", "failed"];

// deno-lint-ignore no-explicit-any
const must = (r: { data: any; error: { message: string; code?: string } | null }): any => {
  if (r.error) throw Object.assign(new Error(r.error.message), { code: r.error.code });
  return r.data;
};

// Limits so the AI cannot get expensive (Christoph 3.12.2026): per customer a monthly budget and a number of texts
// per 24 hours (kmu_tenants.ai_per_day, default 20), for all customers together KMU_AI_PER_DAY (default 200).
// Returns how many texts this customer may still have written now.
export const ALL_PER_DAY = 200;
export async function checkBudget(deps: Deps, tenant: { id: string; monthly_budget_usd: number; ai_per_day?: number }) {
  const now = deps.now();
  const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
  const day = new Date(now.getTime() - 86400_000).toISOString();
  const [rows, all] = await Promise.all([
    deps.db.from("kmu_usage").select("cost_usd, at").eq("tenant_id", tenant.id).gte("at", month < day ? month : day).then(must) as Promise<{ cost_usd: number; at: string }[]>,
    deps.db.from("kmu_usage").select("at", { count: "exact", head: true }).gte("at", day),
  ]);
  if (all.error) throw new Error(all.error.message);
  const spent = rows.filter((r) => r.at >= month).reduce((s, r) => s + Number(r.cost_usd), 0);
  if (spent >= Number(tenant.monthly_budget_usd)) throw new UserError("Das KI-Budget für diesen Monat ist aufgebraucht. Bitte bei QNH melden.");
  const perDay = tenant.ai_per_day ?? 20;
  const left = Math.min(perDay - rows.filter((r) => r.at >= day).length, (deps.allPerDay ?? ALL_PER_DAY) - (all.count ?? 0));
  if (left <= 0) {
    throw new UserError((all.count ?? 0) >= (deps.allPerDay ?? ALL_PER_DAY)
      ? "Die KI macht für heute Pause. Morgen geht es weiter."
      : `Für heute sind die KI-Texte aufgebraucht (${perDay} pro Tag). Morgen geht es weiter.`);
  }
  return left;
}

export async function load(deps: Deps, tenantId: string) {
  const [tenant, media, recent] = await Promise.all([
    deps.db.from("kmu_tenants").select("*").eq("id", tenantId).single().then(must),
    deps.db.from("kmu_media").select("id, tenant_id, kind, status, ext, duration_s, note, used_count, last_used_at, created_at")
      .eq("tenant_id", tenantId).eq("status", "ready").then(must) as Promise<MediaRow[]>,
    deps.db.from("kmu_posts").select("caption, topic").eq("tenant_id", tenantId).neq("status", "rejected").neq("format", "story")
      .order("created_at", { ascending: false }).limit(8).then(must) as Promise<{ caption: string; topic: string }[]>,
  ]);
  return { tenant, media, recent };
}

async function markUsed(deps: Deps, media: MediaRow[]) {
  const at = deps.now().toISOString();
  await Promise.all(media.map(async (m) => {
    m.used_count += 1;
    must(await deps.db.from("kmu_media").update({ used_count: m.used_count, last_used_at: at }).eq("id", m.id));
  }));
}

export async function caption(deps: Deps, o: { tenant: Db; format: Format; media: MediaRow[]; topic: string; recent: string[]; previous?: string; feedback?: string }) {
  if (o.format === "story") return null;
  const pics = (await Promise.all(o.media.slice(0, 4).map((m) => (deps.stills ?? stills)(deps.r2, deps.fetch, m)))).flat();
  try {
    return await (deps.write ?? writeCaption)(deps.ai, {
      firm: o.tenant.name, profile: o.tenant.profile ?? {}, topic: o.topic, format: o.format, count: o.media.length,
      photoNote: o.media.map((m) => m.note).filter((n) => n.trim()).join("\n"), recent: o.recent,
      event: o.topic.startsWith(EVENT) ? o.topic.slice(EVENT.length) : undefined,
      previous: o.previous, feedback: o.feedback, images: pics,
    });
  } catch (err) {
    if (err instanceof AiFailed) {   // paid but unusable: it counts for the limits, so retries cannot run up the bill
      const u = err.usage;
      await deps.db.from("kmu_usage").insert({ tenant_id: o.tenant.id, kind: "failed", model: u.model, tokens_in: u.tokensIn, tokens_out: u.tokensOut, cost_usd: u.costUsd });
    }
    throw err;
  }
}

// the post row; AI cost is recorded even if another run took the time meanwhile (the call was made)
export async function insert(deps: Deps, row: Record<string, unknown>, w: Written | null, tenantId: string, kind: string) {
  if (w) must(await deps.db.from("kmu_usage").insert({ tenant_id: tenantId, kind, model: w.model, tokens_in: w.tokensIn, tokens_out: w.tokensOut, cost_usd: w.costUsd }));
  const r = await deps.db.from("kmu_posts").insert({
    ...row, caption: w?.caption ?? "", alt_text: w?.alt_text ?? "", topic: String(row.topic ?? "").startsWith(EVENT) ? row.topic : w?.topic ?? row.topic ?? "", model: w?.model ?? null, cost_usd: w?.costUsd ?? 0,
  }).select("id").single();
  if (r.error?.code === "23505") return null;   // kmu_posts_slot: this time is taken
  return must(r) as { id: string };
}

// perCall: how many AI captions this call writes (each takes 10 to 30 s); stories are free and all made at once.
// The app calls again while «remaining» > 0.
export async function propose(deps: Deps, tenantId: string, range: { from: Date; to: Date }, opts: { perCall?: number } = {}) {
  const { tenant, media, recent } = await load(deps, tenantId);
  if (!media.length) throw new UserError("Bitte zuerst unter «Medien» ein paar Fotos oder Videos hochladen.");
  if (!String(tenant.profile?.angebot ?? "").trim()) throw new UserError("Bitte zuerst unter «Profil» ausfüllen, was du anbietest.");

  const [inRange, busy] = await Promise.all([
    deps.db.from("kmu_posts").select("format, scheduled_at").eq("tenant_id", tenantId).in("status", [...OPEN, "published"])
      .gte("scheduled_at", range.from.toISOString()).lt("scheduled_at", range.to.toISOString()).then(must) as Promise<{ format: Format; scheduled_at: string }[]>,
    deps.db.from("kmu_posts").select("media_ids").eq("tenant_id", tenantId).in("status", OPEN).then(must) as Promise<{ media_ids: string[] }[]>,
  ]);
  const plan = planWeek({
    feed: { days: tenant.post_days, time: String(tenant.post_time), max: tenant.posts_per_week },
    story: { days: tenant.post_days, time: String(tenant.story_time ?? "12:00"), max: tenant.stories_per_week ?? 0 },
    from: range.from, to: range.to, taken: inRange.map((p) => ({ format: p.format, at: new Date(p.scheduled_at) })),
    media: media as unknown as MediaChoice[], busy: new Set(busy.flatMap((p) => p.media_ids)),
  });
  const aiItems = plan.filter((p) => p.format !== "story").length;
  const allowed = aiItems ? Math.min(opts.perCall ?? Infinity, await checkBudget(deps, tenant)) : 0;

  const byId = new Map(media.map((m) => [m.id, m]));
  const captions = recent.map((r) => r.caption), topics = recent.map((r) => r.topic);
  let created = 0, aiDone = 0;
  for (const item of plan) {
    if (item.format !== "story" && aiDone >= allowed) continue;
    const items = item.mediaIds.map((id) => byId.get(id)!);
    const topic = item.format === "story" ? "" : pickTopic(lines(tenant.profile?.themen), topics);
    const w = await caption(deps, { tenant, format: item.format, media: items, topic, recent: captions });
    if (w) aiDone++;
    const row = await insert(deps, { tenant_id: tenantId, format: item.format, scheduled_at: item.at.toISOString(), media_ids: item.mediaIds, topic }, w, tenantId, "propose");
    if (!row) continue;
    await markUsed(deps, items);
    created++;
    if (w) { captions.unshift(w.caption); topics.unshift(w.topic); }
  }
  return { created, remaining: Math.max(0, aiItems - aiDone) };
}

export async function rewrite(deps: Deps, postId: string, feedback: string, newMedia: boolean) {
  const post = must(await deps.db.from("kmu_posts").select("*").eq("id", postId).single());
  if (post.status !== "proposed") throw new UserError("Nur offene Vorschläge können neu geschrieben werden. Freigegebene zuerst zurücknehmen.");
  const { tenant, media, recent } = await load(deps, post.tenant_id);
  const byId = new Map(media.map((m) => [m.id, m]));
  const ids: string[] = post.media_ids ?? [];
  let items = ids.map((id) => byId.get(id)).filter(Boolean) as MediaRow[];
  if (newMedia || items.length !== ids.length || !items.length) {
    if (post.format === "reel" || (post.format === "story" && items[0]?.kind === "video")) {
      const busy: { media_ids: string[] }[] = must(await deps.db.from("kmu_posts").select("media_ids").eq("tenant_id", post.tenant_id).in("status", OPEN));
      const taken = new Set(busy.flatMap((p) => p.media_ids));
      const v = media.find((m) => m.kind === "video" && m.used_count === 0 && !taken.has(m.id) && (post.format === "reel" || Number(m.duration_s ?? 0) <= 60));
      if (!v) throw new UserError("Kein anderes neues Video da. Bitte unter «Medien» eines hochladen.");
      items = [v];
    } else {
      const photos = media.filter((m) => m.kind === "image") as unknown as MediaChoice[];
      const n = post.format === "carousel" ? Math.max(2, ids.length) : 1;
      const pick: MediaRow[] = [];
      for (let i = 0; i < n; i++) {
        const p = pickPhoto(photos.filter((x) => !ids.includes(x.id)), new Set(pick.map((x) => x.id)));
        if (!p || pick.some((x) => x.id === p.id)) break;
        pick.push(p as unknown as MediaRow);
      }
      if (pick.length < n) throw new UserError("Nicht genug andere Fotos. Bitte unter «Medien» ein paar hochladen.");
      items = pick;
    }
  }
  if (post.format !== "story") await checkBudget(deps, tenant);
  const sameMedia = items.map((m) => m.id).join() === ids.join();
  const w = await caption(deps, {
    tenant, format: post.format, media: items, topic: post.topic,
    recent: recent.map((r) => r.caption).filter((c) => c !== post.caption),
    previous: sameMedia ? post.caption : undefined,
    feedback: feedback.trim() || (newMedia ? "Anderes Bild, neuer Text dazu." : "Bitte einen anderen Vorschlag."),
  });
  // only while it is still an open proposal (someone may have approved it during the 20 seconds)
  const gone = must(await deps.db.from("kmu_posts").update({ status: "rejected", rejected_at: deps.now().toISOString(), feedback: feedback.slice(0, 1000) })
    .eq("id", postId).eq("status", "proposed").select("id"));
  if (!gone?.length) throw new UserError("Dieser Vorschlag wurde inzwischen freigegeben oder geändert. Bitte die Seite neu laden.");
  const row = await insert(deps, {
    tenant_id: post.tenant_id, format: post.format, scheduled_at: post.scheduled_at, media_ids: items.map((m) => m.id), topic: post.topic, replaces: postId,
  }, w, post.tenant_id, "rewrite");
  if (!row) throw new UserError("Zu dieser Zeit ist schon ein anderer Beitrag geplant.");
  if (!sameMedia) await markUsed(deps, items);
  return { id: row.id };
}
