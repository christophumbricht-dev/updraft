// Data access. Every call runs with the signed-in person's own session; the database rules (RLS) decide what they see.
// The browser never holds a secret key: only the public URL and anon key of QNH Core.
// Photos and videos go straight from the phone to Cloudflare R2 with one-time upload links from the server.
import { createClient } from "@supabase/supabase-js";
import { cropFor, fitFor } from "./logic.js";

const URL_ = import.meta.env.VITE_SUPABASE_URL;
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;
export const configured = Boolean(URL_ && KEY);
export const sb = configured
  ? createClient(URL_, KEY, { auth: { storageKey: "kmu-social", persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } })
  : null;

// what Supabase says in English, for customers in German (unknown messages stay as they are)
export function german(msg) {
  const m = String(msg ?? "");
  if (/token has expired or is invalid|otp.*(expired|invalid)/i.test(m)) return "Der Code stimmt nicht oder ist abgelaufen. Bitte den neusten Code aus der E-Mail nehmen oder einen neuen anfordern.";
  if (/for security purposes|rate limit|too many requests/i.test(m)) return "Zu viele Versuche. Bitte eine Minute warten, dann nochmals.";
  if (/kmu_posts_slot/.test(m)) return "Zu dieser Zeit ist schon ein Beitrag in diesem Format geplant. Bitte eine andere Zeit wählen.";
  if (/violates check constraint/i.test(m)) return "Der Text ist zu lang oder ungültig. Bitte kürzen.";
  if (/failed to fetch|network ?error|load failed/i.test(m)) return "Keine Verbindung. Bitte Internet prüfen und nochmals versuchen.";
  return m;
}
const must = ({ data, error }) => { if (error) throw new Error(german(error.message)); return data; };

// ---------- sign-in: link or 6-digit code from the e-mail, no self sign-up ----------
export async function session() { return (await sb.auth.getSession()).data.session; }
export async function sendLink(email) {
  let { error } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: false, emailRedirectTo: location.origin + location.pathname } });
  if (error && /signups not allowed|not found/i.test(error.message)) {
    // new here: the server creates the login (signups are off for QNH Core), then the code mail goes out
    await call("signup", { email });
    ({ error } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: false, emailRedirectTo: location.origin + location.pathname } }));
  }
  if (error) throw new Error(german(error.message));
}
export async function verifyCode(email, token) { must(await sb.auth.verifyOtp({ email, token, type: "email" })); }
export async function signOut() { await sb.auth.signOut({ scope: "local" }); }

