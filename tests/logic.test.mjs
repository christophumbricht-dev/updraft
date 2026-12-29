import test from "node:test";
import assert from "node:assert/strict";
import { change, cropFor, duration, esc, fitFor, fromLocalInput, journey, kpis, mediaProblem, setupSteps, toLocalInput, when } from "../src/logic.js";

test("Swiss date text and the datetime field", () => {
  assert.equal(when("2026-12-08T17:00:00Z"), "Di 8.12., 18:00");
  assert.equal(toLocalInput("2026-12-08T17:00:00Z"), "2026-12-08T18:00");
  assert.equal(fromLocalInput("2026-12-08T18:00"), "2026-12-08T17:00:00.000Z");
  assert.equal(fromLocalInput("2027-07-01T18:00"), "2027-07-01T16:00:00.000Z");
  assert.equal(fromLocalInput(""), null);
  assert.equal(esc(`<b a="1">&`), "&lt;b a=&quot;1&quot;&gt;&amp;");
});

test("photo crop: portrait to 4:5, very wide to 1.91:1, long edge 1440", () => {
  assert.deepEqual(cropFor(3000, 4000), { sx: 0, sy: 125, sw: 3000, sh: 3750, dw: 1152, dh: 1440 });
  const wide = cropFor(4000, 1000);
  assert.equal(wide.sw, 1910);
  assert.equal(Math.abs(wide.dw / wide.dh - 1.91) < 0.01, true);
  assert.deepEqual(cropFor(1080, 1080), { sx: 0, sy: 0, sw: 1080, sh: 1080, dw: 1080, dh: 1080 });
});

test("setup steps and changes", () => {
  const steps = setupSteps({ tenant: { profile: { angebot: "Brot", themen: "Zopf" }, ig_user_id: null }, media: Array.from({ length: 5 }, () => ({ status: "ready" })) });
  assert.deepEqual(steps.map((s) => s.done), [true, true, false]);
  assert.equal(change(110, 100), 10);
  assert.equal(change(1, 0), null);
});

test("story fit and the rules per format, like the database", () => {
  assert.deepEqual(fitFor(3000, 4000), { sx: 0, sy: 0, sw: 3000, sh: 4000, dw: 1440, dh: 1920 });
  assert.equal(duration(65), "1:05");
  const img = { kind: "image", status: "ready" }, vid = { kind: "video", status: "ready", duration_s: 75 };
  assert.equal(mediaProblem("post", [img]), null);
  assert.match(mediaProblem("carousel", [img]), /2 bis 10/);
  assert.equal(mediaProblem("carousel", [img, img]), null);
  assert.equal(mediaProblem("reel", [vid]), null);
  assert.match(mediaProblem("story", [vid]), /60 Sekunden/);
  assert.match(mediaProblem("post", [{ ...img, status: "processing" }]), /nicht bereit/);
});

test("pilot KPIs: approval rate, as is, rewrites, time", () => {
  const t0 = "2026-12-07T08:00:00Z";
  const posts = [
    { id: "a", status: "published", approved_at: t0, edited: false, created_at: t0, scheduled_at: "2026-12-08T17:00:00Z", published_at: "2026-12-08T17:03:00Z" },
    { id: "b", status: "approved", approved_at: t0, edited: true, created_at: t0 },
    { id: "c", status: "rejected", rejected_at: t0, created_at: t0 },          // rewritten → d
    { id: "d", status: "approved", approved_at: t0, replaces: "c", created_at: t0 },
    { id: "e", status: "rejected", rejected_at: t0, created_at: t0 },          // rejected for good
    { id: "f", status: "proposed", created_at: t0 },
  ];
  const activity = ["08:00", "08:04", "08:09", "19:00"].map((h) => ({ at: `2026-12-07T${h}:00Z` }));
  const k = kpis({ posts, activity, usage: [{ cost_usd: 0.03 }, { cost_usd: 0.031 }], since: t0 });
  assert.equal(k.approved, 3);
  assert.equal(k.approvalRate, 75);       // 3 of 4 decided (a, b, d, e)
  assert.equal(k.approvedAsIs, 1);        // a
  assert.equal(k.rewrites, 1);
  assert.equal(k.rejected, 1);
  assert.equal(k.onTime, 1);
  assert.equal(k.costUsd, 0.06);
});

test("Startfragen: answers become the profile and the rhythm", async () => {
  const { answersFrom, stepProblem, tenantPatch } = await import("../src/start.js");
  const t = { name: "Orville", profile: { themen: "Mitfliegen\nTraining und Proben", keep: "x" }, posts_per_week: 3, post_days: [2, 4, 6], post_time: "18:00:00", stories_per_week: 2, story_time: "12:00:00", ai_label: true };
  const a = answersFrom(t);
  assert.deepEqual(a.themen, ["Training und Proben"]);
  assert.equal(a.themen_eigen, "Mitfliegen");
  assert.equal(stepProblem(5, { ...a, day: [] }), "Bitte mindestens einen Tag wählen.");
  assert.match(stepProblem(1, { ...a, angebot: "" }), /Verein macht/);
  const p = tenantPatch(t, { ...a, angebot: "Dackel", ziel: ["Neue Mitglieder gewinnen"], ziel_eigen: "Freunde finden", posts_per_week: "9", day: ["6", "2"], stories_per_week: "0" });
  assert.equal(p.profile.themen, "Training und Proben\nMitfliegen");
  assert.equal(p.profile.ziel, "Neue Mitglieder gewinnen\nFreunde finden");
  assert.equal(p.profile.onboarded, true);
  assert.equal(p.profile.keep, "x", "other profile fields stay");
  assert.equal(p.posts_per_week, 7);
  assert.deepEqual(p.post_days, [2, 6]);
  assert.equal(p.stories_per_week, 0);
  assert.equal(p.ai_label, true);
});

test("the way for a new club: one next step, QNH approval blocks Instagram and proposals", () => {
  const five = Array.from({ length: 5 }, () => ({ status: "ready" }));
  let j = journey({ tenant: { active: false, profile: {} }, media: [], posts: [] });
  assert.equal(j.next.key, "start");
  assert.deepEqual(j.steps.map((s) => s.state), ["done", "done", "now", "later", "wait", "later", "later"]);
  j = journey({ tenant: { active: false, profile: { angebot: "Musik", themen: "Proben" } }, media: five, posts: [] });
  assert.equal(j.next, null);   // only QNH can go on
  assert.equal(j.steps.find((s) => s.key === "frei").state, "wait");
  j = journey({ tenant: { active: true, profile: { angebot: "Musik", themen: "Proben" } }, media: five, posts: [] });
  assert.equal(j.next.key, "instagram");
  j = journey({ tenant: { active: true, ig_user_id: "1", profile: { angebot: "Musik", themen: "Proben" } }, media: five, posts: [{}] });
  assert.equal(j.done, true);
});
