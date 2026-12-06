// ?demo: sample data to look at the screens without a backend (nothing is saved, nothing leaves the browser).
import woodTree from "./demo-img/holz-baum.jpg";
import woodCrib from "./demo-img/holz-krippe.jpg";
const svg = (c, t, w = 400, h = 500) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="${c}"/><text x="${w / 2}" y="${h / 2 + 12}" font-size="34" text-anchor="middle" fill="#fff" font-family="sans-serif">${t}</text></svg>`)}`;

export function demoState() {
  const T = "aaaaaaaa-0000-0000-0000-000000000001";
  const day = (d, h) => new Date(Date.now() + d * 86400000).toISOString().slice(0, 11) + `${String(h - 1).padStart(2, "0")}:00:00.000Z`;
  const pics = [["Zopf", "#9A6700"], ["Ofen", "#0B7285"], ["Laden", "#102A43"], ["Team", "#5B6B7B"], ["Gipfeli", "#B5651D"], ["Brote", "#7A4E1D"]];
  const media = [
    ...pics.map(([n], i) => ({ id: `ph${i}`, kind: "image", status: "ready", note: n, used_count: i % 2, created_at: "2026-12-01" })),
    { id: "wd0", kind: "image", status: "ready", note: "Weihnachtsbaum-Brett aus Holz mit Gravur «Merry Christmas», auf Tannenzweigen", used_count: 0, created_at: "2026-12-04" },
    { id: "wd1", kind: "image", status: "ready", note: "Holzkrippe mit Tannen, Stall, Sternschnuppe und Figuren", used_count: 0, created_at: "2026-12-04" },
    { id: "v0", kind: "video", status: "ready", note: "Zopf flechten", duration_s: 24, has_audio: true, used_count: 1, created_at: "2026-12-02" },
    { id: "v1", kind: "video", status: "processing", note: "", duration_s: null, used_count: 0, created_at: "2026-12-03" },
  ];
  const urls = Object.fromEntries(pics.map(([n, c], i) => [`ph${i}`, { thumb: svg(c, n), story: svg(c, n, 360, 640) }]));
  urls.wd0 = { thumb: woodTree, story: woodTree };
  urls.wd1 = { thumb: woodCrib, story: woodCrib };
  urls.v0 = { thumb: svg("#1673BD", "▶ Zopf flechten", 360, 640), video: null };
  const tenant = { id: T, name: "Bäckerei Muster", profile: { angebot: "Brot, Zopf, Gipfeli", themen: "Neues im Sortiment\nBlick in die Backstube", hashtags: "#thun", anrede: "du" },
    posts_per_week: 3, stories_per_week: 2, post_days: [2, 4, 6], post_time: "18:00:00", story_time: "12:00:00", ai_label: false,
    ig_user_id: "1784", ig_username: "baeckerei.muster", token_expires_at: "2027-02-01T00:00:00Z", created_at: "2026-12-07" };
  const posts = [
    { id: "p1", format: "reel", status: "proposed", scheduled_at: day(1, 18), caption: "So entsteht unser Zopf: von Hand geflochten, jeden Morgen.\n\nWer früh da ist, bekommt ihn noch warm.\n\n#thun #zopf #bäckerei", media_ids: ["v0"], alt_text: "" },
    { id: "p2", format: "story", status: "proposed", scheduled_at: day(2, 12), caption: "", media_ids: ["ph1"], alt_text: "" },
    { id: "p3", format: "carousel", status: "approved", scheduled_at: day(3, 18), caption: "Ein Rundgang durch den Laden: Brote, Zopf und Gipfeli.\n\n#thun", media_ids: ["ph2", "ph5", "ph4"], alt_text: "" },
    { id: "p5", format: "carousel", status: "proposed", scheduled_at: day(5, 18), caption: "Holz statt Plastik unter dem Baum.\n\nBild 1: ein Weihnachtsbaum als Brett, mit «Merry Christmas» eingraviert.\nBild 2: eine Krippe mit Stall, Stern und Figuren, alles aus Holz ausgesägt.\n\nWelches würdest du verschenken, 1 oder 2? Schreib es in die Kommentare.\n\n#weihnachten #holz #geschenkidee #krippe #advent", media_ids: ["wd0", "wd1"], alt_text: "Weihnachtsbaum-Brett aus Holz mit Gravur «Merry Christmas»; Holzkrippe mit Stall, Stern und Figuren" },
    { id: "p4", format: "post", status: "published", scheduled_at: day(-2, 18), published_at: day(-2, 18), permalink: "https://instagram.com", caption: "Gipfeli wie früher.\n\n#thun", media_ids: ["ph4"], alt_text: "" },
  ];
  return { session: { user: { email: "demo@kmu.test" } }, admin: false, tenant, tenants: [tenant], posts, media, urls,
    stats: { tenant: T, data: { username: "baeckerei.muster", followers: 412, periods: [
      { key: "last7", metrics: { reach: 830, views: 2400, total_interactions: 96, accounts_engaged: 71 } },
      { key: "prev7", metrics: { reach: 610, views: 1900, total_interactions: 80, accounts_engaged: 66 } },
      { key: "last28", metrics: { reach: 2900, total_interactions: 330 } }, { key: "prev28", metrics: { reach: 2100, total_interactions: 290 } }],
      media: [{ timestamp: day(-2, 18), permalink: "#", type: "FEED", caption: "Gipfeli wie früher.", metrics: { reach: 310, likes: 41, comments: 3, saved: 5 } }] } } };
}

