// ?demo: sample club data to look at the screens without a backend (nothing is saved, nothing leaves the browser).
const svg = (c, t, w = 400, h = 500) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="${c}"/><text x="${w / 2}" y="${h / 2 + 12}" font-size="30" text-anchor="middle" fill="#fff" font-family="sans-serif">${t}</text></svg>`)}`;

// Sample club (all names, dates and places invented): announcement, reminder and review from the club calendar.
export function demoState(fresh = false) {
  const T = "aaaaaaaa-0000-0000-0000-000000000001";
  const day = (d, h) => new Date(Date.now() + d * 86400000).toISOString().slice(0, 11) + `${String(h - 1).padStart(2, "0")}:00:00.000Z`;
  const date = (d) => new Date(Date.now() + d * 86400000).toLocaleDateString("de-CH", { weekday: "long", day: "numeric", month: "long" });
  const pics = [["Einturnen", "#0B7285"], ["Jugi", "#1673BD"], ["Bühne", "#102A43"], ["Vorstand", "#5B6B7B"], ["Festwirtschaft", "#B5651D"], ["Applaus", "#7A4E1D"]];
  const media = [
    ...pics.map(([n], i) => ({ id: `ph${i}`, kind: "image", status: "ready", note: n, used_count: i % 2, created_at: "2027-01-10" })),
    { id: "v0", kind: "video", status: "ready", note: "Barren-Vorführung der Aktiven", duration_s: 24, has_audio: true, used_count: 1, created_at: "2027-01-12" },
    { id: "v1", kind: "video", status: "processing", note: "", duration_s: null, used_count: 0, created_at: "2027-01-13" },
  ];
  const urls = Object.fromEntries(pics.map(([n, c], i) => [`ph${i}`, { thumb: svg(c, n), story: svg(c, n, 360, 640) }]));
  urls.v0 = { thumb: svg("#1673BD", "▶ Barren", 360, 640), video: null };
  const tenant = { id: T, name: "Turnverein Beispiel", profile: { angebot: "Turnen für alle: Jugi, Aktive, Frauen- und Männerriege", themen: "Anlässe und Abendunterhaltung\nTrainings und Wettkämpfe\nRückblicke mit Fotos", hashtags: "#turnverein #vereinsleben", anrede: "du" },
    posts_per_week: 3, stories_per_week: 2, post_days: [2, 4, 6], post_time: "18:00:00", story_time: "12:00:00", ai_label: false,
    ig_user_id: "1784", ig_username: "turnverein.beispiel", token_expires_at: "2027-04-01T00:00:00Z", created_at: "2027-01-07" };
  const posts = [
    { id: "p1", format: "post", status: "proposed", scheduled_at: day(1, 18), caption: `In einer Woche ist es so weit: unsere Abendunterhaltung «Zeitreise» 🎭\n\n${date(8)}, 19:30 in der Mehrzweckhalle. Türöffnung und Festwirtschaft ab 18:30.\n\nVon den Kleinsten bis zu den Aktiven turnen alle mit. Tickets im Vorverkauf, Link im Profil.\n\n#turnverein #abendunterhaltung #vereinsleben`, media_ids: ["ph0"], alt_text: "Turnerinnen beim Einturnen in der Halle" },
    { id: "p2", format: "story", status: "proposed", scheduled_at: day(7, 12), caption: "", media_ids: ["ph2"], alt_text: "Bühne der Mehrzweckhalle" },
    { id: "p3", format: "reel", status: "approved", scheduled_at: day(3, 18), caption: "Probe läuft! Die Aktiven üben am Barren für die Abendunterhaltung.\n\nKommt vorbei und schaut es euch live an.\n\n#turnverein #barren", media_ids: ["v0"], alt_text: "" },
    { id: "p5", format: "carousel", status: "proposed", scheduled_at: day(5, 18), caption: "Danke an alle Helferinnen und Helfer an unserem Neujahrsapéro! 🥂\n\nBild 1 bis 4: so viele bekannte Gesichter. Bild 5: die Festwirtschaft, die nie stillstand.\n\nWer war dabei? Markiert euch in den Kommentaren.\n\n#turnverein #vereinsleben #danke", media_ids: ["ph3", "ph5", "ph1", "ph0", "ph4"], alt_text: "Mitglieder des Turnvereins am Neujahrsapéro" },
    { id: "p4", format: "post", status: "published", scheduled_at: day(-2, 18), published_at: day(-2, 18), permalink: "https://instagram.com", caption: "Die Jugi ist zurück aus den Ferien! Jeden Mittwoch 17:30 in der Turnhalle, schnuppern ist gratis.\n\n#jugi #turnverein", media_ids: ["ph1"], alt_text: "" },
  ];
  // ?demo=neu: a club that just signed up (waits for QNH, not described, 2 photos, no Instagram), to see the way step by step
  if (fresh) {
    const t = { ...tenant, name: "Musikgesellschaft Beispiel", active: false, profile: {}, ig_user_id: null, ig_username: null, token_expires_at: null };
    return { session: { user: { email: "demo@clupdraft.test" } }, admin: false, tenant: t, tenants: [t], posts: [], media: media.slice(0, 2), urls, stats: { tenant: T, data: { username: "", followers: 0, periods: [], media: [] } } };
  }
  return { session: { user: { email: "demo@clupdraft.test" } }, admin: false, tenant, tenants: [tenant], posts, media, urls,
    stats: { tenant: T, data: { username: "turnverein.beispiel", followers: 386, periods: [
      { key: "last7", metrics: { reach: 910, views: 2600, total_interactions: 128, accounts_engaged: 94 } },
      { key: "prev7", metrics: { reach: 540, views: 1500, total_interactions: 61, accounts_engaged: 48 } },
      { key: "last28", metrics: { reach: 3100, total_interactions: 410 } }, { key: "prev28", metrics: { reach: 1700, total_interactions: 220 } }],
      media: [{ timestamp: day(-2, 18), permalink: "#", type: "FEED", caption: "Die Jugi ist zurück aus den Ferien!", metrics: { reach: 420, likes: 57, comments: 6, saved: 4 } }] } } };
}

