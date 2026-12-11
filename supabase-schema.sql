create table if not exists public.iki_team_roles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  role text not null check (role in ('admin', 'finance', 'ceo')),
  display_name text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.iki_workspace (
  id text primary key check (id = 'main'),
  payload jsonb not null,
  revision bigint not null default 1,
  updated_at timestamptz not null default now()
);

-- Initial setup:
-- 1. Create each person under Supabase Dashboard > Authentication > Users.
-- 2. Run one INSERT per person below, replacing the email and display name.
--    Assign the first trusted account the admin role.
-- insert into public.iki_team_roles (user_id, role, display_name)
-- select id, 'admin', 'Nama Admin' from auth.users where email = 'admin@example.com';
-- select id, 'finance', 'Nama Finance' from auth.users where email = 'finance@example.com';
-- select id, 'ceo', 'Nama CEO' from auth.users where email = 'ceo@example.com';

create or replace function public.iki_current_role()
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select role
  from public.iki_team_roles
  where user_id = auth.uid()
$$;

alter table public.iki_team_roles enable row level security;
alter table public.iki_workspace enable row level security;

drop policy if exists "Team members can read their own role" on public.iki_team_roles;
create policy "Team members can read their own role"
  on public.iki_team_roles for select
  to authenticated
  using (user_id = auth.uid());

drop policy if exists "Team members can read workspace" on public.iki_workspace;
create policy "Team members can read workspace"
  on public.iki_workspace for select
  to authenticated
  using (public.iki_current_role() in ('admin', 'finance', 'ceo'));

drop policy if exists "Admins can initialize workspace" on public.iki_workspace;
create policy "Admins can initialize workspace"
  on public.iki_workspace for insert
  to authenticated
  with check (public.iki_current_role() = 'admin');

revoke all on public.iki_team_roles from anon, authenticated;
grant select on public.iki_team_roles to authenticated;
revoke all on public.iki_workspace from anon, authenticated;
grant select, insert on public.iki_workspace to authenticated;

create or replace function public.iki_save_workspace(
  p_payload jsonb,
  p_expected_revision bigint
)
returns bigint
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  next_revision bigint;
begin
  if coalesce(public.iki_current_role(), '') not in ('admin', 'finance') then
    raise exception 'Role is read-only or not assigned'
      using errcode = '42501';
  end if;

  if jsonb_typeof(p_payload) <> 'object' then
    raise exception 'Workspace payload must be a JSON object'
      using errcode = '22023';
  end if;

  update public.iki_workspace
  set payload = p_payload,
      revision = revision + 1,
      updated_at = now()
  where id = 'main'
    and revision = p_expected_revision
  returning revision into next_revision;

  if next_revision is null then
    raise exception 'Workspace changed in another session; reload before saving'
      using errcode = '40001';
  end if;

  return next_revision;
end;
$$;

revoke all on function public.iki_current_role() from public;
grant execute on function public.iki_current_role() to authenticated;
revoke all on function public.iki_save_workspace(jsonb, bigint) from public;
grant execute on function public.iki_save_workspace(jsonb, bigint) to authenticated;
