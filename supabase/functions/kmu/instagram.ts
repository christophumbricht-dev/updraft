// «Instagram verbinden»: Meta's «Unified login» (Facebook Login for Business with a configuration), own Meta app «Updraft».
// New Meta apps no longer get «Instagram Login» (seen 3.12.2026 in the app dashboard), so this is the only way.
// The customer signs in at Facebook/Instagram and picks the Instagram account; Meta sends the browser back to this
// function with a code, the function swaps it for a system-user token that does not expire and keeps it in Vault.
// The token never reaches the browser. All calls go to graph.facebook.com; no Facebook Page is needed.
import { GRAPH_HOST, GRAPH_VERSION, GraphError, scrubToken, type FetchFn } from "./graph.ts";

// set in the configuration in the Meta app (not in the login link: with config_id a scope parameter is refused)
export const SCOPES = ["instagram_basic", "instagram_content_publish", "instagram_manage_insights"];

export function authUrl(appId: string, configId: string, redirectUri: string, state: string): string {
  const u = new URL(`https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth`);
  u.searchParams.set("client_id", appId);
  u.searchParams.set("config_id", configId);
  u.searchParams.set("redirect_uri", redirectUri);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("override_default_response_type", "true");
  u.searchParams.set("state", state);
  return u.toString();
}

// ---------- state: a one-time random value, stored with the customer and the person who started it ----------
// (table kmu_oauth; the callback takes it out again, so a link works once and only for 30 minutes)
export function newState(): string {
  const b = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export const STATE_RE = /^[A-Za-z0-9_-]{32}$/;
export const STATE_MAX_AGE_MS = 30 * 60_000;

async function readJson(res: Response) {
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body?.error || body?.error_message) {
    const msg = body?.error?.message ?? body?.error_message ?? `HTTP ${res.status}`;
    throw new GraphError(scrubToken(String(msg)), res.status, body?.error?.code ?? body?.code);
  }
  return body;
}
const get = async (fetchFn: FetchFn, path: string, params: Record<string, string>) => {
  const u = new URL(`${GRAPH_HOST}/${GRAPH_VERSION}/${path}`);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  let res: Response;
  try {
    res = await fetchFn(u, { method: "GET", signal: AbortSignal.timeout(20_000) });
  } catch (err) {
    // the URL holds client_secret or the app token: a network error must never quote it
    throw new Error(`Keine Verbindung zu Meta (${scrubToken(err instanceof Error ? err.message : String(err)).slice(0, 200)}).`);
  }
  return readJson(res);
};

// code → token → granted permissions and expiry → the Instagram account the customer shared
export async function connect(fetchFn: FetchFn, o: { appId: string; appSecret: string; redirectUri: string; code: string }) {
  const t = await get(fetchFn, "oauth/access_token", {
    client_id: o.appId, client_secret: o.appSecret, redirect_uri: o.redirectUri, code: o.code.replace(/#_$/, ""),
  });
  const token = String(t.access_token ?? "");
  if (!token) throw new GraphError("Meta hat keinen Schlüssel geschickt. Bitte nochmals verbinden.", 400);

  // what was really granted, and until when (0 = never expires)
  const dbg = (await get(fetchFn, "debug_token", { input_token: token, access_token: `${o.appId}|${o.appSecret}` }))?.data ?? {};
  const granted: string[] = Array.isArray(dbg.scopes) ? dbg.scopes : [];
  const missing = granted.length ? SCOPES.filter((s) => !granted.includes(s)) : [];
  if (missing.includes("instagram_content_publish")) throw new GraphError("Bei der Anmeldung fehlte die Erlaubnis zum Veröffentlichen. Bitte nochmals verbinden und alles erlauben.", 400);
  const expiresAt = Number(dbg.expires_at) > 0 ? new Date(Number(dbg.expires_at) * 1000) : null;

  const list = await get(fetchFn, "me/assigned_instagram_accounts", { fields: "id,username", limit: "25", access_token: token });
  const accounts: Array<{ id: string; username?: string }> = list?.data ?? [];
  if (!accounts.length) throw new GraphError("Kein Instagram-Konto freigegeben. Bitte nochmals verbinden und dein Instagram-Konto auswählen. Es muss ein Profi-Konto (Business oder Creator) sein.", 400);
  if (accounts.length > 1) throw new GraphError("Mehrere Instagram-Konten freigegeben. Bitte nochmals verbinden und nur das Konto dieser Firma auswählen.", 400);
  return { token, expiresAt, userId: String(accounts[0].id), username: String(accounts[0].username ?? ""), missing };
}
