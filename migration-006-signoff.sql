-- Festival Seva migration 006: disclaimers and sign off on RSVPs
-- The forms a program uses live in events.settings.waiver. Each signature is stored here with the exact text signed.
-- Nobody can edit or delete a signed record through the app. Records stay if the program is deleted.
create table if not exists public.waiver_signatures (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  event_id uuid references public.events(id) on delete set null,
  rsvp_id uuid references public.rsvps(id) on delete set null,
  event_title text not null,
  event_starts_at timestamptz,
  signer_name text not null,
  contact text,
  children text,
  state text,
  version text,
  docs jsonb not null,           -- [{id,title,text,signature,agreed}] as shown to the guest
  signed_at timestamptz not null default now(),
  user_id uuid references auth.users(id) on delete set null
);
create index if not exists waiver_signatures_event on public.waiver_signatures (event_id);
create index if not exists waiver_signatures_org on public.waiver_signatures (org_id, signed_at desc);
alter table public.waiver_signatures enable row level security;
drop policy if exists waiver_read on public.waiver_signatures;
create policy waiver_read on public.waiver_signatures for select to authenticated using (is_leader(org_id));
revoke all on public.waiver_signatures from anon, authenticated;
grant select on public.waiver_signatures to authenticated;

-- Sign the program's forms, and send the RSVP in the same step when p_rsvp is given.
create or replace function public.sign_forms(p_event uuid, p_version text, p_signer text, p_contact text, p_children text, p_signatures jsonb, p_rsvp jsonb default null)
returns timestamptz language plpgsql security definer set search_path = public as $$
declare e events%rowtype; w jsonb; d jsonb; sig text; out_docs jsonb := '[]'::jsonb; rid uuid; ts timestamptz := now(); kids int := 0;
begin
  select * into e from events where id = p_event;
  if e.id is null or not (e.visibility in ('public', 'unlisted') or coalesce(is_member(e.org_id), false)) then raise exception 'This program is not open for RSVPs'; end if;
  w := e.settings -> 'waiver';
  if coalesce(w ->> 'on', '') <> 'true' then raise exception 'This program has no forms to sign'; end if;
  if (w ->> 'version') is distinct from p_version then raise exception 'The organizers just updated the forms. Please reload the page and read them again.'; end if;
  if length(trim(coalesce(p_signer, ''))) < 2 then raise exception 'Please type your full name to sign'; end if;
  if length(p_signer) > 200 or length(coalesce(p_contact, '')) > 300 or length(coalesce(p_children, '')) > 1000 then raise exception 'That text is too long'; end if;
  for d in select * from jsonb_array_elements(w -> 'docs') loop
    sig := trim(coalesce(p_signatures ->> (d ->> 'id'), ''));
    if length(sig) > 200 then raise exception 'That text is too long'; end if;
    if length(sig) < 2 and coalesce(d ->> 'optional', '') <> 'true' then raise exception 'Please read and sign: %', d ->> 'title'; end if;
    out_docs := out_docs || jsonb_build_array(jsonb_build_object('id', d ->> 'id', 'title', d ->> 'title', 'text', d ->> 'text', 'signature', nullif(sig, ''), 'agreed', length(sig) >= 2));
  end loop;
  if p_rsvp is not null then
    kids := coalesce((p_rsvp ->> 'kids')::int, 0);
    if kids > 0 and length(trim(coalesce(p_children, ''))) < 2 then raise exception 'Please name the children you are signing for'; end if;
    perform set_config('fs.signed', p_event::text, true);
    insert into rsvps (event_id, name, contact, adults, kids, note, status)
      values (p_event, trim(p_rsvp ->> 'name'), nullif(trim(coalesce(p_contact, '')), ''), coalesce((p_rsvp ->> 'adults')::int, 1), kids, nullif(p_rsvp ->> 'note', ''), 'going') returning id into rid;
    perform set_config('fs.signed', '', true);
  end if;
  insert into waiver_signatures (org_id, event_id, rsvp_id, event_title, event_starts_at, signer_name, contact, children, state, version, docs, signed_at, user_id)
    values (e.org_id, e.id, rid, e.title, e.starts_at, trim(p_signer), nullif(trim(coalesce(p_contact, '')), ''), nullif(trim(coalesce(p_children, '')), ''), w ->> 'state', p_version, out_docs, ts, auth.uid());
  return ts;
end $$;
revoke all on function public.sign_forms(uuid, text, text, text, text, jsonb, jsonb) from public;
grant execute on function public.sign_forms(uuid, text, text, text, text, jsonb, jsonb) to anon, authenticated;

-- RSVPs stop at the closing date set by the organizers (events.settings.rsvp.closes).
-- A guest cannot skip the forms by sending "Yes, I'll come" another way. Organizers can still add guests by hand.
create or replace function public.rsvp_needs_forms() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.role() in ('anon', 'authenticated') and exists (select 1 from events where id = new.event_id
     and nullif(settings -> 'rsvp' ->> 'closes', '')::timestamptz <= now() and not coalesce(is_member(org_id), false) and not is_log_admin())
  then raise exception 'RSVPs are closed for this program'; end if;
  if new.status = 'going' and coalesce(current_setting('fs.signed', true), '') <> new.event_id::text and auth.role() in ('anon', 'authenticated')
     and exists (select 1 from events where id = new.event_id and settings -> 'waiver' ->> 'on' = 'true' and not coalesce(is_member(org_id), false) and not is_log_admin())
  then raise exception 'Please reload the page. This program asks guests to sign a form with the RSVP.'; end if;
  return new;
end $$;
drop trigger if exists rsvp_needs_forms on public.rsvps;
create trigger rsvp_needs_forms before insert on public.rsvps for each row execute function public.rsvp_needs_forms();

-- The two site admin accounts (is_log_admin: betaroof@gmail.com and vpdas.kks@gmail.com, confirmed emails only)
-- can see and correct RSVPs, and edit the RSVP page, in every group's programs. Signed forms stay unchangeable.
drop policy if exists rsvps_site_admin on public.rsvps;
create policy rsvps_site_admin on public.rsvps for all to authenticated using (is_log_admin()) with check (is_log_admin());
drop policy if exists events_site_admin_read on public.events;
create policy events_site_admin_read on public.events for select to authenticated using (is_log_admin());
drop policy if exists events_site_admin_update on public.events;
create policy events_site_admin_update on public.events for update to authenticated using (is_log_admin()) with check (is_log_admin());
