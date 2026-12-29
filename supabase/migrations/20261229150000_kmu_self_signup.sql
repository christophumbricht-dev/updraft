-- CluPdraft self sign-up (29.12.2026, Christoph «Ja, selbst anlegen»).
-- Signups stay off for the whole QNH Core project; the kmu function creates the account itself, with a daily cap.
create or replace function public.kmu_signups_today()
returns int language sql stable security definer set search_path = '' as $$
  select count(*)::int from auth.users where created_at > now() - interval '24 hours';
$$;
revoke all on function public.kmu_signups_today() from public, anon, authenticated;
grant execute on function public.kmu_signups_today() to service_role;
