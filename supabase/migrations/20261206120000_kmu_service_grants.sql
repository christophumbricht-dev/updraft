-- Updraft – the Edge Function (service_role) needs full rights on the kmu_ tables.
-- QNH Core no longer grants them by default to new tables (seen 6.12.2026: «permission denied for table kmu_tenants»).
-- Safe to run more than once.
do $$
declare t text;
begin
  for t in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relkind in ('r', 'p') and c.relname like 'kmu\_%'
  loop
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
  end loop;
end $$;
grant usage, select on all sequences in schema public to service_role;
