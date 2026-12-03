-- SKUFlow launch brief, batch C: new plan limits, Founding Pro and the free Pro period.
-- Run once in Supabase → SQL Editor, AFTER skuflow_batch_a.sql. Safe to run again.
-- Runs as one transaction: if any statement fails, nothing is changed.
begin;

-- Founding Pro (£7.99, locked in) and when a new account's free Pro period ends.
-- Neither can be edited from the app (batch A only lets users change names).
alter table workspaces add column if not exists founding      boolean not null default false;
alter table workspaces add column if not exists trial_ends_at timestamptz;

-- Limits now count UNSOLD listings only: Core 500, Plus 1,000, Pro 2,000.
alter table workspaces alter column listing_limit set default 500;

-- A workspace already holding more unsold listings than its new limit keeps its
-- current limit, so nobody is locked out. Internal workspaces are left alone.
with usage as (
  select w.id,
         count(item) filter (where (item ->> 'sold') is distinct from 'true') as unsold
  from workspaces w
  left join app_state a on a.workspace_id = w.id
  left join lateral jsonb_array_elements(
         case when jsonb_typeof(a.listings) = 'array' then a.listings else '[]'::jsonb end
       ) as item on true
  group by w.id
)
update workspaces w
set listing_limit = case w.tier when 'core' then 500 when 'plus' then 1000 else 2000 end
from usage u
where u.id = w.id
  and w.tier in ('core','plus','pro')
  and u.unsold <= case w.tier when 'core' then 500 when 'plus' then 1000 else 2000 end;

-- New accounts start on Pro for the free period.
create or replace function create_workspace_and_profile(p_workspace_name text, p_full_name text)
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

  insert into workspaces (name, tier, listing_limit, trial_ends_at)
  values (p_workspace_name, 'pro', 2000, now() + interval '30 days')
  returning id into new_workspace_id;

  insert into profiles (id, workspace_id, full_name, email, is_admin, onboarding_complete)
  values (auth.uid(), new_workspace_id, p_full_name, auth.email(), false, false);

  return new_workspace_id;
end;
$$;

commit;

-- ─────────────────────────────────────────
-- CHECK. The grid lists every workspace with its limit and unsold count.
-- "blocks_delete" should be empty on every row. If it names a table,
-- "Delete account" would fail for anyone with rows in that table.
-- ─────────────────────────────────────────
select w.name as workspace, w.tier, w.listing_limit,
       (select count(*)
          from app_state a,
               jsonb_array_elements(case when jsonb_typeof(a.listings) = 'array' then a.listings else '[]'::jsonb end) item
         where a.workspace_id = w.id and (item ->> 'sold') is distinct from 'true') as unsold,
       w.founding, w.trial_ends_at,
       (select string_agg(c.conrelid::regclass::text, ', ')
          from pg_constraint c
         where c.contype = 'f' and c.confrelid = 'public.workspaces'::regclass
           and c.confdeltype not in ('c','n')) as blocks_delete
from workspaces w
order by (w.tier = 'internal') desc, w.name;

-- ─────────────────────────────────────────
-- BETA TESTERS → FOUNDING PRO. Run separately, with their real email addresses
-- (remove the leading "--" first).
-- ─────────────────────────────────────────
-- update workspaces w
-- set tier = 'pro', listing_limit = greatest(w.listing_limit, 2000), founding = true
-- from profiles p
-- where p.workspace_id = w.id and w.tier <> 'internal'
--   and p.email in ('tester@example.com');
