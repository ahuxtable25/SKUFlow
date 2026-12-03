-- SKUFlow launch brief, batch A.
-- Run once in Supabase → SQL Editor. Safe to run again.
-- Runs as one transaction: if any statement fails, nothing is changed.
begin;

-- ─────────────────────────────────────────
-- 1. CLOSE TWO HOLES IN THE ACCOUNT RULES
-- Signed-in users could edit any column of their own workspace (tier,
-- listing_limit) and profile (workspace_id, is_admin). The app only ever
-- changes names and the onboarding flag, so allow exactly those.
-- ─────────────────────────────────────────
revoke insert, update, delete on table workspaces from anon, authenticated;
revoke insert, update, delete on table profiles   from anon, authenticated;
grant update (name)                           on table workspaces to authenticated;
grant update (full_name, onboarding_complete) on table profiles   to authenticated;

-- Every self-serve sign-up was being created as an admin, and admins can read
-- the whole waitlist. New accounts are no longer admins.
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

  insert into workspaces (name, tier, listing_limit)
  values (p_workspace_name, 'core', 1000)
  returning id into new_workspace_id;

  insert into profiles (id, workspace_id, full_name, email, is_admin, onboarding_complete)
  values (auth.uid(), new_workspace_id, p_full_name, auth.email(), false, false);

  return new_workspace_id;
end;
$$;

-- Existing accounts: only internal workspaces keep admin.
update profiles p set is_admin = false
where p.is_admin
  and not exists (select 1 from workspaces w where w.id = p.workspace_id and w.tier = 'internal');

-- ─────────────────────────────────────────
-- 2. DRAFT LOG AND MONTHLY ALLOWANCE
-- One row per draft. Drafts used = rows for the workspace this month (UK time).
-- Only the server (service role) can write.
-- ─────────────────────────────────────────
create table if not exists draft_log (
  id            bigint generated always as identity primary key,
  workspace_id  uuid not null references workspaces(id) on delete cascade,
  user_id       uuid,
  month         date not null,
  kind          text not null,
  model         text,
  input_tokens  integer,
  output_tokens integer,
  created_at    timestamptz not null default now()
);
create index if not exists draft_log_workspace_month on draft_log (workspace_id, month);

alter table draft_log enable row level security;
drop policy if exists "read own drafts" on draft_log;
create policy "read own drafts" on draft_log
  for select
  using (workspace_id = (select workspace_id from profiles where id = auth.uid()));
revoke insert, update, delete on table draft_log from anon, authenticated;

create or replace function consume_draft(p_workspace uuid, p_user uuid, p_kind text)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tier  text;
  v_limit integer;
  v_used  integer;
  v_id    bigint;
  v_month date := date_trunc('month', now() at time zone 'Europe/London')::date;
begin
  select tier into v_tier from workspaces where id = p_workspace and is_active;
  if v_tier is null then
    return json_build_object('allowed', false, 'reason', 'inactive');
  end if;

  -- Core 20, Plus 50, Pro (including founding) 1000, internal unlimited
  v_limit := case v_tier when 'internal' then null when 'pro' then 1000 when 'plus' then 50 else 20 end;

  -- one at a time per workspace, so parallel requests can't slip past the limit
  perform pg_advisory_xact_lock(hashtext('draft:' || p_workspace::text));

  select count(*) into v_used from draft_log where workspace_id = p_workspace and month = v_month;
  if v_limit is not null and v_used >= v_limit then
    return json_build_object('allowed', false, 'reason', 'limit', 'used', v_used, 'limit', v_limit);
  end if;

  insert into draft_log (workspace_id, user_id, month, kind)
  values (p_workspace, p_user, v_month, p_kind)
  returning id into v_id;

  return json_build_object('allowed', true, 'id', v_id, 'used', v_used + 1, 'limit', v_limit);
end;
$$;

revoke all on function consume_draft(uuid, uuid, text) from public, anon, authenticated;
grant execute on function consume_draft(uuid, uuid, text) to service_role;

-- ─────────────────────────────────────────
-- 3. WAITLIST COUNTER
-- Returns only the total, never names or emails.
-- ─────────────────────────────────────────
create or replace function waitlist_count()
returns integer
language sql
stable
security definer
set search_path = public
as $$ select count(*)::int from waitlist $$;

revoke all on function waitlist_count() from public;
grant execute on function waitlist_count() to anon, authenticated;

commit;

-- ─────────────────────────────────────────
-- 4. CHECK: the results grid should list only accounts you recognise.
-- ─────────────────────────────────────────
select w.name as workspace, w.tier, w.listing_limit, p.email, p.is_admin,
       waitlist_count() as waitlist_total
from workspaces w
left join profiles p on p.workspace_id = w.id
order by (w.tier = 'internal') desc, p.is_admin desc, w.name;
