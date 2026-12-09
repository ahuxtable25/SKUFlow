-- SKU Flow: "Where did you hear about us?" on the sign-up form.
-- Run once in Supabase > SQL Editor. Safe to run BEFORE the app update goes live
-- (the old app keeps working), and the new app still signs people up if this has
-- not been run yet (it just doesn't save the answer).

begin;

alter table workspaces add column if not exists heard_from text;

-- Replace the sign-up function with one that also takes the answer (optional).
drop function if exists create_workspace_and_profile(text, text);

create or replace function create_workspace_and_profile(
  p_workspace_name text,
  p_full_name text,
  p_heard_from text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  new_workspace_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  if exists (select 1 from profiles where id = auth.uid()) then
    raise exception 'Profile already exists for this user';
  end if;

  insert into workspaces (name, tier, listing_limit, trial_ends_at, heard_from)
  values (p_workspace_name, 'pro', 2000, now() + interval '30 days',
          nullif(left(trim(coalesce(p_heard_from, '')), 150), ''))
  returning id into new_workspace_id;

  insert into profiles (id, workspace_id, full_name, email, is_admin, onboarding_complete)
  values (auth.uid(), new_workspace_id, p_full_name, auth.email(), false, false);

  return new_workspace_id;
end;
$$;

grant execute on function create_workspace_and_profile(text, text, text) to authenticated;

commit;

-- CHECK: the function should exist with three arguments, and the column should be there.
select proname, pg_get_function_arguments(oid) as arguments
from pg_proc where proname = 'create_workspace_and_profile';

-- To see where sign-ups came from (newest first):
-- select name, heard_from, created_at from workspaces order by created_at desc;
