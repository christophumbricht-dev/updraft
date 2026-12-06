-- Updraft – review 6.12.2026: no double post after a new approval, no post days late, nothing stuck in «publishing».
-- Safe to run more than once.

-- containers of earlier approvals; only the server and the guard write it (no column right for authenticated)
alter table public.kmu_posts add column if not exists old_containers text[] not null default '{}';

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
      -- an earlier container may already be online (lost answer): keep it, the publisher checks it before posting again
      if old.remote_container_id is not null then new.old_containers := array_append(old.old_containers, old.remote_container_id); end if;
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

create or replace function public.kmu_claim(p_post_id uuid default null, p_limit int default 5)
returns setof public.kmu_posts language plpgsql security definer set search_path = '' as $$
begin
  -- never post days late: a post more than 12 hours overdue (Instagram not connected, company paused, outage) stops
  update public.kmu_posts q set status = 'failed',
         last_error = 'Nicht veröffentlicht: der geplante Zeitpunkt ist mehr als 12 Stunden vorbei. Bitte «Wieder aufnehmen», neue Zeit wählen und freigeben.'
   where q.status = 'approved' and q.remote_media_id is null and q.scheduled_at < now() - interval '12 hours';
  -- a post that stays «publishing» for 3 hours is stuck (Instagram disconnected or company paused while it ran)
  update public.kmu_posts q set status = 'failed',
         last_error = 'Nicht veröffentlicht: die Verbindung zu Instagram fehlte. Bitte auf Instagram nachsehen, dann «Wieder aufnehmen» und neu freigeben.'
   where q.status = 'publishing' and q.remote_media_id is null and q.updated_at < now() - interval '3 hours';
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
revoke all on function public.kmu_posts_guard() from public, anon, authenticated;
