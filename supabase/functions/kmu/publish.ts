// Publishes approved, due posts to Instagram: post (photo), carousel (2 to 10 photos), reel (video), story (photo or video).
// Container → Instagram processes it → media_publish. The container id and the media id are saved at once, so a post never
// goes out twice. Videos can take minutes at Instagram: the post stays «publishing» and the next run (every 10 min) goes on.
// After a post with a video is online and no other open post needs that video, the video is deleted (Christoph 3.12.2026).
import { graph, GraphError, GRAPH_HOST, type FetchFn } from "./graph.ts";

export class FinalError extends Error {}

export type Format = "post" | "carousel" | "reel" | "story";
export type Post = {
  id: string; tenant_id: string; status: string; format: Format; scheduled_at: string | null; caption: string; alt_text: string;
  media_ids: string[]; remote_container_id: string | null; remote_children: string[] | null; remote_media_id: string | null;
  attempts: number; runs: number;
  old_containers?: string[] | null;   // containers of earlier approvals (kept by the guard): one may already be online
};
export type Tenant = { id: string; ig_user_id: string | null; ai_label: boolean; token_expires_at?: string | null };
export type Medium = { id: string; kind: "image" | "video"; status: string };
// what Instagram fetches: image → feed (cropped) or story (uncropped) picture; video → the converted mp4
export type Source = { image?: string; video?: string };

export type Store = {
  claim(postId?: string): Promise<Post[]>;
  tenant(id: string): Promise<Tenant>;
  token(tenantId: string): Promise<string | null>;
  update(postId: string, patch: Record<string, unknown>): Promise<void>;
  media(ids: string[]): Promise<Medium[]>;          // in the order of ids
  source(m: Medium, use: "feed" | "story"): Promise<Source>;
  release(post: Post): Promise<void>;               // delete videos nobody needs any more
};
export type Deps = { store: Store; fetch: FetchFn; now: () => Date; sleep: (ms: number) => Promise<void>; deadline?: number; pollMs?: number };
export type Result = { id: string; status: string; error?: string };

export const MAX_ATTEMPTS = 3;
export const MAX_RUNS = 12;   // 12 rounds of 10 minutes: Instagram had 2 hours for a video

export async function publishDue(deps: Deps, postId?: string): Promise<Result[]> {
  const posts = await deps.store.claim(postId);
  const results: Result[] = [];
  for (const post of posts) {
    if (deps.deadline && deps.now().getTime() > deps.deadline) break; // the rest stays «publishing», the next run goes on
    results.push(await publishOne(deps, post));
  }
  return results;
}

const NOT_PROCESSED = "Instagram konnte die Datei nicht verarbeiten. Bitte ein anderes Foto oder Video wählen.";

// container parameters per format
export async function containers(store: Store, post: Post, media: Medium[], aiLabel: boolean) {
  const label = aiLabel ? { is_ai_generated: true } : {};
  const one = media[0];
  if (post.format === "story") {
    const s = await store.source(one, "story");
    return { main: one.kind === "video" ? { media_type: "STORIES", video_url: s.video } : { media_type: "STORIES", image_url: s.image } } as Containers;
  }
  if (post.format === "reel") {
    return { main: { media_type: "REELS", video_url: (await store.source(one, "feed")).video, caption: post.caption, share_to_feed: true, ...label } } as Containers;
  }
  if (post.format === "carousel") {
    const children = await Promise.all(media.map(async (m) => {
      const s = await store.source(m, "feed");
      return m.kind === "video" ? { media_type: "VIDEO", video_url: s.video, is_carousel_item: true } : { image_url: s.image, is_carousel_item: true };
    }));
    return { children, main: { media_type: "CAROUSEL", caption: post.caption, ...label } } as Containers;
  }
  return { main: { image_url: (await store.source(one, "feed")).image, caption: post.caption, alt_text: post.alt_text || undefined, ...label } } as Containers;
}
type Params = Record<string, string | number | boolean | undefined>;
type Containers = { main: Params; children?: Params[] };

