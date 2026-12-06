-- Updraft (pilot) – tables in the Supabase project "QNH Core" (Christoph, 3.12.2026: «Im Cockpit-Projekt»).
-- Everything here starts with kmu_. Nothing of the cockpit is changed; is_qnh_admin() is only called.
-- Safe to run more than once (paste into the SQL editor → Run).
--
--   kmu_tenants   one row per customer (firm): profile from the onboarding, posting rhythm, Instagram link
--   kmu_members   who belongs to which customer (Supabase Auth users)
--   kmu_media     the customer's photos and videos. Files live in Cloudflare R2 (bucket of the studio, folder kmu/<tenant>/<media id>/),
--                 written and deleted only by the Edge Function «kmu»; videos are made Instagram-ready by the gaming PC
--                 (tools/video-worker.mjs) and deleted as soon as the last post with them is online (Christoph 3.12.2026).
--   kmu_posts     proposals for a post, carousel, reel or story → approved (only by a person, time in the future) → publishing → published | failed
--   kmu_activity  what the customer did and when (pilot KPIs: time spent, approvals, edits)
--   kmu_usage     AI costs per call (server only)
-- Tokens never live in a table: the Instagram token is in Vault under kmu_ig_<tenant id>, only the Edge Function reads it.

-- ---------- access helper ----------
create table if not exists public.kmu_tenants (
  id               uuid primary key default gen_random_uuid(),
  name             text not null check (length(name) between 1 and 120),
  profile          jsonb not null default '{}'::jsonb,
  posts_per_week   int not null default 3 check (posts_per_week between 1 and 7),
  post_days        int[] not null default '{2,4,6}',          -- ISO weekday 1 = Monday … 7 = Sunday
  post_time        time not null default '18:00',
  stories_per_week int not null default 2 check (stories_per_week between 0 and 7),
  story_time       time not null default '12:00',
  ai_label         boolean not null default false,             -- Instagram «KI-Info» on every post
  active           boolean not null default true,
  monthly_budget_usd numeric(8,2) not null default 10 check (monthly_budget_usd >= 0),
  ai_per_day       int not null default 20 check (ai_per_day between 0 and 200),   -- AI texts per 24 hours (Christoph 3.12.2026); only QNH changes it
  -- server fields
  ig_user_id       text,
  ig_username      text,
  ig_connected_at  timestamptz,
  token_expires_at timestamptz,
  token_refreshed_at timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint kmu_tenants_ig unique (ig_user_id),
  constraint kmu_tenants_days check (post_days <@ array[1,2,3,4,5,6,7] and cardinality(post_days) between 1 and 7)
);

