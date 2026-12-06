// «Zahlen»: account numbers of the last 7 days against the 7 days before (and 28 against 28), plus the latest posts.
// Asked live from Instagram when the customer opens the page (nothing stored). Metric sets are asked tolerantly:
// if Instagram refuses a set, every metric is asked alone and the refused ones are left out (as in the cockpit).
import { graph, GraphError, GRAPH_HOST } from "./graph.ts";

export const ACCOUNT_METRICS = ["reach", "views", "accounts_engaged", "total_interactions", "likes", "comments", "saves", "shares", "follows_and_unfollows"];
export const MEDIA_METRICS = ["reach", "views", "likes", "comments", "saved", "shares", "total_interactions"];

export function parseInsights(body: { data?: Array<{ name: string; values?: Array<{ value: unknown }>; total_value?: { value: unknown; breakdowns?: unknown } }> }) {
  const out: Record<string, number> = {};
  for (const m of body?.data ?? []) {
    let v = m.total_value?.value ?? m.values?.reduce((s: number, x) => s + (typeof x.value === "number" ? x.value : 0), 0);
    if (v && typeof v === "object") v = Object.values(v as Record<string, unknown>).reduce((s: number, x) => s + (typeof x === "number" ? x : 0), 0);
    if (typeof v === "number" && Number.isFinite(v)) out[m.name] = v;
  }
  return out;
}

async function tolerant(ask: (metrics: string[]) => Promise<Record<string, number>>, metrics: string[]) {
  try {
    return await ask(metrics);
  } catch (err) {
    if (!(err instanceof GraphError) || err.code === 190) throw err;
    const out: Record<string, number> = {};
    for (const m of metrics) {
      try { Object.assign(out, await ask([m])); } catch { /* not available */ }
    }
    return out;
  }
}

export type Period = { key: string; since: number; until: number; metrics: Record<string, number> };

export function periods(now: Date) {
  const t = Math.floor(now.getTime() / 1000), d = 86400;
  return [
    { key: "last7", since: t - 7 * d, until: t },
    { key: "prev7", since: t - 14 * d, until: t - 7 * d },
    { key: "last28", since: t - 28 * d, until: t },
    { key: "prev28", since: t - 56 * d, until: t - 28 * d },
  ];
}

export async function accountStats(fetchFn: typeof fetch, token: string, ig: string, now: Date) {
  const g = graph(fetchFn, GRAPH_HOST, token);
  // everything at once: profile, the four periods and the latest posts
  const [profile, out, list] = await Promise.all([
    g.get(ig, { fields: "username,followers_count,media_count" }),
    Promise.all(periods(now).map(async (p): Promise<Period> => ({ ...p, metrics: await tolerant(async (ms) => parseInsights(await g.get(`${ig}/insights`, {
      metric: ms.join(","), period: "day", metric_type: "total_value", since: p.since, until: p.until,
    })), ACCOUNT_METRICS) }))),
    g.get(`${ig}/media`, { fields: "id,caption,timestamp,permalink,media_type,media_product_type", limit: 12 }),
  ]);
  const cutoff = now.getTime() - 28 * 86400_000;
  const media = await Promise.all((list?.data ?? []).filter((m: { timestamp: string }) => new Date(m.timestamp).getTime() >= cutoff)
    .map(async (m: { id: string; caption?: string; timestamp: string; permalink: string; media_product_type?: string }) => ({
      id: m.id, caption: String(m.caption ?? "").slice(0, 140), timestamp: m.timestamp, permalink: m.permalink, type: m.media_product_type ?? "FEED",
      metrics: m.media_product_type === "STORY" ? {} : await tolerant(async (ms) => parseInsights(await g.get(`${m.id}/insights`, { metric: ms.join(",") })), MEDIA_METRICS),
    })));
  return { username: profile.username, followers: profile.followers_count, media_count: profile.media_count, periods: out, media };
}
