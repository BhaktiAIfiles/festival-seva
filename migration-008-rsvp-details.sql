-- Festival Seva migration 008: guests' arrival time, phone, email and address, and signing links for each RSVP. Run after 006 and 007, before the app update.
alter table public.rsvps add column if not exists arrives_at timestamptz;
alter table public.rsvps add column if not exists phone text check (length(phone) <= 60);
alter table public.rsvps add column if not exists email text check (length(email) <= 200);
alter table public.rsvps add column if not exists address text check (length(address) <= 400);

-- Same as in migration 006, and now also keeps those details. When p_rsvp holds only an "id", the signature is
-- attached to that existing RSVP (a guest who replied before the forms were turned on, or was added by hand).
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
  if p_rsvp ? 'id' then
    select id into rid from rsvps where id = nullif(p_rsvp ->> 'id', '')::uuid and event_id = p_event;
  elsif p_rsvp is not null then
    kids := coalesce((p_rsvp ->> 'kids')::int, 0);
    if kids > 0 and length(trim(coalesce(p_children, ''))) < 2 then raise exception 'Please name the children you are signing for'; end if;
    perform set_config('fs.signed', p_event::text, true);
    insert into rsvps (event_id, name, contact, adults, kids, note, arrives_at, phone, email, address, status)
      values (p_event, trim(p_rsvp ->> 'name'), nullif(trim(coalesce(p_contact, '')), ''), coalesce((p_rsvp ->> 'adults')::int, 1), kids, nullif(p_rsvp ->> 'note', ''), nullif(p_rsvp ->> 'arrives_at', '')::timestamptz,
        nullif(trim(p_rsvp ->> 'phone'), ''), nullif(trim(p_rsvp ->> 'email'), ''), nullif(trim(p_rsvp ->> 'address'), ''), 'going') returning id into rid;
    perform set_config('fs.signed', '', true);
  end if;
  insert into waiver_signatures (org_id, event_id, rsvp_id, event_title, event_starts_at, signer_name, contact, children, state, version, docs, signed_at, user_id)
    values (e.org_id, e.id, rid, e.title, e.starts_at, trim(p_signer), nullif(trim(coalesce(p_contact, '')), ''), nullif(trim(coalesce(p_children, '')), ''), w ->> 'state', p_version, out_docs, ts, auth.uid());
  return ts;
end $$;
