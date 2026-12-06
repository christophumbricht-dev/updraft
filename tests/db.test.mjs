// Runs the Updraft migration in PGlite (Postgres in WASM) with minimal Supabase stand-ins and checks the rules:
// customers see only their own firm, nothing approves itself, approved posts are frozen, tokens stay server-side.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const SQL = readFileSync(new URL("../supabase/migrations/20261203100000_kmu.sql", import.meta.url), "utf8");
const ADMIN = "11111111-1111-1111-1111-111111111111";
const ANNA = "22222222-2222-2222-2222-222222222222"; // customer A
const BEN = "33333333-3333-3333-3333-333333333333";  // customer B
const T_A = "aaaaaaaa-0000-0000-0000-000000000001";
const T_B = "bbbbbbbb-0000-0000-0000-000000000002";

const db = new PGlite();
await db.exec(`
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth; create schema vault;
grant usage on schema public, auth to anon, authenticated, service_role;
create table auth.users (id uuid primary key, email text);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant execute on function auth.uid() to anon, authenticated, service_role;
create table vault.secrets (id uuid primary key default gen_random_uuid(), name text unique, secret text);
create view vault.decrypted_secrets as select id, name, secret as decrypted_secret from vault.secrets;
create function vault.create_secret(new_secret text, new_name text) returns uuid language sql as $$ insert into vault.secrets (name, secret) values (new_name, new_secret) returning id $$;
create function vault.update_secret(secret_id uuid, new_secret text) returns void language sql as $$ update vault.secrets set secret = new_secret where id = secret_id $$;
create publication supabase_realtime;
-- Supabase gives service_role all rights on new tables in public
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant all on sequences to service_role;
grant usage on schema vault to service_role; grant all on all tables in schema vault to service_role;
-- what the cockpit already has in QNH Core
create table public.qnh_admins (user_id uuid primary key);
create function public.is_qnh_admin() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.qnh_admins a where a.user_id = (select auth.uid())) $$;
grant execute on function public.is_qnh_admin() to authenticated;
create function public.qnh_touch_updated_at() returns trigger language plpgsql set search_path = '' as $$ begin new.updated_at := now(); return new; end $$;
insert into auth.users values ('${ADMIN}', 'christoph@qnh.test'), ('${ANNA}', 'anna@kmu.test'), ('${BEN}', 'ben@kmu.test');
insert into public.qnh_admins values ('${ADMIN}');
`);
await db.exec(SQL);
await db.exec(SQL); // Christoph may paste it twice

const M_A = "aaaaaaaa-1111-0000-0000-000000000001", M_A2 = "aaaaaaaa-1111-0000-0000-000000000003", V_A = "aaaaaaaa-1111-0000-0000-000000000004";
const M_B = "bbbbbbbb-1111-0000-0000-000000000002";
await db.exec(`
insert into public.kmu_tenants (id, name) values ('${T_A}', 'Bäckerei A'), ('${T_B}', 'Velo B');
insert into public.kmu_members (tenant_id, user_id) values ('${T_A}', '${ANNA}'), ('${T_B}', '${BEN}');
insert into public.kmu_media (id, tenant_id, kind, status, duration_s) values
  ('${M_A}', '${T_A}', 'image', 'ready', null),
  ('${M_A2}', '${T_A}', 'image', 'ready', null),
  ('${V_A}', '${T_A}', 'video', 'ready', 75),
  ('${M_B}', '${T_B}', 'image', 'ready', null);
insert into public.kmu_posts (id, tenant_id, caption, media_ids, scheduled_at) values
  ('aaaaaaaa-2222-0000-0000-000000000001', '${T_A}', 'Frisches Brot #bäckerei', '{${M_A}}', now() + interval '2 days'),
  ('bbbbbbbb-2222-0000-0000-000000000002', '${T_B}', 'Velo-Service', '{${M_B}}', now() + interval '2 days');
`);
const POST_A = "aaaaaaaa-2222-0000-0000-000000000001";

async function as(user, sql, params = []) {
  await db.exec("begin");
  try {
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [user ?? ""]);
    await db.exec(`set local role ${user ? "authenticated" : "anon"}`);
    const r = await db.query(sql, params);
    await db.exec("commit");
    return r.rows;
  } catch (err) {
    await db.exec("rollback");
    throw err;
  }
}
const server = async (sql, params = []) => {
  await db.exec("set role service_role");
  try { return (await db.query(sql, params)).rows; } finally { await db.exec("reset role"); }
};

test("each customer sees only their own firm", async () => {
  assert.deepEqual((await as(ANNA, "select name from kmu_tenants")).map((r) => r.name), ["Bäckerei A"]);
  assert.equal((await as(ANNA, "select * from kmu_posts")).length, 1);
  assert.equal((await as(ANNA, "select * from kmu_media")).length, 3);
  assert.equal((await as(BEN, "select * from kmu_posts where tenant_id = $1", [T_A])).length, 0);
  assert.equal((await as(null, "select * from kmu_posts").catch(() => [])).length, 0);
  assert.equal((await as(ADMIN, "select * from kmu_tenants")).length, 2, "Christoph sees all");
});

