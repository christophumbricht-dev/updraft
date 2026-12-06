-- Updraft – scheduled jobs. Apply AFTER the Edge Function "kmu" is deployed.
-- Uses the two Vault secrets the cockpit already has (qnh_project_url, social_cron_secret);
-- the function checks the same value as SOCIAL_CRON_SECRET. Safe to run more than once.

create extension if not exists pg_cron;
create extension if not exists pg_net;

create or replace function public.kmu_call(p_op text)
returns bigint language sql security definer set search_path = '' as $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'qnh_project_url') || '/functions/v1/kmu',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'social_cron_secret')),
    body := jsonb_build_object('op', p_op),
    timeout_milliseconds := 150000)
$$;
revoke all on function public.kmu_call(text) from public, anon, authenticated;

select cron.schedule('kmu-publish',        '3-59/10 * * * *', $$ select public.kmu_call('publish') $$);         -- every 10 min (offset to social-publish)
select cron.schedule('kmu-refresh-tokens', '29 3 * * 1',      $$ select public.kmu_call('refresh-tokens') $$);  -- Mondays 03:29 UTC
select cron.schedule('kmu-weekly',         '7,37 5 * * 4',    $$ select public.kmu_call('weekly') $$);          -- Thursdays 05:07 and 05:37 UTC: proposals for next week (second run finishes what the first could not)