create table if not exists public.kmu_members (
  tenant_id  uuid not null references public.kmu_tenants (id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  role       text not null default 'owner' check (role in ('owner', 'member')),
  created_at timestamptz not null default now(),
  primary key (tenant_id, user_id)
);
create index if not exists kmu_members_user on public.kmu_members (user_id);

-- member of the customer, or a QNH admin (Christoph helps in the pilot)
create or replace function public.kmu_can_access(p_tenant uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.kmu_members m where m.tenant_id = p_tenant and m.user_id = (select auth.uid()))
      or public.is_qnh_admin()
$$;
revoke all on function public.kmu_can_access(uuid) from public, anon;
grant execute on function public.kmu_can_access(uuid) to authenticated;

-- ---------- tenants ----------
alter table public.kmu_tenants enable row level security;
revoke all on public.kmu_tenants from anon, authenticated;
grant select on public.kmu_tenants to authenticated;
grant update (name, profile, posts_per_week, post_days, post_time, stories_per_week, story_time, ai_label) on public.kmu_tenants to authenticated;
drop policy if exists "kmu_tenants: read own" on public.kmu_tenants;
create policy "kmu_tenants: read own" on public.kmu_tenants for select to authenticated using (public.kmu_can_access(id));
drop policy if exists "kmu_tenants: change own" on public.kmu_tenants;
create policy "kmu_tenants: change own" on public.kmu_tenants for update to authenticated
  using (public.kmu_can_access(id)) with check (public.kmu_can_access(id));
drop trigger if exists kmu_tenants_touch on public.kmu_tenants;
create trigger kmu_tenants_touch before update on public.kmu_tenants for each row execute function public.qnh_touch_updated_at();

-- ---------- members ----------
alter table public.kmu_members enable row level security;
revoke all on public.kmu_members from anon, authenticated;
grant select on public.kmu_members to authenticated;
drop policy if exists "kmu_members: read" on public.kmu_members;
create policy "kmu_members: read" on public.kmu_members for select to authenticated
  using (user_id = (select auth.uid()) or public.is_qnh_admin());

-- ---------- media (photos and videos) ----------
-- uploading → (image) ready | (video) uploaded → processing (gaming PC) → ready | failed;  deleted = files gone, row kept for history
create table if not exists public.kmu_media (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.kmu_tenants (id) on delete cascade,
  kind         text not null check (kind in ('image', 'video')),
  status       text not null default 'uploading' check (status in ('uploading', 'uploaded', 'processing', 'ready', 'failed', 'deleted')),
  ext          text not null default 'jpg' check (ext ~ '^[a-z0-9]{2,4}$'),   -- of the original video
  width        int check (width > 0),
  height       int check (height > 0),
  duration_s   numeric(7,2) check (duration_s >= 0),
  has_audio    boolean,
  bytes        bigint not null default 0,
  note         text not null default '' check (length(note) <= 500),
  used_count   int not null default 0,
  last_used_at timestamptz,
  claimed_at   timestamptz,          -- gaming PC took the video
  error        text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists kmu_media_tenant on public.kmu_media (tenant_id, created_at desc);
create index if not exists kmu_media_jobs on public.kmu_media (status, created_at) where status in ('uploaded', 'processing');
alter table public.kmu_media enable row level security;
revoke all on public.kmu_media from anon, authenticated;
grant select on public.kmu_media to authenticated;
grant update (note) on public.kmu_media to authenticated;
drop policy if exists "kmu_media: read" on public.kmu_media;
create policy "kmu_media: read" on public.kmu_media for select to authenticated using (public.kmu_can_access(tenant_id));
drop policy if exists "kmu_media: note" on public.kmu_media;
create policy "kmu_media: note" on public.kmu_media for update to authenticated
  using (public.kmu_can_access(tenant_id)) with check (public.kmu_can_access(tenant_id));
drop trigger if exists kmu_media_touch on public.kmu_media;
create trigger kmu_media_touch before update on public.kmu_media for each row execute function public.qnh_touch_updated_at();

-- What a format needs (null = fine, else the reason in German).
--   post: 1 photo · carousel: 2 to 10 photos · reel: 1 video · story: 1 photo or 1 video of at most 60 s
create or replace function public.kmu_media_problem(p_tenant uuid, p_format text, p_ids uuid[])
returns text language plpgsql stable set search_path = '' as $$
declare n int := coalesce(cardinality(p_ids), 0); v_ok int; v_img int; v_vid int; v_long int;
begin
  if n = 0 then return 'Bitte zuerst ein Foto oder Video wählen.'; end if;
  if (select count(distinct x) from unnest(p_ids) x) <> n then return 'Ein Foto ist doppelt im Beitrag.'; end if;
  select count(*), count(*) filter (where kind = 'image'), count(*) filter (where kind = 'video'), count(*) filter (where kind = 'video' and duration_s > 60)
    into v_ok, v_img, v_vid, v_long
    from public.kmu_media where id = any (p_ids) and tenant_id = p_tenant and status = 'ready';
  if v_ok <> n then return 'Ein Foto oder Video fehlt oder ist noch nicht bereit.'; end if;
  return case p_format
    when 'post'     then case when n = 1 and v_img = 1 then null else 'Ein Beitrag braucht genau ein Foto.' end
    when 'carousel' then case when n between 2 and 10 and v_vid = 0 then null else 'Ein Karussell braucht 2 bis 10 Fotos.' end
    when 'reel'     then case when n = 1 and v_vid = 1 then null else 'Ein Reel braucht genau ein Video.' end
    when 'story'    then case when n = 1 and v_long = 0 then null else 'Eine Story braucht ein Foto oder ein Video von höchstens 60 Sekunden.' end
    else 'Unbekanntes Format.' end;
end $$;
revoke all on function public.kmu_media_problem(uuid, text, uuid[]) from public, anon;
grant execute on function public.kmu_media_problem(uuid, text, uuid[]) to authenticated, service_role;

-- ---------- posts ----------
create table if not exists public.kmu_posts (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.kmu_tenants (id) on delete cascade,
  status        text not null default 'proposed'
                check (status in ('proposed', 'approved', 'rejected', 'publishing', 'published', 'failed')),
  format        text not null default 'post' check (format in ('post', 'carousel', 'reel', 'story')),
  scheduled_at  timestamptz,
  caption       text not null default '' check (length(caption) <= 2200),
  media_ids     uuid[] not null default '{}' check (cardinality(media_ids) <= 10),   -- in order; the first is the cover
  alt_text      text not null default '' check (length(alt_text) <= 1000),
  topic         text not null default '',
  feedback      text not null default '' check (length(feedback) <= 1000),   -- the customer's reason for «Neu schreiben» / «Ablehnen»
  edited        boolean not null default false,                               -- the customer changed the text (KPI)
  replaces      uuid references public.kmu_posts (id) on delete set null,     -- written new from this one
  model         text,
  cost_usd      numeric(10,5) not null default 0,
  approved_by   uuid references auth.users (id) on delete set null,
  approved_at   timestamptz,
  rejected_at   timestamptz,
  remote_container_id text,
  remote_children text[],             -- carousel items already created at Instagram
  remote_media_id text,
  permalink     text,
  published_at  timestamptz,
  attempts      int not null default 0,     -- failed tries (max 3)
  runs          int not null default 0,     -- publishing rounds, also while Instagram still processes a video (max 12 = 2 hours)
  last_error    text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists kmu_posts_tenant on public.kmu_posts (tenant_id, scheduled_at);
create index if not exists kmu_posts_due on public.kmu_posts (status, scheduled_at) where status in ('approved', 'publishing');
create index if not exists kmu_posts_media on public.kmu_posts using gin (media_ids);
-- one open post per customer, format and time: two proposal runs at once cannot fill the same slot twice
create unique index if not exists kmu_posts_slot on public.kmu_posts (tenant_id, format, scheduled_at)
  where status in ('proposed', 'approved', 'publishing', 'published');
alter table public.kmu_posts enable row level security;
revoke all on public.kmu_posts from anon, authenticated;
grant select on public.kmu_posts to authenticated;
grant update (status, scheduled_at, caption, media_ids, feedback) on public.kmu_posts to authenticated;   -- column by column
drop policy if exists "kmu_posts: read" on public.kmu_posts;
create policy "kmu_posts: read" on public.kmu_posts for select to authenticated using (public.kmu_can_access(tenant_id));
drop policy if exists "kmu_posts: change" on public.kmu_posts;
create policy "kmu_posts: change" on public.kmu_posts for update to authenticated
  using (public.kmu_can_access(tenant_id)) with check (public.kmu_can_access(tenant_id));

-- Nothing approves itself: only a signed-in person, with a time in the future, the right media of this customer and a text.
-- Approved posts are frozen until «Zurücknehmen». Published ones stay as they are.
create or replace function public.kmu_posts_guard()
returns trigger language plpgsql set search_path = '' as $$
declare v_problem text;
begin
  if current_user in ('service_role', 'postgres', 'supabase_admin') then new.updated_at := now(); return new; end if;
  if tg_op <> 'UPDATE' then raise exception 'Vorschläge erstellt nur der Server.' using errcode = '42501'; end if;

  if old.status in ('publishing', 'published') or old.remote_media_id is not null then
    raise exception 'Dieser Beitrag wird gerade oder wurde schon veröffentlicht.' using errcode = '42501';
  end if;

  if new.media_ids is distinct from old.media_ids then
    v_problem := public.kmu_media_problem(old.tenant_id, old.format, new.media_ids);
    if v_problem is not null then raise exception '%', v_problem using errcode = '23514'; end if;
  end if;

  if new.status is distinct from old.status then
    if not (   (old.status = 'proposed' and new.status in ('approved', 'rejected'))
            or (old.status = 'approved' and new.status = 'proposed')
            or (old.status in ('rejected', 'failed') and new.status = 'proposed')) then
      raise exception 'Statuswechsel % → % ist nicht erlaubt.', old.status, new.status using errcode = '42501';
    end if;
    if new.status = 'approved' then
      if new.scheduled_at is null or new.scheduled_at < now() + interval '5 minutes' then
        raise exception 'Bitte einen Zeitpunkt in der Zukunft wählen (mindestens 5 Minuten).' using errcode = '23514';
      end if;
      if old.format <> 'story' and length(btrim(new.caption)) = 0 then raise exception 'Der Text ist leer.' using errcode = '23514'; end if;
      if (length(new.caption) - length(replace(new.caption, '#', ''))) > 30 then
        raise exception 'Instagram erlaubt höchstens 30 Hashtags.' using errcode = '23514';
      end if;
      v_problem := public.kmu_media_problem(old.tenant_id, old.format, new.media_ids);
      if v_problem is not null then raise exception '%', v_problem using errcode = '23514'; end if;
      new.approved_at := now(); new.approved_by := auth.uid(); new.attempts := 0; new.last_error := null;
      new.remote_container_id := null; new.remote_children := null; new.runs := 0;
    elsif new.status = 'rejected' then
      new.rejected_at := now(); new.approved_at := null; new.approved_by := null;
    else
      new.approved_at := null; new.approved_by := null; new.rejected_at := null;
    end if;
  else
    if old.status = 'approved'
       and (new.caption, new.media_ids, new.scheduled_at) is distinct from (old.caption, old.media_ids, old.scheduled_at) then
      raise exception 'Freigegebene Beiträge zuerst zurücknehmen, dann ändern.' using errcode = '42501';
    end if;
    if old.status in ('rejected', 'failed') and (new.caption, new.media_ids) is distinct from (old.caption, old.media_ids) then
      raise exception 'Zuerst «Wieder aufnehmen», dann ändern.' using errcode = '42501';
    end if;
    new.approved_at := old.approved_at; new.approved_by := old.approved_by;
  end if;
  if new.caption is distinct from old.caption then new.edited := true; end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists kmu_posts_guard on public.kmu_posts;
create trigger kmu_posts_guard before insert or update on public.kmu_posts
  for each row execute function public.kmu_posts_guard();

-- ---------- activity (pilot KPIs) ----------
create table if not exists public.kmu_activity (
  id         bigint generated always as identity primary key,
  tenant_id  uuid not null references public.kmu_tenants (id) on delete cascade,
  user_id    uuid references auth.users (id) on delete set null default auth.uid(),
  kind       text not null check (kind in ('open', 'approve', 'unapprove', 'edit', 'reject', 'rewrite', 'photo', 'upload', 'connect', 'generate')),   -- photo = media changed
  post_id    uuid references public.kmu_posts (id) on delete set null,
  at         timestamptz not null default now()
);
create index if not exists kmu_activity_tenant on public.kmu_activity (tenant_id, at desc);
alter table public.kmu_activity enable row level security;
revoke all on public.kmu_activity from anon, authenticated;
grant select on public.kmu_activity to authenticated;
grant insert (tenant_id, kind) on public.kmu_activity to authenticated;
drop policy if exists "kmu_activity: read" on public.kmu_activity;
create policy "kmu_activity: read" on public.kmu_activity for select to authenticated using (public.kmu_can_access(tenant_id));
drop policy if exists "kmu_activity: open" on public.kmu_activity;
create policy "kmu_activity: open" on public.kmu_activity for insert to authenticated
  with check (public.kmu_can_access(tenant_id) and kind = 'open' and user_id = (select auth.uid()));

-- every decision on a post is written down by the database itself (not by the browser)
create or replace function public.kmu_posts_log()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_kind text;
begin
  if auth.uid() is null then return new; end if;   -- server runs are not customer activity
  v_kind := case
    when new.status = 'approved' and old.status <> 'approved' then 'approve'
    when old.status = 'approved' and new.status = 'proposed' then 'unapprove'
    when new.status = 'rejected' and old.status <> 'rejected' then 'reject'
    when new.caption is distinct from old.caption then 'edit'
    when new.media_ids is distinct from old.media_ids then 'photo'
  end;
  if v_kind is not null then
    insert into public.kmu_activity (tenant_id, user_id, kind, post_id) values (new.tenant_id, auth.uid(), v_kind, new.id);
  end if;
  return new;
end $$;
drop trigger if exists kmu_posts_log on public.kmu_posts;
create trigger kmu_posts_log after update on public.kmu_posts for each row execute function public.kmu_posts_log();

-- ---------- AI costs (server only, Christoph reads) ----------
create table if not exists public.kmu_usage (
  id         bigint generated always as identity primary key,
  tenant_id  uuid not null references public.kmu_tenants (id) on delete cascade,
  at         timestamptz not null default now(),
  kind       text not null,
  model      text,
  tokens_in  int not null default 0,
  tokens_out int not null default 0,
  cost_usd   numeric(10,5) not null default 0
);
create index if not exists kmu_usage_tenant on public.kmu_usage (tenant_id, at desc);
alter table public.kmu_usage enable row level security;
revoke all on public.kmu_usage from anon, authenticated;
grant select on public.kmu_usage to authenticated;
drop policy if exists "kmu_usage: admins" on public.kmu_usage;
create policy "kmu_usage: admins" on public.kmu_usage for select to authenticated using (public.is_qnh_admin());

-- one-time «Instagram verbinden» links: who started it, for which customer (server only, 30 minutes)
create table if not exists public.kmu_oauth (
  nonce      text primary key,
  tenant_id  uuid not null references public.kmu_tenants (id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.kmu_oauth enable row level security;
revoke all on public.kmu_oauth from anon, authenticated;

-- ---------- server-only functions ----------
create or replace function public.kmu_claim(p_post_id uuid default null, p_limit int default 5)
returns setof public.kmu_posts language plpgsql security definer set search_path = '' as $$
begin
  return query
    update public.kmu_posts p
       set status = 'publishing',
           attempts = p.attempts + case when p.status = 'approved' then 1 else 0 end,
           runs = p.runs + 1
     where p.id in (
       select q.id from public.kmu_posts q
       join public.kmu_tenants t on t.id = q.tenant_id and t.active and t.ig_user_id is not null
       where (p_post_id is null or q.id = p_post_id)
         and ((q.status = 'approved' and (q.scheduled_at <= now() or p_post_id is not null))   -- «Jetzt veröffentlichen» (QNH)
              or (q.status = 'publishing' and q.updated_at < now() - interval '3 minutes'))   -- a run lasts at most 2 minutes
       order by q.scheduled_at
       limit least(greatest(coalesce(p_limit, 5), 1), 20)
       for update of q skip locked)
    returning p.*;
end $$;
revoke all on function public.kmu_claim(uuid, int) from public, anon, authenticated;
grant execute on function public.kmu_claim(uuid, int) to service_role;

-- the gaming PC takes the oldest video that waits (or one it dropped 30 minutes ago)
create or replace function public.kmu_claim_video()
returns setof public.kmu_media language sql security definer set search_path = '' as $$
  update public.kmu_media m set status = 'processing', claimed_at = now()
   where m.id = (select q.id from public.kmu_media q
                  where q.kind = 'video' and (q.status = 'uploaded' or (q.status = 'processing' and q.claimed_at < now() - interval '30 minutes'))
                  order by q.created_at limit 1 for update skip locked)
  returning m.*
$$;
revoke all on function public.kmu_claim_video() from public, anon, authenticated;
grant execute on function public.kmu_claim_video() to service_role;

create or replace function public.kmu_token(p_tenant uuid)
returns text language sql stable security definer set search_path = '' as $$
  select s.decrypted_secret from vault.decrypted_secrets s where s.name = 'kmu_ig_' || p_tenant::text
$$;
revoke all on function public.kmu_token(uuid) from public, anon, authenticated;
grant execute on function public.kmu_token(uuid) to service_role;

create or replace function public.kmu_store_token(p_tenant uuid, p_token text, p_expires_at timestamptz)
returns void language plpgsql security definer set search_path = '' as $$
declare v_name text := 'kmu_ig_' || p_tenant::text; v_id uuid;
begin
  if not exists (select 1 from public.kmu_tenants where id = p_tenant) then raise exception 'Unknown tenant'; end if;
  select id into v_id from vault.secrets where name = v_name;
  if v_id is null then perform vault.create_secret(p_token, v_name);
  else perform vault.update_secret(v_id, p_token);
  end if;
  update public.kmu_tenants set token_expires_at = p_expires_at, token_refreshed_at = now() where id = p_tenant;
end $$;
revoke all on function public.kmu_store_token(uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.kmu_store_token(uuid, text, timestamptz) to service_role;

create or replace function public.kmu_forget_token(p_tenant uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from vault.secrets where name = 'kmu_ig_' || p_tenant::text;
  update public.kmu_tenants set ig_user_id = null, ig_username = null, ig_connected_at = null, token_expires_at = null where id = p_tenant;
end $$;
revoke all on function public.kmu_forget_token(uuid) from public, anon, authenticated;
grant execute on function public.kmu_forget_token(uuid) to service_role;

-- live updates in the app (a proposal arrives, a post went out)
do $$ begin
  alter publication supabase_realtime add table public.kmu_posts;
exception when duplicate_object then null; end $$;
do $$ begin
  alter publication supabase_realtime add table public.kmu_media;
exception when duplicate_object then null; end $$;