test("a customer cannot change another firm or server fields", async () => {
  assert.equal((await as(BEN, "update kmu_posts set caption = 'x' where id = $1 returning id", [POST_A])).length, 0);
  await assert.rejects(as(ANNA, "update kmu_posts set permalink = 'x' where id = $1", [POST_A]), /permission denied/);
  await assert.rejects(as(ANNA, "update kmu_posts set format = 'reel' where id = $1", [POST_A]), /permission denied/);
  await assert.rejects(as(ANNA, "update kmu_tenants set ig_user_id = '1' where id = $1", [T_A]), /permission denied/);
  await assert.rejects(as(ANNA, "update kmu_tenants set ai_per_day = 200 where id = $1", [T_A]), /permission denied/, "the daily AI limit is QNH's");
  assert.equal((await as(ANNA, "select ai_per_day from kmu_tenants"))[0].ai_per_day, 20);
  await assert.rejects(as(ANNA, "insert into kmu_posts (tenant_id, caption) values ($1, 'x')", [T_A]), /permission denied/);
  await assert.rejects(as(ANNA, "insert into kmu_members (tenant_id, user_id) values ($1, $2)", [T_B, ANNA]), /permission denied/);
  await assert.rejects(as(ANNA, "update kmu_posts set media_ids = $1 where id = $2", [[M_B], POST_A]), /fehlt/);
  await assert.rejects(as(ANNA, "update kmu_media set status = 'ready' where id = $1", [M_A]), /permission denied/);
  await assert.rejects(as(ANNA, "insert into kmu_media (tenant_id, kind) values ($1, 'image')", [T_A]), /permission denied/);
  await assert.rejects(as(ANNA, "delete from kmu_media where id = $1", [M_A]), /permission denied/);
  assert.equal((await as(ANNA, "update kmu_media set note = 'Zopf' where id = $1 returning note", [M_A]))[0].note, "Zopf");
  assert.equal((await as(BEN, "update kmu_media set note = 'x' where id = $1 returning id", [M_A])).length, 0);
  await assert.rejects(as(ANNA, "select kmu_token($1)", [T_A]), /permission denied/);
  await assert.rejects(as(ANNA, "select * from kmu_claim()"), /permission denied/);
  await assert.rejects(as(ANNA, "select * from kmu_claim_video()"), /permission denied/);
  await assert.rejects(as(ANNA, "select * from kmu_oauth"), /permission denied/);
});

test("what each format needs", async () => {
  const p = async (f, ids) => (await server("select kmu_media_problem($1, $2, $3) as p", [T_A, f, ids]))[0].p;
  assert.equal(await p("post", [M_A]), null);
  assert.match(await p("post", [V_A]), /genau ein Foto/);
  assert.equal(await p("carousel", [M_A, M_A2]), null);
  assert.match(await p("carousel", [M_A]), /2 bis 10/);
  assert.match(await p("carousel", [M_A, V_A]), /2 bis 10 Fotos/);
  assert.match(await p("carousel", [M_A, M_A]), /doppelt/);
  assert.equal(await p("reel", [V_A]), null);
  assert.match(await p("story", [V_A]), /60 Sekunden/);
  assert.equal(await p("story", [M_A]), null);
  assert.match(await p("post", [M_B]), /fehlt/);
});

test("approve: needs a future time and sets who; then frozen", async () => {
  await assert.rejects(as(ANNA, "update kmu_posts set status = 'approved', scheduled_at = now() - interval '1 hour' where id = $1", [POST_A]), /Zukunft/);
  const [p] = await as(ANNA, "update kmu_posts set status = 'approved' where id = $1 returning approved_by, edited, runs", [POST_A]);
  assert.equal(p.approved_by, ANNA);
  assert.equal(p.edited, false);
  await assert.rejects(as(ANNA, "update kmu_posts set caption = 'anders' where id = $1", [POST_A]), /zurücknehmen/);
  await assert.rejects(as(ANNA, "update kmu_posts set media_ids = $1 where id = $2", [[M_A2], POST_A]), /zurücknehmen/);
  const [back] = await as(ANNA, "update kmu_posts set status = 'proposed' where id = $1 returning approved_by", [POST_A]);
  assert.equal(back.approved_by, null);
  const [ed] = await as(ANNA, "update kmu_posts set caption = 'Neu: frisches Brot', media_ids = $1 where id = $2 returning edited", [[M_A2], POST_A]);
  assert.equal(ed.edited, true);
  const log = await as(ANNA, "select kind from kmu_activity where post_id = $1 order by id", [POST_A]);
  assert.deepEqual(log.map((r) => r.kind), ["approve", "unapprove", "edit"]);
});

