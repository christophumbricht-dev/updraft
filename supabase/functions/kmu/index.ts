// QNH Core – Edge Function «kmu» (Updraft pilot). Deploy with --no-verify-jwt (cron and the Instagram redirect have no JWT).
//
// GET  ?code=…&state=…                Instagram sends the browser back here after «Instagram verbinden»
// cron (header x-cron-secret):
//   publish          every 10 min: approved, due posts go to Instagram
//   refresh-tokens   weekly: list Instagram connections that run out within 20 days (Unified login: normally never), delete videos nobody needs, drop broken uploads
//   weekly           Thursdays: proposals for next week
// customer (signed in):
//   generate { tenant_id, more?, from? }           proposals for 7 days (more: after the last planned post; at most 8 weeks ahead),
//                                                  a few per call → { created, remaining, from, to }; the app calls again with from
//   rewrite { post_id, feedback, new_media }       «Neu schreiben»
//   media-upload { tenant_id, items:[{kind, ext, bytes}] }   new photos/videos → upload links (PUT straight to R2)
//   media-done { tenant_id, id, width?, height? }  the browser finished uploading
//   media-urls { tenant_id }                       pictures and videos to show (links valid 1 hour)
//   media-delete { tenant_id, id }
//   stats { tenant_id } · instagram-url { tenant_id } · instagram-finish { state, code } · instagram-disconnect { tenant_id }
// QNH admin:
//   invite { name, email } · add-member { tenant_id, email } · publish-now { post_id }
//   worker-next · worker-done { id, ok, … }        the gaming PC converts videos (tools/video-worker.mjs)
//
// Secrets: SOCIAL_CRON_SECRET, ANTHROPIC_API_KEY (both already there), KMU_IG_APP_ID + KMU_IG_APP_SECRET + KMU_IG_CONFIG_ID (Meta app «Updraft», Unified login),
// KMU_APP_URL (https://updraft.setqnh.ch/), R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET (already there for the studio).

import { createClient } from "npm:@supabase/supabase-js@2";
import Anthropic from "npm:@anthropic-ai/sdk";
import { authUrl, connect, newState, STATE_MAX_AGE_MS, STATE_RE } from "./instagram.ts";
import { scrubToken } from "./graph.ts";
import { germanError, publishDue, type Post, type Store } from "./publish.ts";
import { propose, rewrite, UserError } from "./proposals.ts";
import { planEvent } from "./events.ts";
import { accountStats } from "./stats.ts";
import { meters } from "./usage.ts";
import { MAX_WEEKS, nextWeek, planRange } from "./slots.ts";
import {
  allFiles, exists, key, MAX_IMAGE_BYTES, waitingRoom, MAX_VIDEO_BYTES, r2FromEnv, remove, sign, uploadFiles, urls, VIDEO_EXT, VIDEO_OUT,
  type MediaRow, type R2,
} from "./media.ts";

const env = (k: string) => Deno.env.get(k) ?? "";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

