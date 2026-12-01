-- Festival Seva migration 002: RSVP status, check-in, organizer-entered RSVPs
alter table public.rsvps add column if not exists status text not null default 'going';
alter table public.rsvps drop constraint if exists rsvps_status_check;
alter table public.rsvps add constraint rsvps_status_check check (status in ('going','maybe','no'));
alter table public.rsvps add column if not exists checked_in boolean not null default false;
alter table public.rsvps add column if not exists source text not null default 'guest';
drop policy if exists rsvps_insert_members on public.rsvps;
create policy rsvps_insert_members on public.rsvps for insert to authenticated with check (is_member(event_org(event_id)));
drop policy if exists rsvps_update on public.rsvps;
create policy rsvps_update on public.rsvps for update to authenticated using (is_member(event_org(event_id))) with check (is_member(event_org(event_id)));
do $$ begin
  begin alter publication supabase_realtime add table public.rsvps; exception when others then null; end;
  begin alter publication supabase_realtime add table public.guest_questions; exception when others then null; end;
end $$;