// ---------- Edge Function ----------
export async function call(op, body = {}) {
  const { data, error } = await sb.functions.invoke("kmu", { body: { op, ...body } });
  if (error) {
    let msg = error.message;
    try { msg = (await error.context.json()).error ?? msg; } catch { /* keep */ }
    throw new Error(german(msg));
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

// ---------- reads ----------
export const isAdmin = async () => (await sb.rpc("is_qnh_admin")).data === true;
export const tenants = async () => must(await sb.from("kmu_tenants").select("*").order("name"));
// open posts and those of the last 6 weeks (older ones only count for the numbers)
export const posts = async (tenantId) => must(await sb.from("kmu_posts").select("*").eq("tenant_id", tenantId)
  .or(`scheduled_at.gte.${new Date(Date.now() - 42 * 86400000).toISOString()},status.in.(proposed,approved,publishing,failed)`)
  .order("scheduled_at", { ascending: true }).limit(300));
export const allPosts = async (tenantId) => must(await sb.from("kmu_posts").select("id, status, edited, replaces, approved_at, rejected_at, created_at, scheduled_at, published_at")
  .eq("tenant_id", tenantId).limit(5000));
export const media = async (tenantId) => must(await sb.from("kmu_media").select("*").eq("tenant_id", tenantId).neq("status", "deleted").order("created_at", { ascending: false }).limit(300));
export const activity = async (tenantId) => must(await sb.from("kmu_activity").select("kind, at, post_id").eq("tenant_id", tenantId).order("at", { ascending: false }).limit(2000));
export const usage = async (tenantId) => must(await sb.from("kmu_usage").select("cost_usd, at, kind").eq("tenant_id", tenantId).order("at", { ascending: false }).limit(2000));

// links to pictures and videos: valid 1 hour, renewed after 50 minutes or when something new is there
let urlCache = { tenant: null, at: 0, map: {} };
export async function mediaUrls(tenantId, ids = []) {
  const fresh = urlCache.tenant === tenantId && Date.now() - urlCache.at < 50 * 60000;
  if (!fresh || ids.some((id) => !urlCache.map[id]?.thumb)) {
    const { items } = await call("media-urls", { tenant_id: tenantId });
    urlCache = { tenant: tenantId, at: Date.now(), map: Object.fromEntries(items.map((m) => [m.id, m])) };
  }
  return urlCache.map;
}
export const forgetUrls = () => { urlCache.at = 0; };

// ---------- writes (column rights and the guard in the database check everything again) ----------
export const updatePost = async (id, patch) => must(await sb.from("kmu_posts").update(patch).eq("id", id).select().single());
export const updateTenant = async (id, patch) => must(await sb.from("kmu_tenants").update(patch).eq("id", id).select().single());
export const updateMedia = async (id, patch) => must(await sb.from("kmu_media").update(patch).eq("id", id));
export const deleteMedia = async (tenantId, id) => { await call("media-delete", { tenant_id: tenantId, id }); forgetUrls(); };
export const logOpen = async (tenantId) => { await sb.from("kmu_activity").insert({ tenant_id: tenantId, kind: "open" }); };

// ---------- upload ----------
async function jpeg(bitmap, c) {
  const canvas = document.createElement("canvas");
  canvas.width = c.dw; canvas.height = c.dh;
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, c.sx, c.sy, c.sw, c.sh, 0, 0, c.dw, c.dh);
  const blob = await new Promise((res) => canvas.toBlob(res, "image/jpeg", 0.86));
  if (!blob) throw new Error("Zu wenig Speicher für dieses Foto. Bitte weniger Fotos auf einmal hochladen.");
  return blob;
}
// a photo from the phone → feed picture (cropped for Instagram) and story picture (whole photo)
async function prepareImage(file) {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => createImageBitmap(file)).catch(() => null); // older Safari: without options
  if (!bitmap) throw new Error(`«${file.name}» ist kein lesbares Bild.`);
  try {
    const c = cropFor(bitmap.width, bitmap.height);
    if (c.dw < 320) throw new Error(`«${file.name}» ist zu klein (mindestens 320 Pixel breit).`);
    const files = { "feed.jpg": await jpeg(bitmap, c), "story.jpg": await jpeg(bitmap, fitFor(bitmap.width, bitmap.height)) };
    return { kind: "image", ext: "jpg", files, width: c.dw, height: c.dh };
  } finally { bitmap.close?.(); }
}
const VIDEO_EXT = { "video/mp4": "mp4", "video/quicktime": "mov", "video/x-m4v": "m4v", "video/webm": "webm", "video/3gpp": "3gp" };
function prepareVideo(file) {
  const ext = VIDEO_EXT[file.type] ?? file.name.split(".").pop()?.toLowerCase();
  if (!Object.values(VIDEO_EXT).includes(ext)) throw new Error(`«${file.name}»: dieses Videoformat geht nicht. Bitte MP4 oder MOV.`);
  if (file.size > 600 * 1024 * 1024) throw new Error(`«${file.name}» ist zu gross (höchstens 600 MB, etwa 3 Minuten).`);
  return { kind: "video", ext, files: { [`orig.${ext}`]: file } };
}

// one file after the other (phones have little memory); onStep(done, total) for the progress text
export async function upload(tenantId, list, onStep = () => {}) {
  let ok = 0;
  const errors = [];
  for (const file of list) {
    try {
      const item = file.type.startsWith("video/") || /\.(mov|mp4|m4v|webm|3gp)$/i.test(file.name) ? prepareVideo(file) : await prepareImage(file);
      const bytes = Object.values(item.files).reduce((a, b) => a + b.size, 0);
      const { items: [slot] } = await call("media-upload", { tenant_id: tenantId, items: [{ kind: item.kind, ext: item.ext, bytes }] });
      for (const [name, blob] of Object.entries(item.files)) {
        const r = await fetch(slot.put[name], { method: "PUT", body: blob, headers: { "Content-Type": blob.type || "application/octet-stream" } });
        if (!r.ok) throw new Error(`«${file.name}» kam nicht an (${r.status}). Bitte nochmals versuchen.`);
      }
      await call("media-done", { tenant_id: tenantId, id: slot.id, width: item.width, height: item.height });
      ok++;
    } catch (err) { errors.push(err.message); }
    onStep(ok + errors.length, list.length);
  }
  forgetUrls();
  return { ok, errors };
}

export function onChanges(tenantId, fn) {
  const ch = sb.channel(`kmu-${tenantId}`)
    .on("postgres_changes", { event: "*", schema: "public", table: "kmu_posts", filter: `tenant_id=eq.${tenantId}` }, fn)
    .on("postgres_changes", { event: "*", schema: "public", table: "kmu_media", filter: `tenant_id=eq.${tenantId}` }, fn)
    .subscribe();
  return () => sb.removeChannel(ch);
}