function sameSecret(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// deno-lint-ignore no-explicit-any
const must = (r: { data: any; error: { message: string } | null }): any => { if (r.error) throw new Error(r.error.message); return r.data; };
const db = () => createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
const redirectUri = () => `${env("SUPABASE_URL")}/functions/v1/kmu`;
const appUrl = (hash: string) => `${(env("KMU_APP_URL") || "https://updraft.setqnh.ch/").replace(/#.*$/, "")}#${hash}`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const OPEN = ["approved", "publishing"];   // posts that still need their media

function r2(): R2 {
  const r = r2FromEnv(env);
  if (!r) throw new UserError("Der Speicher für Fotos und Videos ist noch nicht eingerichtet (QNH).");
  return r;
}

const MEDIA_COLS = "id, tenant_id, kind, status, ext, width, height, duration_s, has_audio, bytes, note, used_count, last_used_at, error, created_at";

// After a post is online: videos that no approved or publishing post still needs are deleted (Christoph 3.12.2026).
// The first still (f1.jpg) stays as a small picture for the history. Open proposals with that video are rejected.
async function release(s: ReturnType<typeof db>, bucket: R2, post: Pick<Post, "id" | "media_ids">) {
  const media: MediaRow[] = must(await s.from("kmu_media").select(MEDIA_COLS).in("id", post.media_ids ?? []).eq("kind", "video").neq("status", "deleted"));
  for (const m of media) {
    const others = must(await s.from("kmu_posts").select("id").contains("media_ids", [m.id]).in("status", OPEN).neq("id", post.id).limit(1));
    if (others.length) continue;
    await remove(bucket, fetch, [`orig.${m.ext}`, "video.mp4", "f2.jpg", "f3.jpg"].map((f) => key(m, f)));
    must(await s.from("kmu_media").update({ status: "deleted" }).eq("id", m.id));
    must(await s.from("kmu_posts").update({ status: "rejected", rejected_at: new Date().toISOString(), feedback: "Video nach dem Posten gelöscht." })
      .contains("media_ids", [m.id]).in("status", ["proposed", "failed"]));
  }
}

function store(): Store {
  const s = db();
  return {
    claim: async (postId) => must(await s.rpc("kmu_claim", { p_post_id: postId ?? null, p_limit: 5 })) ?? [],
    tenant: async (id) => must(await s.from("kmu_tenants").select("id, ig_user_id, ai_label, token_expires_at").eq("id", id).single()),
    token: async (id) => must(await s.rpc("kmu_token", { p_tenant: id })) ?? null,
    update: async (id, patch) => { must(await s.from("kmu_posts").update(patch).eq("id", id)); },
    media: async (ids) => {
      const rows: MediaRow[] = must(await s.from("kmu_media").select(MEDIA_COLS).in("id", ids));
      return ids.map((id) => rows.find((r) => r.id === id)).filter(Boolean) as MediaRow[];
    },
    // Instagram fetches the file within minutes; 2 hours leave room for slow video processing
    source: async (m, use) => {
      const row = m as MediaRow;
      return row.kind === "video" ? { video: await sign(r2(), key(row, "video.mp4"), "GET", 7200) }
        : { image: await sign(r2(), key(row, use === "story" ? "story.jpg" : "feed.jpg"), "GET", 7200) };
    },
    release: (post) => release(s, r2(), post),
  };
}
const deps = (deadlineMs = 120_000) => ({
  store: store(), fetch, now: () => new Date(), sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)), deadline: Date.now() + deadlineMs,
});
const aiDeps = () => ({
  db: db(), ai: new Anthropic({ apiKey: env("ANTHROPIC_API_KEY") }), r2: r2(), fetch, now: () => new Date(),
  allPerDay: Number(env("KMU_AI_PER_DAY")) || undefined,   // all customers together, default 200 (proposals.ts)
});

// weekly tidy-up: videos of published posts that are still there, uploads that never finished
async function sweep() {
  const s = db(), bucket = r2(), out = { released: 0, dropped: 0 };
  const since = new Date(Date.now() - 30 * 86400_000).toISOString();
  const posts = must(await s.from("kmu_posts").select("id, media_ids").eq("status", "published").neq("format", "post").gte("published_at", since));
  for (const p of posts) { await release(s, bucket, p); out.released++; }
  const stale: MediaRow[] = must(await s.from("kmu_media").select(MEDIA_COLS).in("status", ["uploading", "failed"])
    .lt("updated_at", new Date(Date.now() - 86400_000).toISOString()).limit(200));
  for (const m of stale) {
    await remove(bucket, fetch, allFiles(m).map((f) => key(m, f)));
    must(await s.from("kmu_media").update({ status: "deleted" }).eq("id", m.id));
    out.dropped++;
  }
  return out;
}

