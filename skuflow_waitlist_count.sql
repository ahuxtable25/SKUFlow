-- Lets the public /waitlist page show how many people have joined, without
-- exposing any names or emails (the table itself stays admin-read-only).
-- Run once in Supabase → SQL Editor.
create or replace function waitlist_count()
returns integer
language sql
stable
security definer
set search_path = public
as $$ select count(*)::int from waitlist $$;

revoke all on function waitlist_count() from public;
grant execute on function waitlist_count() to anon, authenticated;