// Stand-in for api.js in the demo: works on the sample data in the page.
const SAMPLE = [
  (n) => `${n}: frisch aus der Backstube.\n\nHeute ab 6 Uhr im Laden, solange es hat.\n\n#thun #bäckerei`,
  (n) => `Schon probiert? ${n}.\n\nWir backen jeden Morgen von Hand. Komm vorbei und sag uns, wie es dir schmeckt.\n\n#thun #handwerk`,
  (n) => `Ein Blick hinter die Theke: ${n}.\n\nSo sieht es bei uns um halb sechs aus.\n\n#thun #backstube`,
];
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
export function demoApi(S) {
  let n = 0;
  const stats = S.stats.data;
  const findPost = (id) => S.posts.find((p) => p.id === id);
  const photos = () => S.media.filter((m) => m.kind === "image" && m.status === "ready");
  // the 7 days to fill: like planRange on the server (from, after the last planned post, at most 8 weeks)
  const range = (body) => {
    const now = Date.now(), horizon = now + 56 * 86400000;
    let from = now + 2 * 3600000;
    const planned = S.posts.filter((p) => p.status !== "rejected" && new Date(p.scheduled_at) > now).map((p) => new Date(p.scheduled_at).getTime());
    if (body.from) from = Date.parse(body.from);
    else if (body.more && planned.length) from = new Date(new Date(Math.max(...planned)).toISOString().slice(0, 10) + "T23:00:00Z").getTime();
    const to = Math.min(from + 7 * 86400000, horizon);
    if (to - from < 3600000) throw new Error("Weiter als 8 Wochen im Voraus plant Updraft nicht. Bald geht es wieder weiter.");
    return { from, to };
  };
  const nextFree = (r) => {
    const first = Date.parse(new Date(r.from + 3600000).toISOString().slice(0, 10) + "T12:00:00Z");
    for (let t = first; t < r.to; t += 86400000) {
      const d = new Date(t);
      if (!S.tenant.post_days.includes(d.getUTCDay() || 7)) continue;
      const key = d.toISOString().slice(0, 10);
      const at = `${key}T17:00:00.000Z`;
      if (Date.parse(at) <= r.from || Date.parse(at) >= r.to) continue;
      if (S.posts.some((p) => p.status !== "rejected" && p.format !== "story" && p.scheduled_at?.slice(0, 10) === key)) continue;
      return at;
    }
    return null;
  };
  const sort = () => S.posts.sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at));
  return {
    configured: true,
    isAdmin: async () => false,
    tenants: async () => S.tenants,
    posts: async () => S.posts,
    allPosts: async () => S.posts,
    media: async () => S.media.filter((m) => m.status !== "deleted"),
    activity: async () => [],
    usage: async () => [],
    mediaUrls: async () => S.urls,
    logOpen: async () => {},
    onChanges: () => () => {},
    signOut: async () => {},
    updateTenant: async (_id, patch) => Object.assign(S.tenant, patch),
    updateMedia: async (id, patch) => Object.assign(S.media.find((m) => m.id === id), patch),
    deleteMedia: async (_t, id) => { S.media = S.media.filter((m) => m.id !== id); },
    async updatePost(id, patch) {
      const p = findPost(id);
      if (patch.status === "approved" && new Date(patch.scheduled_at ?? p.scheduled_at) < Date.now() + 5 * 60000) throw new Error("Der Zeitpunkt muss mindestens 5 Minuten in der Zukunft liegen.");
      return { ...p, ...patch, ...(patch.status === "approved" ? { approved_at: new Date().toISOString() } : {}) };
    },
    async upload(_tid, files, onStep) {
      let ok = 0;
      for (const file of files) {
        const id = `up${++n}`, video = file.type.startsWith("video/");
        const url = URL.createObjectURL(file);
        S.urls[id] = video ? { thumb: null, video: null } : { thumb: url, story: url };
        S.media.unshift({ id, kind: video ? "video" : "image", status: video ? "processing" : "ready", note: "", used_count: 0, created_at: new Date().toISOString() });
        if (video) setTimeout(() => { Object.assign(S.media.find((m) => m.id === id) ?? {}, { status: "ready", duration_s: 18 }); S.urls[id] = { thumb: svg("#1673BD", "▶ Video", 360, 640), video: url }; }, 6000);
        await pause(300);
        onStep(++ok, files.length);
      }
      return { ok, errors: [] };
    },
    async call(op, body) {
      await pause(1200);
      if (op === "generate") {
        const r = range(body);
        const span = { from: new Date(r.from).toISOString(), to: new Date(r.to).toISOString() };
        const at = nextFree(r);
        if (!at) return { created: 0, remaining: 0, ...span };
        const photo = photos()[(n++) % photos().length];
        S.posts.push({ id: `g${n}`, format: "post", status: "proposed", scheduled_at: at, caption: SAMPLE[n % SAMPLE.length](photo.note || "Unser Angebot"), media_ids: [photo.id], alt_text: photo.note });
        sort();
        return { created: 1, remaining: nextFree(r) ? 1 : 0, ...span };
      }
      if (op === "rewrite") {
        const old = findPost(body.post_id);
        old.status = "rejected"; old.rejected_at = new Date().toISOString();
        let ids = old.media_ids;
        if (body.new_media && old.format !== "reel") {
          const list = photos().filter((m) => !old.media_ids.includes(m.id));
          ids = old.media_ids.map((_, i) => list[(n + i) % list.length].id);
        }
        const note = S.media.find((m) => m.id === ids[0])?.note || "Unser Angebot";
        let text = old.format === "story" ? "" : SAMPLE[(++n) % SAMPLE.length](note);
        if (/kürzer/i.test(body.feedback)) text = text.split("\n\n").filter((_, i, a) => i === 0 || i === a.length - 1).join("\n\n");
        S.posts.push({ ...old, id: `r${++n}`, status: "proposed", caption: text, media_ids: ids, replaces: old.id, rejected_at: null });
        sort();
        return { ok: true };
      }
      if (op === "stats") return stats;
      throw new Error("In der Demo nicht möglich: hier ist nichts mit Instagram verbunden.");
    },
  };
}