// ---------- Instagram redirect (GET) ----------
// Meta sends the browser here. Nothing is connected yet: the code goes on to the app, and only the signed-in person
// who started «Instagram verbinden» can finish it (instagram-finish). So a link started by someone else cannot hook
// a stranger's Instagram account to their company (login CSRF).
function instagramCallback(url: URL): Response {
  const go = (hash: string) => new Response(null, { status: 302, headers: { Location: appUrl(hash) } });
  const state = url.searchParams.get("state") ?? "";
  if (!STATE_RE.test(state)) return go("profil?instagram=fehler&grund=" + encodeURIComponent("Der Anmelde-Link ist ungültig. Bitte nochmals «Instagram verbinden»."));
  if (url.searchParams.get("error") || !url.searchParams.get("code")) {
    return go("profil?instagram=fehler&grund=" + encodeURIComponent("Anmeldung bei Instagram abgebrochen."));
  }
  return go(`profil?ig_state=${encodeURIComponent(state)}&ig_code=${encodeURIComponent(url.searchParams.get("code") ?? "")}`);
}

async function instagramFinish(userId: string, state: string, code: string) {
  if (!STATE_RE.test(state) || !code) throw new UserError("Der Anmelde-Link ist ungültig. Bitte nochmals «Instagram verbinden».");
  const s = db();
  // taken out at once, and only by the person who started it: the link works one time
  const row = must(await s.from("kmu_oauth").delete().eq("nonce", state).eq("user_id", userId).select("tenant_id, user_id, created_at")).at(0);
  if (!row || Date.now() - new Date(row.created_at).getTime() > STATE_MAX_AGE_MS) {
    throw new UserError("Der Anmelde-Link ist abgelaufen oder gehört zu einer anderen Anmeldung. Bitte nochmals «Instagram verbinden».");
  }
  const tenantId: string = row.tenant_id;
  let c: Awaited<ReturnType<typeof connect>>;
  try {
    c = await connect(fetch, { appId: env("KMU_IG_APP_ID"), appSecret: env("KMU_IG_APP_SECRET"), redirectUri: redirectUri(), code });
  } catch (err) {
    const msg = scrubToken(germanError(err));
    console.error("instagram connect", msg);
    throw new UserError(msg);
  }
  const upd = await s.from("kmu_tenants").update({ ig_user_id: c.userId, ig_username: c.username, ig_connected_at: new Date().toISOString() }).eq("id", tenantId);
  if (upd.error?.code === "23505") throw new UserError("Dieses Instagram-Konto ist schon mit einer anderen Firma verbunden. Bitte bei QNH melden.");
  must(upd);
  must(await s.rpc("kmu_store_token", { p_tenant: tenantId, p_token: c.token, p_expires_at: c.expiresAt?.toISOString() ?? null }));
  await s.from("kmu_activity").insert({ tenant_id: tenantId, kind: "connect", user_id: userId });
  return { tenant_id: tenantId, username: c.username, missing: c.missing };
}