// Stand-in for api.js in the demo: works on the sample data in the page.
const SAMPLE = [
  (n) => `Rückblick: ${n} am letzten Training.\n\nDanke allen, die dabei waren. Nächstes Training wie immer am Mittwoch.\n\n#turnverein #vereinsleben`,
  (n) => `Schon gewusst? ${n}.\n\nBei uns turnt jede und jeder mit, vom Kind bis zur Seniorin. Schnuppern ist gratis.\n\n#turnverein #mitmachen`,
  (n) => `Ein Blick hinter die Kulissen: ${n}.\n\nSo sieht es kurz vor dem Auftritt bei uns aus.\n\n#turnverein #abendunterhaltung`,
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
    if (to - from < 3600000) throw new Error("Weiter als 8 Wochen im Voraus plant CluPdraft nicht. Bald geht es wieder weiter.");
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
        S.posts.push({ id: `g${n}`, format: "post", status: "proposed", scheduled_at: at, caption: SAMPLE[n % SAMPLE.length](photo.note || "Unser Verein"), media_ids: [photo.id], alt_text: photo.note });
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
        const note = S.media.find((m) => m.id === ids[0])?.note || "Unser Verein";
        let text = old.format === "story" ? "" : SAMPLE[(++n) % SAMPLE.length](note);
        if (/kürzer/i.test(body.feedback)) text = text.split("\n\n").filter((_, i, a) => i === 0 || i === a.length - 1).join("\n\n");
        S.posts.push({ ...old, id: `r${++n}`, status: "proposed", caption: text, media_ids: ids, replaces: old.id, rejected_at: null });
        sort();
        return { ok: true };
      }
      if (op === "event") {
        const e = body.event, d = (k, t) => { const x = new Date(`${e.date}T${t}:00`); x.setDate(x.getDate() + k); return x.toISOString(); };
        const ann = new Date(d(-7, "18:00")) > new Date() ? d(-7, "18:00") : new Date(Date.now() + 3600000).toISOString();
        const text = `${e.title} am ${new Date(e.date + "T12:00:00").toLocaleDateString("de-CH", { weekday: "long", day: "numeric", month: "long" })}${e.time ? ` um ${e.time} Uhr` : ""}${e.place ? `, ${e.place}` : ""}.\n\n${e.details || "Kommt vorbei, wir freuen uns auf euch."}\n\n#verein`;
        S.posts.push({ id: `e${++n}`, format: "post", status: "proposed", scheduled_at: ann, caption: text, media_ids: [e.media_id], alt_text: "" });
        const st = new Date(d(-1, "12:00")) > new Date(ann) ? d(-1, "12:00") : null;
        if (st) S.posts.push({ id: `e${++n}`, format: "story", status: "proposed", scheduled_at: st, caption: "", media_ids: [e.media_id], alt_text: "" });
        sort();
        return { created: st ? 2 : 1, announce_at: ann, story_at: st };
      }
      if (op === "stats") return stats;
      throw new Error("In der Demo nicht möglich: hier ist nichts mit Instagram verbunden.");
    },
  };
}