test("too many hashtags or missing media cannot be approved; a media not ready neither", async () => {
  const tags = Array.from({ length: 31 }, (_, i) => `#t${i}`).join(" ");
  await as(ANNA, "update kmu_posts set caption = $1 where id = $2", [tags, POST_A]);
  await assert.rejects(as(ANNA, "update kmu_posts set status = 'approved' where id = $1", [POST_A]), /30 Hashtags/);
  await as(ANNA, "update kmu_posts set caption = 'ok' where id = $1", [POST_A]);
  await server("update kmu_media set status = 'processing' where id = $1", [M_A2]);
  await assert.rejects(as(ANNA, "update kmu_posts set status = 'approved' where id = $1", [POST_A]), /nicht bereit/);
  await server("update kmu_media set status = 'ready' where id = $1", [M_A2]);
});

test("one open post per format and time", async () => {
  const at = "2030-01-01T17:00:00Z";
  await server("insert into kmu_posts (tenant_id, format, media_ids, scheduled_at) values ($1, 'post', $2, $3)", [T_A, [M_A], at]);
  await assert.rejects(server("insert into kmu_posts (tenant_id, format, media_ids, scheduled_at) values ($1, 'post', $2, $3)", [T_A, [M_A2], at]), /kmu_posts_slot/);
  await server("insert into kmu_posts (tenant_id, format, media_ids, scheduled_at) values ($1, 'story', $2, $3)", [T_A, [M_A], at]);
});

test("published posts stay; the server claims due posts only, a hanging one again after 3 minutes", async () => {
  await server("update kmu_posts set status = 'published', remote_media_id = 'm1' where id = $1", [POST_A]);
  await assert.rejects(as(ANNA, "update kmu_posts set status = 'proposed' where id = $1", [POST_A]), /veröffentlicht/);
  await server("update kmu_tenants set ig_user_id = '17841' where id = $1", [T_B]);
  await server("update kmu_posts set status = 'approved', scheduled_at = now() - interval '1 minute' where tenant_id = $1", [T_B]);
  const claimed = await server("select * from kmu_claim()");
  assert.equal(claimed.length, 1);
  assert.equal(claimed[0].status, "publishing");
  assert.equal(claimed[0].runs, 1);
  assert.equal((await server("select * from kmu_claim()")).length, 0, "not twice");
  // a run that died: last change 4 minutes ago (triggers off, they would set updated_at to now)
  await db.exec(`set session_replication_role = replica; update kmu_posts set updated_at = now() - interval '4 minutes' where id = '${claimed[0].id}'; set session_replication_role = origin;`);
  const again = await server("select * from kmu_claim()");
  assert.equal(again.length, 1);
  assert.equal(again[0].runs, 2);
  assert.equal(again[0].attempts, 1, "a still-processing round is not a failed try");
});

test("«publish now» takes an approved post before its time", async () => {
  const [p] = await server("insert into kmu_posts (tenant_id, format, media_ids, status, caption, scheduled_at) values ($1, 'post', $2, 'approved', 'x', now() + interval '3 days') returning id", [T_B, [M_B]]);
  assert.equal((await server("select * from kmu_claim()")).length, 0);
  assert.equal((await server("select * from kmu_claim($1)", [p.id])).length, 1);
});

test("the gaming PC takes one video at a time", async () => {
  await server("insert into kmu_media (id, tenant_id, kind, status, ext) values ('aaaaaaaa-1111-0000-0000-00000000000a', $1, 'video', 'uploaded', 'mov')", [T_A]);
  const [job] = await server("select * from kmu_claim_video()");
  assert.equal(job.status, "processing");
  assert.equal((await server("select * from kmu_claim_video()")).length, 0);
  await server("update kmu_media set claimed_at = now() - interval '31 minutes' where id = $1", [job.id]);
  assert.equal((await server("select * from kmu_claim_video()")).length, 1, "taken again after 30 minutes");
});

test("tokens live in Vault, readable by the server only; one Instagram account per firm", async () => {
  await server("select kmu_store_token($1, 'secret-token', now() + interval '60 days')", [T_A]);
  assert.equal((await server("select kmu_token($1) as t", [T_A]))[0].t, "secret-token");
  await server("select kmu_store_token($1, 'newer', now() + interval '60 days')", [T_A]);
  assert.equal((await server("select kmu_token($1) as t", [T_A]))[0].t, "newer");
  const cols = await as(ANNA, "select * from kmu_tenants");
  assert.ok(!JSON.stringify(cols).includes("newer"));
  await assert.rejects(server("update kmu_tenants set ig_user_id = '17841' where id = $1", [T_A]), /kmu_tenants_ig/);
});

test("the customer logs «open», but cannot fake decisions", async () => {
  await as(ANNA, "insert into kmu_activity (tenant_id, kind) values ($1, 'open')", [T_A]);
  await assert.rejects(as(ANNA, "insert into kmu_activity (tenant_id, kind) values ($1, 'approve')", [T_A]), /row-level security/);
  await assert.rejects(as(ANNA, "insert into kmu_activity (tenant_id, kind) values ($1, 'open')", [T_B]), /row-level security/);
});