async function publishOne(deps: Deps, post: Post): Promise<Result> {
  const { store } = deps;
  try {
    const tenant = await store.tenant(post.tenant_id);
    const token = await store.token(post.tenant_id);
    if (!tenant.ig_user_id || !token) throw new FinalError("Instagram ist nicht verbunden. Bitte unter «Profil» verbinden und den Beitrag neu freigeben.");
    const g = graph(deps.fetch, GRAPH_HOST, token);
    const ig = tenant.ig_user_id;

    if (post.remote_media_id) return await finish(deps, g, post, post.remote_media_id);
    if (post.runs > MAX_RUNS) throw new FinalError("Instagram hat die Datei nach 2 Stunden noch nicht fertig verarbeitet. Bitte nochmals freigeben.");

    let container = post.remote_container_id;
    if (container) {
      const { status_code } = await g.get(container, { fields: "status_code" });
      if (status_code === "PUBLISHED") return await finish(deps, g, post, await findPublished(g, ig, post));
      if (status_code === "EXPIRED") { container = null; post.remote_children = null; }
      if (status_code === "ERROR") throw new FinalError(NOT_PROCESSED);
    }
    if (!container && post.old_containers?.length) {
      // approved again after a failure: if an earlier try did go online, finish that one instead of posting twice
      for (const old of post.old_containers) {
        let code = "";
        try { code = String((await g.get(old, { fields: "status_code" })).status_code ?? ""); } catch (err) { if (!(err instanceof GraphError)) throw err; }
        if (code === "PUBLISHED") return await finish(deps, g, post, await findPublished(g, ig, post, deps.now().getTime() - 7 * 86400_000));
      }
      await store.update(post.id, { old_containers: [] });
      post.old_containers = [];
    }
    if (!container) {
      const limit = await g.get(`${ig}/content_publishing_limit`, { fields: "quota_usage,config" }).catch(() => null);
      const usage = Number(limit?.data?.[0]?.quota_usage ?? 0), total = Number(limit?.data?.[0]?.config?.quota_total ?? 50);
      if (usage >= total) {
        await store.update(post.id, { status: "approved", attempts: Math.max(0, post.attempts - 1), runs: Math.max(0, post.runs - 1), last_error: "Tageslimit von Instagram erreicht. Wird später automatisch veröffentlicht." });
        return { id: post.id, status: "waiting" };
      }
      const media = await store.media(post.media_ids);
      if (media.length !== post.media_ids.length || media.some((m) => m.status !== "ready")) {
        throw new FinalError("Ein Foto oder Video dieses Beitrags ist nicht mehr da. Bitte ein anderes wählen.");
      }
      const c = await containers(store, post, media, tenant.ai_label);
      if (c.children) {
        const ids = post.remote_children ?? [];
        for (const child of c.children.slice(ids.length)) {
          ids.push((await g.post(`${ig}/media`, child)).id as string);
          await store.update(post.id, { remote_children: ids });
        }
        if (!(await ready(deps, g, ids, 3))) {
          await store.update(post.id, { last_error: "Instagram verarbeitet die Dateien noch. Der nächste Durchgang macht weiter." });
          return { id: post.id, status: "processing" };
        }
        c.main.children = ids.join(",");
      }
      container = (await g.post(`${ig}/media`, c.main)).id as string;
      await store.update(post.id, { remote_container_id: container });
    }

    if (!(await ready(deps, g, [container], post.format === "post" ? 6 : 4))) {
      await store.update(post.id, { last_error: "Instagram verarbeitet die Datei noch. Der nächste Durchgang macht weiter." });
      return { id: post.id, status: "processing" };
    }
    const published = await g.post(`${ig}/media_publish`, { creation_id: container });
    await store.update(post.id, { remote_media_id: published.id }); // saved at once: never publish this post again
    return await finish(deps, g, post, published.id);
  } catch (err) {
    return await fail(deps, post, err);
  }
}

// all containers FINISHED (true), still processing after `polls` checks (false), or an error
async function ready(deps: Deps, g: ReturnType<typeof graph>, ids: string[], polls: number): Promise<boolean> {
  for (let i = 0; ; i++) {
    const codes = await Promise.all(ids.map(async (id) => String((await g.get(id, { fields: "status_code" })).status_code)));
    if (codes.some((c) => c === "ERROR" || c === "EXPIRED")) throw new FinalError(NOT_PROCESSED);
    if (codes.every((c) => c === "FINISHED" || c === "PUBLISHED")) return true;
    if (i >= polls - 1) return false;
    await deps.sleep(deps.pollMs ?? 5000);
  }
}

// the container says PUBLISHED, but we never got the id: find our post (same start of the caption, after the planned time)
async function findPublished(g: ReturnType<typeof graph>, ig: string, post: Post, after?: number): Promise<string> {
  const list = await g.get(post.format === "story" ? `${ig}/stories` : `${ig}/media`, { fields: "id,timestamp,caption", limit: 10 });
  const since = after ?? new Date(post.scheduled_at ?? 0).getTime() - 60_000;
  const start = post.caption.trim().slice(0, 40);
  const match = (list?.data ?? []).find((m: { timestamp: string; caption?: string }) =>
    new Date(m.timestamp).getTime() >= since && (!start || String(m.caption ?? "").trim().startsWith(start)));
  if (!match) throw new FinalError("Instagram meldet den Beitrag als veröffentlicht, er ist aber nicht auffindbar. Bitte auf Instagram nachsehen.");
  return match.id;
}

async function finish(deps: Deps, g: ReturnType<typeof graph>, post: Post, mediaId: string): Promise<Result> {
  let permalink: string | null = null;
  try { permalink = (await g.get(mediaId, { fields: "permalink" }))?.permalink ?? null; } catch { /* the post is online anyway */ }
  await deps.store.update(post.id, { status: "published", published_at: deps.now().toISOString(), remote_media_id: mediaId, permalink, last_error: null });
  try { await deps.store.release(post); } catch (err) { console.error("release", post.id, err); } // the weekly run catches what is left
  return { id: post.id, status: "published" };
}

export function germanError(err: unknown): string {
  if (err instanceof GraphError) {
    if (err.code === 190) return "Die Verbindung zu Instagram ist abgelaufen. Bitte unter «Profil» neu verbinden.";
    if (err.code === 4 || err.code === 17 || err.code === 32) return "Instagram bremst gerade (zu viele Anfragen). Wird später nochmals versucht.";
    return `Instagram: ${err.message}`;
  }
  return err instanceof Error ? err.message : String(err);
}

async function fail(deps: Deps, post: Post, err: unknown): Promise<Result> {
  const msg = germanError(err);
  const final = err instanceof FinalError || (err instanceof GraphError && err.code === 190) || post.attempts >= MAX_ATTEMPTS;
  await deps.store.update(post.id, final
    ? { status: "failed", last_error: msg }
    : { status: "approved", last_error: `${msg} (Versuch ${post.attempts} von ${MAX_ATTEMPTS}, nächster in 10 Minuten)` });
  return { id: post.id, status: final ? "failed" : "retry", error: msg };
}
