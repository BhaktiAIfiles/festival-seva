-- Festival Seva migration 007: festival admins. Run after migration 006.
-- A festival admin runs ONE program: its details, teams, checklist, menu, equipment, guests, chat and saved items.
-- They get nothing else: not the group, not its other programs, not its members, donations or suppliers, and not the app.
-- Access goes by confirmed sign-in email, so there is no link that can be passed on.
create table if not exists public.event_admins (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  email text not null check (email = lower(trim(email)) and email like '%_@_%' and length(email) <= 200),
  name text not null check (length(trim(name)) between 1 and 200),
  team_id uuid references public.teams(id) on delete set null,
  added_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  unique (event_id, email)
);
alter table public.event_admins enable row level security;

create or replace function public.is_event_admin(e uuid) returns boolean
language sql stable security definer set search_path = public, auth as $$
  select exists (select 1 from event_admins a join auth.users u on lower(u.email) = a.email
    where a.event_id = e and u.id = auth.uid() and u.email_confirmed_at is not null);
$$;
-- The festival's own admins, plus the two site admin accounts, who have control everywhere.
create or replace function public.runs_event(e uuid) returns boolean
language sql stable security definer set search_path = public as $$ select e is not null and (is_event_admin(e) or is_log_admin()); $$;
create or replace function public.my_festivals() returns setof uuid
language sql stable security definer set search_path = public, auth as $$
  select a.event_id from event_admins a join auth.users u on lower(u.email) = a.email where u.id = auth.uid() and u.email_confirmed_at is not null;
$$;
revoke all on function public.my_festivals() from public;
grant execute on function public.my_festivals() to authenticated;

-- Invited by the festival's owners (the group's admins), its other festival admins, or a site admin.
-- Owners can remove anyone; a festival admin can remove only people they invited.
drop policy if exists event_admins_read on public.event_admins;
drop policy if exists event_admins_add on public.event_admins;
drop policy if exists event_admins_change on public.event_admins;
drop policy if exists event_admins_remove on public.event_admins;
create policy event_admins_read on public.event_admins for select to authenticated using (is_leader(event_org(event_id)) or runs_event(event_id));
create policy event_admins_add on public.event_admins for insert to authenticated with check (added_by = auth.uid() and (is_org_admin(event_org(event_id)) or runs_event(event_id)));
create policy event_admins_remove on public.event_admins for delete to authenticated using (is_org_admin(event_org(event_id)) or is_log_admin() or (added_by = auth.uid() and is_event_admin(event_id)));
revoke all on public.event_admins from anon, authenticated;
grant select, insert, delete on public.event_admins to authenticated;

drop policy if exists events_run_read on public.events;
drop policy if exists events_run_update on public.events;
drop policy if exists events_site_admin_delete on public.events;
create policy events_run_read on public.events for select to authenticated using (runs_event(id));
create policy events_run_update on public.events for update to authenticated using (runs_event(id)) with check (runs_event(id));
create policy events_site_admin_delete on public.events for delete to authenticated using (is_log_admin());
-- A program can't be moved to another group by someone who doesn't lead both.
create or replace function public.event_stays_in_group() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.org_id is distinct from old.org_id and auth.role() in ('anon', 'authenticated') and not (is_leader(old.org_id) and is_leader(new.org_id))
  then raise exception 'A program cannot be moved to another group'; end if;
  return new;
end $$;
drop trigger if exists event_stays_in_group on public.events;
create trigger event_stays_in_group before update of org_id on public.events for each row execute function public.event_stays_in_group();

do $$ declare t text; begin
  foreach t in array array['teams', 'tasks', 'rsvps', 'guest_questions', 'menu_items', 'event_equipment'] loop
    execute format('drop policy if exists %I on public.%I', t || '_run', t);
    execute format('create policy %I on public.%I for all to authenticated using (runs_event(event_id)) with check (runs_event(event_id))', t || '_run', t);
  end loop;
end $$;
-- Chat and saved items also hold group-wide rows, so these cover only the ones that belong to the festival.
drop policy if exists messages_run_read on public.messages;
drop policy if exists messages_run_add on public.messages;
drop policy if exists messages_run_delete on public.messages;
create policy messages_run_read on public.messages for select to authenticated using (runs_event(event_id));
create policy messages_run_add on public.messages for insert to authenticated with check (runs_event(event_id) and org_id = event_org(event_id) and user_id = auth.uid());
create policy messages_run_delete on public.messages for delete to authenticated using (runs_event(event_id));
drop policy if exists saves_run_read on public.saves;
drop policy if exists saves_run_delete on public.saves;
create policy saves_run_read on public.saves for select to authenticated using (runs_event(event_id));
create policy saves_run_delete on public.saves for delete to authenticated using (runs_event(event_id));
drop policy if exists waiver_run_read on public.waiver_signatures;
create policy waiver_run_read on public.waiver_signatures for select to authenticated using (runs_event(event_id));

-- Festival admins can add guests by hand too, like other organizers.
create or replace function public.rsvp_needs_forms() returns trigger language plpgsql security definer set search_path = public as $$
declare e events%rowtype;
begin
  if coalesce(auth.role(), '') not in ('anon', 'authenticated') then return new; end if;
  select * into e from events where id = new.event_id;
  if coalesce(is_member(e.org_id), false) or coalesce(runs_event(e.id), false) then return new; end if;
  if nullif(e.settings -> 'rsvp' ->> 'closes', '')::timestamptz <= now() then raise exception 'RSVPs are closed for this program'; end if;
  if new.status = 'going' and e.settings -> 'waiver' ->> 'on' = 'true' and coalesce(current_setting('fs.signed', true), '') <> new.event_id::text
  then raise exception 'Please reload the page. This program asks guests to sign a form with the RSVP.'; end if;
  return new;
end $$;
