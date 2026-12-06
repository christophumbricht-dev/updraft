-- Updraft – kmu_posts_log() is a trigger function: nobody calls it over the API (Supabase security advisor, 6.12.2026).
-- Triggers still fire without EXECUTE for the caller. Safe to run more than once.
revoke all on function public.kmu_posts_log() from public, anon, authenticated;