// ---------- signed-in user ----------
async function caller(req: Request) {
  const auth = req.headers.get("Authorization") ?? "";
  if (!auth.startsWith("Bearer ")) return null;
  const user = createClient(env("SUPABASE_URL"), env("SUPABASE_ANON_KEY"), { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
  const { data } = await user.auth.getUser(auth.slice(7));
  if (!data?.user) return null;
  return {
    id: data.user.id,
    canAccess: async (tenantId: string) => UUID.test(tenantId) && (await user.rpc("kmu_can_access", { p_tenant: tenantId })).data === true,
    isAdmin: async () => (await user.rpc("is_qnh_admin")).data === true,
  };
}

async function userIdFor(email: string): Promise<string> {
  const s = db();
  const created = await s.auth.admin.createUser({ email, email_confirm: true });
  if (created.data?.user) return created.data.user.id;
  for (let page = 1; page <= 20; page++) {
    const { data, error } = await s.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new Error(error.message);
    const hit = data.users.find((u) => u.email?.toLowerCase() === email.toLowerCase());
    if (hit) return hit.id;
    if (data.users.length < 200) break;
  }
  throw new Error(created.error?.message ?? "Konto konnte nicht angelegt werden.");
}

// ---------- media ----------
const IMAGE_EXT = new Set(["jpg"]);   // the browser turns every photo into feed.jpg + story.jpg
const MAX_ITEMS = 20;

async function mediaUpload(tenantId: string, items: unknown) {
  if (!Array.isArray(items) || !items.length || items.length > MAX_ITEMS) throw new UserError(`Bitte 1 bis ${MAX_ITEMS} Dateien auf einmal.`);
  const rows = items.map((it) => {
    const kind = (it as { kind?: string }).kind === "video" ? "video" : "image";
    const ext = String((it as { ext?: string }).ext ?? "").toLowerCase();
    const bytes = Number((it as { bytes?: number }).bytes ?? 0);
    if (kind === "video" && !VIDEO_EXT.has(ext)) throw new UserError("Dieses Videoformat geht nicht. Bitte MP4 oder MOV.");
    if (kind === "image" && !IMAGE_EXT.has(ext)) throw new UserError("Fotos bitte als JPG.");
    if (!(bytes > 0) || bytes > (kind === "video" ? MAX_VIDEO_BYTES : 2 * MAX_IMAGE_BYTES)) {
      throw new UserError(kind === "video" ? "Das Video ist zu gross (höchstens 600 MB, etwa 3 Minuten)." : "Das Foto ist zu gross.");
    }
    return { tenant_id: tenantId, kind, ext: kind === "video" ? ext : "jpg", bytes, status: "uploading" };
  });
  const created: MediaRow[] = must(await db().from("kmu_media").insert(rows).select(MEDIA_COLS));
  const bucket = r2();
  return {
    items: await Promise.all(created.map(async (m) => ({
      id: m.id, kind: m.kind,
      put: Object.fromEntries(await Promise.all(uploadFiles(m).map(async (f) => [f, await sign(bucket, key(m, f), "PUT", 1800)]))),
    }))),
  };
}

async function mediaDone(tenantId: string, id: string, body: Record<string, unknown>) {
  const s = db();
  const m: MediaRow | null = must(await s.from("kmu_media").select(MEDIA_COLS).eq("id", id).eq("tenant_id", tenantId).maybeSingle());
  if (!m) throw new UserError("Datei nicht gefunden.");
  if (m.status !== "uploading") return { status: m.status };
  const bucket = r2();
  const sizes = await Promise.all(uploadFiles(m).map((f) => exists(bucket, fetch, key(m, f))));
  if (sizes.some((n) => n === null)) throw new UserError("Der Upload ist nicht vollständig angekommen. Bitte nochmals hochladen.");
  const bytes = sizes.reduce((a: number, n) => a + (n ?? 0), 0);
  const limit = m.kind === "video" ? MAX_VIDEO_BYTES : 2 * MAX_IMAGE_BYTES;
  if (bytes > limit) {
    await remove(bucket, fetch, uploadFiles(m).map((f) => key(m, f)));
    must(await s.from("kmu_media").update({ status: "deleted" }).eq("id", m.id));
    throw new UserError("Die Datei ist zu gross.");
  }
  const dim = (k: string) => { const n = Math.round(Number(body[k] ?? 0)); return n > 0 && n < 20000 ? n : null; };
  const patch = m.kind === "image" ? { status: "ready", bytes, width: dim("width"), height: dim("height") } : { status: "uploaded", bytes };
  must(await s.from("kmu_media").update(patch).eq("id", m.id).eq("status", "uploading"));
  return { status: patch.status };
}

async function mediaUrls(tenantId: string) {
  const rows: MediaRow[] = must(await db().from("kmu_media").select(MEDIA_COLS).eq("tenant_id", tenantId).neq("status", "uploading")
    .order("created_at", { ascending: false }).limit(300));
  const bucket = r2();
  return { items: await Promise.all(rows.map(async (m) => ({ id: m.id, ...(m.status === "failed" ? {} : await urls(bucket, m)) }))) };
}

async function mediaDelete(tenantId: string, id: string) {
  const s = db();
  const m: MediaRow | null = must(await s.from("kmu_media").select(MEDIA_COLS).eq("id", id).eq("tenant_id", tenantId).maybeSingle());
  if (!m || m.status === "deleted") return { ok: true };
  const busy = must(await s.from("kmu_posts").select("id").contains("media_ids", [id]).in("status", OPEN).limit(1));
  if (busy.length) throw new UserError("Diese Datei gehört zu einem freigegebenen Beitrag. Zuerst die Freigabe zurücknehmen.");
  must(await s.from("kmu_posts").update({ status: "rejected", rejected_at: new Date().toISOString(), feedback: "Foto oder Video gelöscht." })
    .contains("media_ids", [id]).in("status", ["proposed", "failed"]));
  await remove(r2(), fetch, allFiles(m).map((f) => key(m, f)));
  must(await s.from("kmu_media").update({ status: "deleted" }).eq("id", id));
  return { ok: true };
}

// ---------- gaming PC ----------
async function workerNext() {
  const job: MediaRow | undefined = must(await db().rpc("kmu_claim_video")).at?.(0);
  if (!job) return { job: null };
  const bucket = r2();
  return {
    job: {
      id: job.id, tenant_id: job.tenant_id, ext: job.ext, bytes: job.bytes,
      get: await sign(bucket, key(job, `orig.${job.ext}`), "GET", 7200),
      put: Object.fromEntries(await Promise.all(VIDEO_OUT.map(async (f) => [f, await sign(bucket, key(job, f), "PUT", 7200)]))),
    },
  };
}

async function workerDone(body: Record<string, unknown>) {
  const id = String(body.id ?? "");
  const s = db();
  const m: MediaRow | null = must(await s.from("kmu_media").select(MEDIA_COLS).eq("id", id).eq("status", "processing").maybeSingle());
  if (!m) throw new UserError("Kein laufender Auftrag mit dieser Nummer.");
  const bucket = r2();
  let patch: Record<string, unknown>;
  if (body.ok === true) {
    const sizes = await Promise.all(VIDEO_OUT.map((f) => exists(bucket, fetch, key(m, f))));
    if (sizes.some((n) => n === null)) throw new UserError("Nicht alle Dateien sind angekommen.");
    const num = (k: string) => { const n = Number(body[k]); return Number.isFinite(n) && n > 0 ? n : null; };
    patch = {
      status: "ready", error: null, bytes: sizes.reduce((a: number, n) => a + (n ?? 0), 0),
      width: num("width"), height: num("height"), duration_s: num("duration_s"), has_audio: body.has_audio === true,
    };
  } else {
    patch = { status: "failed", error: String(body.error ?? "Das Video liess sich nicht umwandeln.").slice(0, 300) };
  }
  await remove(bucket, fetch, [key(m, `orig.${m.ext}`)]);   // the original is not needed any more either way
  must(await s.from("kmu_media").update(patch).eq("id", id));
  return { ok: true };
}

const SIGNUPS_PER_DAY = 20, CLUBS_PER_DAY = 10;
const CRON_OPS = new Set(["publish", "refresh-tokens", "weekly"]);
const ADMIN_OPS = new Set(["clubs", "set-active", "invite", "add-member", "publish-now", "worker-next", "worker-done", "supabase-usage"]);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const url = new URL(req.url);
  if (req.method === "GET") {
    if (url.searchParams.has("state")) return instagramCallback(url);
    return json({ ok: true, service: "kmu" });
  }
  if (req.method !== "POST") return json({ error: "Nur POST." }, 405);
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: "Ungültige Anfrage." }, 400); }
  const op = String(body.op ?? "");

  try {
    // ---------- cron ----------
    if (sameSecret(req.headers.get("x-cron-secret") ?? "", env("SOCIAL_CRON_SECRET"))) {
      if (!CRON_OPS.has(op)) return json({ error: "Unbekannte Aufgabe." }, 400);
      if (op === "publish") return json({ results: await publishDue(deps()) });
      if (op === "refresh-tokens") {
        // Unified login tokens do not expire; one that does (a configuration with an end date) cannot be renewed: list it
        const results = must(await db().from("kmu_tenants").select("id, name").not("ig_user_id", "is", null)
          .lt("token_expires_at", new Date(Date.now() + 20 * 86400_000).toISOString())).map((t: { id: string; name: string }) => ({ id: t.id, status: "reconnect", error: `${t.name}: Instagram bald neu verbinden.` }));
        const tidy = await sweep().catch((err) => ({ error: germanError(err) }));
        return json({ results, tidy });
      }
      // weekly: proposals for next week, one customer after the other
      const { data: tenants } = await db().from("kmu_tenants").select("id, name").eq("active", true).not("ig_user_id", "is", null);
      const results = [];
      const started = Date.now();
      for (const t of tenants ?? []) {
        if (Date.now() - started > 110_000) { results.push({ tenant: t.name, status: "später" }); continue; }
        try {
          let r = { created: 0, remaining: 1 };
          let made = 0;
          while (r.remaining > 0 && Date.now() - started < 110_000) {
            r = await propose(aiDeps(), t.id, nextWeek(new Date()), { perCall: 1 });
            made += r.created;
            if (!r.created) break;
          }
          results.push({ tenant: t.name, created: made, remaining: r.remaining });
        } catch (err) { results.push({ tenant: t.name, error: err instanceof Error ? err.message : String(err) }); }
      }
      return json({ results });
    }

    // ---------- self sign-up (public): create the login, the code mail comes from Supabase Auth ----------
    if (op === "signup") {
      const email = String(body.email ?? "").trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(email) || email.length > 200) throw new UserError("Bitte eine gültige E-Mail-Adresse.");
      const today = Number(must(await db().rpc("kmu_signups_today")) ?? 0);
      if (today >= SIGNUPS_PER_DAY) throw new UserError("Heute sind schon viele neue Konten dazugekommen. Bitte morgen nochmals oder bei QNH melden.");
      const r = await db().auth.admin.createUser({ email, email_confirm: true });
      // an existing account is fine too, and the answer is the same: nobody can find out who has an account
      if (r.error && !/already|registered|exists/i.test(r.error.message)) throw new Error(r.error.message);
      return json({ ok: true });
    }

    const me = await caller(req);
    if (!me) return json({ error: "Bitte anmelden." }, 401);
    if (ADMIN_OPS.has(op) && !(await me.isAdmin())) return json({ error: "Nur für QNH." }, 403);
    const tenantId = String(body.tenant_id ?? "");
    const needTenant = async () => { if (!(await me.canAccess(tenantId))) throw new UserError("Kein Zugriff auf dieses Konto."); };
    // self-made clubs wait until QNH approves them (Christoph 29.12.2026): no AI, no Instagram before that
    const needActive = async () => {
      await needTenant();
      const { data } = await db().from("kmu_tenants").select("active").eq("id", tenantId).maybeSingle();
      if (!data?.active && !(await me.isAdmin())) throw new UserError("Euer Verein wartet noch auf die Freischaltung durch QNH. Ihr seht es in der App, sobald es losgeht.");
    };

    switch (op) {
      case "create-club": {
        // one club per person, at most CLUBS_PER_DAY new ones for everybody; smaller AI limits than the pilot
        const name = String(body.name ?? "").trim().slice(0, 120);
        if (!name) throw new UserError("Bitte den Namen des Vereins angeben.");
        const s = db();
        const { count: mine } = await s.from("kmu_members").select("tenant_id", { count: "exact", head: true }).eq("user_id", me.id);
        if ((mine ?? 0) > 0) throw new UserError("Du hast schon einen Verein. Weitere richtet QNH ein.");
        const { count: fresh } = await s.from("kmu_tenants").select("id", { count: "exact", head: true }).gt("created_at", new Date(Date.now() - 86400_000).toISOString());
        if ((fresh ?? 0) >= CLUBS_PER_DAY) throw new UserError("Heute sind schon viele Vereine dazugekommen. Bitte morgen nochmals.");
        const t = must(await s.from("kmu_tenants").insert({ name, active: false, monthly_budget_usd: 3, ai_per_day: 10, profile: { branche: "Verein" } }).select("id").single());
        must(await s.from("kmu_members").insert({ tenant_id: t.id, user_id: me.id, role: "owner" }));
        return json({ tenant_id: t.id });
      }
      case "generate": {
        await needActive();
        const now = new Date();
        let after: Date | null = null;
        if (body.more === true) {
          const { data: last } = await db().from("kmu_posts").select("scheduled_at").eq("tenant_id", tenantId)
            .in("status", ["proposed", "approved", "publishing", "published"]).gt("scheduled_at", now.toISOString())
            .order("scheduled_at", { ascending: false }).limit(1);
          after = last?.[0]?.scheduled_at ? new Date(last[0].scheduled_at) : null;
        }
        const from = typeof body.from === "string" && !Number.isNaN(Date.parse(body.from)) ? new Date(body.from) : null;
        const range = planRange(now, { from, after });
        if (!range) throw new UserError(`Weiter als ${MAX_WEEKS} Wochen im Voraus plant CluPdraft nicht. Bald geht es wieder weiter.`);
        // 2 captions per call (10 to 30 s each); the app calls again with the same «from» while «remaining» > 0
        const r = await propose(aiDeps(), tenantId, range, { perCall: 2 });
        await db().from("kmu_activity").insert({ tenant_id: tenantId, kind: "generate", user_id: me.id });
        return json({ ...r, from: range.from.toISOString(), to: range.to.toISOString() });
      }
      case "event": {
        await needActive();
        const r = await planEvent(aiDeps(), tenantId, (body.event ?? {}) as Record<string, unknown>);
        await db().from("kmu_activity").insert({ tenant_id: tenantId, kind: "generate", user_id: me.id });
        return json(r);
      }
      case "rewrite": {
        const postId = String(body.post_id ?? "");
        if (!UUID.test(postId)) throw new UserError("Kein Zugriff auf diesen Beitrag.");
        const { data: post } = await db().from("kmu_posts").select("tenant_id").eq("id", postId).maybeSingle();
        if (!post || !(await me.canAccess(post.tenant_id))) throw new UserError("Kein Zugriff auf diesen Beitrag.");
        const r = await rewrite(aiDeps(), postId, String(body.feedback ?? ""), body.new_media === true || body.new_photo === true);
        await db().from("kmu_activity").insert({ tenant_id: post.tenant_id, kind: "rewrite", user_id: me.id, post_id: postId });
        return json(r);
      }
      case "media-upload": {
        await needTenant();
        const { data: t } = await db().from("kmu_tenants").select("active").eq("id", tenantId).maybeSingle();
        if (!t?.active && !(await me.isAdmin())) {
          const { count } = await db().from("kmu_media").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId);
          const problem = waitingRoom(count ?? 0, Array.isArray(body.items) ? body.items.length : 0);
          if (problem) throw new UserError(problem);
        }
        return json(await mediaUpload(tenantId, body.items));
      }
      case "media-done": await needTenant(); return json(await mediaDone(tenantId, String(body.id ?? ""), body));
      case "media-urls": await needTenant(); return json(await mediaUrls(tenantId));
      case "media-delete": await needTenant(); return json(await mediaDelete(tenantId, String(body.id ?? "")));
      case "stats": {
        await needTenant();
        const s = db();
        const [{ data: t }, { data: token }] = await Promise.all([
          s.from("kmu_tenants").select("ig_user_id").eq("id", tenantId).single(),
          s.rpc("kmu_token", { p_tenant: tenantId }),
        ]);
        if (!t?.ig_user_id || !token) throw new UserError("Instagram ist noch nicht verbunden.");
        return json(await accountStats(fetch, token, t.ig_user_id, new Date()));
      }
      case "instagram-url": {
        await needActive();
        if (!env("KMU_IG_APP_ID") || !env("KMU_IG_APP_SECRET") || !env("KMU_IG_CONFIG_ID")) throw new UserError("Die Instagram-App ist noch nicht eingerichtet (QNH).");
        const s = db();
        const nonce = newState();
        await s.from("kmu_oauth").delete().lt("created_at", new Date(Date.now() - 86400_000).toISOString());
        must(await s.from("kmu_oauth").insert({ nonce, tenant_id: tenantId, user_id: me.id }));
        return json({ url: authUrl(env("KMU_IG_APP_ID"), env("KMU_IG_CONFIG_ID"), redirectUri(), nonce) });
      }
      case "instagram-finish": return json(await instagramFinish(me.id, String(body.state ?? ""), String(body.code ?? "")));
      case "instagram-disconnect": {
        await needTenant();
        must(await db().rpc("kmu_forget_token", { p_tenant: tenantId }));
        return json({ ok: true });
      }
      case "invite":
      case "add-member": {
        const email = String(body.email ?? "").trim().toLowerCase();
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new UserError("Bitte eine gültige E-Mail-Adresse.");
        const name = String(body.name ?? "").trim();
        if (op === "invite" && !name) throw new UserError("Bitte den Namen der Firma angeben.");
        if (op === "add-member" && !UUID.test(tenantId)) throw new UserError("Bitte zuerst eine Firma wählen.");
        const uid = await userIdFor(email);   // first the person: if that fails, no empty firm is left behind
        const s = db();
        const tid = op === "invite" ? must(await s.from("kmu_tenants").insert({ name }).select("id").single()).id : tenantId;
        must(await s.from("kmu_members").upsert({ tenant_id: tid, user_id: uid, role: op === "invite" ? "owner" : "member" }));
        return json({ tenant_id: tid });
      }
      case "clubs": {
        // QNH: who owns which club (the e-mail lives in Auth, the app cannot read it)
        const s = db();
        const members: { tenant_id: string; user_id: string; role: string }[] = must(await s.from("kmu_members").select("tenant_id, user_id, role"));
        const ids = [...new Set(members.map((m) => m.user_id))];
        const mail = new Map<string, string>();
        await Promise.all(ids.map(async (id) => { const { data } = await s.auth.admin.getUserById(id); if (data?.user?.email) mail.set(id, data.user.email); }));
        const out: Record<string, string[]> = {};
        for (const m of members) (out[m.tenant_id] ??= []).push(mail.get(m.user_id) ?? "?");
        return json({ emails: out });
      }
      case "set-active": {
        if (!UUID.test(tenantId)) throw new UserError("Unbekannter Verein.");
        const active = body.active === true;
        // «blocked» tells the club apart from one still waiting; the customer cannot turn active on, so the mark is only for the text
        const { data: row } = await db().from("kmu_tenants").select("profile").eq("id", tenantId).maybeSingle();
        const profile = { ...(row?.profile ?? {}), blocked: !active };
        must(await db().from("kmu_tenants").update({ active, profile }).eq("id", tenantId));
        return json({ tenant_id: tenantId, active });
      }
      case "publish-now": return json({ results: await publishDue(deps(), String(body.post_id ?? "")) });
      case "supabase-usage": return json({ ...meters(must(await db().rpc("kmu_supabase_usage"))), at: new Date().toISOString() });
      case "worker-next": return json(await workerNext());
      case "worker-done": return json(await workerDone(body));
      default:
        return json({ error: "Unbekannte Aufgabe." }, 400);
    }
  } catch (err) {
    if (err instanceof UserError) return json({ error: err.message }, 400);
    console.error(op, err);
    const msg = err instanceof Anthropic.APIError ? "Die KI ist gerade nicht erreichbar. Bitte in ein paar Minuten nochmals versuchen." : germanError(err);
    return json({ error: msg }, 500);
  }
});
