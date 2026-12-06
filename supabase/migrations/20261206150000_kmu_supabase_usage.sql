-- Updraft – how full QNH Core is (Christoph 6.12.2026: «wie stellst du sicher, dass wir bei supabase nie überschreiten?»).
-- The whole project counts (cockpit and other apps share it), not only Updraft. Server only: the Edge Function
-- (QNH admins in the «QNH» tab, the gaming PC once a day). Safe to run more than once.
create or replace function public.kmu_supabase_usage()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'db_bytes', pg_database_size(current_database()),
    'storage_bytes', coalesce((select sum((o.metadata ->> 'size')::bigint) from storage.objects o), 0),
    'users', (select count(*) from auth.users),
    'at', now());
$$;
revoke all on function public.kmu_supabase_usage() from public, anon, authenticated;
grant execute on function public.kmu_supabase_usage() to service_role;
