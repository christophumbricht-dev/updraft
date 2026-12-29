// Photos and videos in Cloudflare R2 (the studio's bucket, folder kmu/<tenant>/<media id>/). Only this function signs URLs.
//   image: feed.jpg (cropped 4:5 to 1.91:1, max 1440, for posts, carousels and the AI) · story.jpg (uncropped, max 1920)
//   video: orig.<ext> (as uploaded, deleted after converting) → video.mp4 (H.264/AAC, made by the gaming PC) · f1/f2/f3.jpg (stills)
// After the last post with a video is online, video.mp4, f2 and f3 are deleted; f1.jpg stays as a small picture for the history.
import { r2Presign } from "./sigv4.js";
import type { FetchFn } from "./graph.ts";

export type R2 = { accountId: string; jurisdiction: string; bucket: string; accessKeyId: string; secretAccessKey: string };
export type MediaRow = {
  id: string; tenant_id: string; kind: "image" | "video"; status: string; ext: string;
  duration_s: number | null; note: string; used_count: number; last_used_at: string | null; created_at: string; bytes?: number;
};

export function r2FromEnv(env: (k: string) => string): R2 | null {
  const r = {
    accountId: env("R2_ACCOUNT_ID").trim(), bucket: env("R2_BUCKET").trim(),
    accessKeyId: env("R2_ACCESS_KEY_ID").trim(), secretAccessKey: env("R2_SECRET_ACCESS_KEY").trim(),
    jurisdiction: env("R2_JURISDICTION").trim().toLowerCase(),
  };
  if (!r.accountId || !r.bucket || !r.accessKeyId || !r.secretAccessKey) return null;
  if (r.jurisdiction && !/^[a-z]{2,10}$/.test(r.jurisdiction)) return null;
  return r;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function key(m: { tenant_id: string; id: string }, file: string): string {
  if (!UUID.test(m.tenant_id) || !UUID.test(m.id) || !/^[a-z0-9]{1,12}\.[a-z0-9]{2,4}$/.test(file)) throw new Error("bad media key");
  return `kmu/${m.tenant_id}/${m.id}/${file}`;
}

export const VIDEO_EXT = new Set(["mp4", "mov", "m4v", "webm", "3gp"]);
export const MAX_VIDEO_BYTES = 600 * 1024 * 1024;   // a 4K phone video of about 3 minutes
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

// the files the browser uploads for a new medium
export const uploadFiles = (m: { kind: string; ext: string }) => (m.kind === "image" ? ["feed.jpg", "story.jpg"] : [`orig.${m.ext}`]);
// what the gaming PC writes
export const VIDEO_OUT = ["video.mp4", "f1.jpg", "f2.jpg", "f3.jpg"];

export const sign = (r2: R2, k: string, method: "GET" | "PUT" | "DELETE" | "HEAD" = "GET", expires = 3600): Promise<string> =>
  r2Presign({ ...r2, key: k, method, expires });

export async function exists(r2: R2, fetchFn: FetchFn, k: string): Promise<number | null> {
  const r = await fetchFn(await sign(r2, k, "HEAD", 60), { method: "HEAD" });
  if (!r.ok) return null;
  return Number(r.headers.get("content-length") ?? 0);
}

export async function remove(r2: R2, fetchFn: FetchFn, keys: string[]): Promise<void> {
  await Promise.all(keys.map(async (k) => {
    const r = await fetchFn(await sign(r2, k, "DELETE", 60), { method: "DELETE" });
    if (!r.ok && r.status !== 404) throw new Error(`R2 delete ${r.status}`);
  }));
}

// every file a medium can have (for deleting it completely)
export const allFiles = (m: { kind: string; ext: string }) =>
  m.kind === "image" ? ["feed.jpg", "story.jpg"] : [`orig.${m.ext}`, ...VIDEO_OUT];

// what the app shows and what Instagram fetches
export async function urls(r2: R2, m: MediaRow, expires = 3600) {
  if (m.kind === "image") return { thumb: await sign(r2, key(m, "feed.jpg"), "GET", expires), story: await sign(r2, key(m, "story.jpg"), "GET", expires) };
  const thumb = ["ready", "deleted"].includes(m.status) ? await sign(r2, key(m, "f1.jpg"), "GET", expires) : null;
  const video = m.status === "ready" ? await sign(r2, key(m, "video.mp4"), "GET", expires) : null;
  return { thumb, video };
}

// bytes of a still for the AI (feed.jpg, or the stills of a video)
export async function stills(r2: R2, fetchFn: FetchFn, m: MediaRow): Promise<string[]> {
  const files = m.kind === "image" ? ["feed.jpg"] : ["f1.jpg", "f2.jpg", "f3.jpg"];
  const out: string[] = [];
  for (const f of files) {
    const r = await fetchFn(await sign(r2, key(m, f), "GET", 300));
    if (!r.ok) continue;
    const bytes = new Uint8Array(await r.arrayBuffer());
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    out.push(btoa(bin));
  }
  if (!out.length) throw new Error("Ein Foto oder Video liess sich nicht laden. Bitte unter «Medien» prüfen.");
  return out;
}

// a club that QNH has not approved yet may keep only this many files (Christoph 29.12.2026: strangers can sign up)
export const MAX_FILES_WAITING = 30;
export function waitingRoom(have: number, adding: number): string | null {
  return have + adding > MAX_FILES_WAITING
    ? `Vor der Freischaltung gehen höchstens ${MAX_FILES_WAITING} Fotos und Videos${have < MAX_FILES_WAITING ? `, noch ${MAX_FILES_WAITING - have}` : ""}. Nach der Freischaltung gibt es mehr Platz.`
    : null;
}
