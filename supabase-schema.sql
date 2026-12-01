-- Festival Seva database schema (Supabase / Postgres)
-- Run once in Supabase: SQL Editor > New query > paste > Run.
-- Safe to re-run: uses IF NOT EXISTS and CREATE OR REPLACE where possible.

create extension if not exists pgcrypto;

-- ---------- People ----------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  name text,
  phone text,
  status text not null default 'online' check (status in ('online','busy','away','hidden')),
  busy_minutes int,
  last_seen timestamptz default now(),
  plan text not null default 'free' check (plan in ('free','supporter','custom')),
  plan_until timestamptz,
  created_at timestamptz default now()
);

create table if not exists public.app_admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);

-- create a profile row automatically when someone signs up
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, name)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name', split_part(new.email,'@',1)))
  on conflict (id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
for each row execute function public.handle_new_user();

-- ---------- Groups (temples, centres, Bhakti Vriksha groups) ----------
create table if not exists public.orgs (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  tradition text default 'ISKCON',
  city text,
  lat double precision,
  lng double precision,
  invite_code text unique default upper(substr(md5(random()::text),1,8)),
  created_by uuid references auth.users(id) default auth.uid(),
  created_at timestamptz default now()
);

create table if not exists public.org_members (
  org_id uuid references public.orgs(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  role text not null default 'member' check (role in ('admin','leader','member')),
  joined_at timestamptz default now(),
  primary key (org_id, user_id)
);

create or replace function public.is_member(o uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from org_members where org_id = o and user_id = auth.uid());
$$;
create or replace function public.is_leader(o uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from org_members where org_id = o and user_id = auth.uid() and role in ('admin','leader'));
$$;
create or replace function public.is_org_admin(o uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from org_members where org_id = o and user_id = auth.uid() and role = 'admin');
$$;
create or replace function public.is_app_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from app_admins where user_id = auth.uid());
$$;

-- creator becomes admin
create or replace function public.add_creator_admin() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into org_members (org_id, user_id, role) values (new.id, new.created_by, 'admin')
  on conflict do nothing;
  return new;
end $$;
drop trigger if exists org_creator_admin on public.orgs;
create trigger org_creator_admin after insert on public.orgs
for each row execute function public.add_creator_admin();

-- join a group with its invite code
create or replace function public.join_org(code text) returns uuid
language plpgsql security definer set search_path = public as $$
declare o uuid;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  select id into o from orgs where invite_code = upper(trim(code));
  if o is null then raise exception 'That invite code was not found'; end if;
  insert into org_members (org_id, user_id, role) values (o, auth.uid(), 'member') on conflict do nothing;
  return o;
end $$;

-- ---------- Events ----------
create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  title text not null,
  kind text not null default 'Sunday Feast',
  starts_at timestamptz,
  hours numeric default 3,
  venue text,
  address text,
  city text,
  lat double precision,
  lng double precision,
  expected int default 50,
  kids_pct int default 15,
  setting text default 'suburban' check (setting in ('urban','suburban','rural')),
  fasting text,
  visibility text not null default 'members' check (visibility in ('public','unlisted','members','private')),
  slug text unique default lower(substr(md5(random()::text),1,10)),
  description text,
  faq jsonb default '[]'::jsonb,
  settings jsonb default '{}'::jsonb,
  created_by uuid references auth.users(id) default auth.uid(),
  created_at timestamptz default now()
);
alter table public.events add column if not exists archived_at timestamptz;
alter table public.events add column if not exists notes text;

-- invite links: an admin makes a link for a role (admin, leader or member)
create table if not exists public.invites (
  code text primary key default lower(substr(md5(random()::text || clock_timestamp()::text),1,12)),
  org_id uuid not null references public.orgs(id) on delete cascade,
  role text not null default 'member' check (role in ('admin','leader','member')),
  label text,
  max_uses int,
  uses int not null default 0,
  expires_at timestamptz default now() + interval '30 days',
  created_by uuid references auth.users(id) default auth.uid(),
  created_at timestamptz default now()
);

create or replace function public.join_invite(code text) returns uuid
language plpgsql security definer set search_path = public as $$
declare i invites%rowtype; rk int; cur text;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  select * into i from invites where invites.code = lower(trim(join_invite.code)) for update;
  if i.code is null then raise exception 'This invite link is not valid'; end if;
  if i.expires_at is not null and i.expires_at < now() then raise exception 'This invite link has expired. Ask your admin for a new one.'; end if;
  if i.max_uses is not null and i.uses >= i.max_uses then raise exception 'This invite link has been used up. Ask your admin for a new one.'; end if;
  select role into cur from org_members where org_id = i.org_id and user_id = auth.uid();
  if cur is null then
    insert into org_members (org_id, user_id, role) values (i.org_id, auth.uid(), i.role);
  elsif (case i.role when 'admin' then 3 when 'leader' then 2 else 1 end) > (case cur when 'admin' then 3 when 'leader' then 2 else 1 end) then
    update org_members set role = i.role where org_id = i.org_id and user_id = auth.uid();
  end if;
  update invites set uses = uses + 1 where invites.code = i.code;
  return i.org_id;
end $$;

create table if not exists public.teams (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  name text not null,
  leader_name text,
  leader_id uuid references auth.users(id),
  assistants text,
  contact text,
  notes text,
  created_at timestamptz default now()
);

create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  area text default 'General',
  title text not null,
  team_id uuid references public.teams(id) on delete set null,
  due date,
  done boolean default false,
  sort int default 0,
  created_at timestamptz default now()
);

create table if not exists public.rsvps (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  name text not null,
  contact text,
  adults int default 1 check (adults between 0 and 200),
  kids int default 0 check (kids between 0 and 200),
  note text,
  created_at timestamptz default now()
);

create table if not exists public.guest_questions (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  question text not null,
  contact text,
  answer text,
  created_at timestamptz default now()
);

-- ---------- Prasadam ----------
create table if not exists public.recipes (
  id uuid primary key default gen_random_uuid(),
  author uuid references auth.users(id) default auth.uid(),
  author_name text,
  title text not null,
  category text not null default 'Sabji',
  story text,
  serves int not null default 10,
  ingredients jsonb not null default '[]'::jsonb,  -- [{q:number, unit:text, name:text}]
  steps jsonb not null default '[]'::jsonb,         -- [text]
  vegan boolean default false,
  vegan_note text,
  festivals text[] default '{}',
  tips text,
  source text,
  photos text[] default '{}',
  level text not null default 'community' check (level in ('community','confirmed','elder','festival','shelf')),
  confirmed_by uuid references auth.users(id),
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create table if not exists public.recipe_votes (
  recipe_id uuid references public.recipes(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade default auth.uid(),
  stars int check (stars between 1 and 5),
  liked boolean default false,
  cooked boolean default false,
  primary key (recipe_id, user_id)
);

create table if not exists public.menu_items (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  recipe_id uuid references public.recipes(id) on delete cascade,
  plates int not null default 50,
  created_at timestamptz default now()
);

-- ---------- Garlands, suppliers, donations, saves ----------
create table if not exists public.garland_sizes (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  name text not null,
  length_in numeric,
  notes text
);

create table if not exists public.suppliers (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  name text not null,
  category text default 'Groceries',
  contact text,
  phone text,
  email text,
  url text,
  city text,
  notes text,
  created_at timestamptz default now()
);

create table if not exists public.donation_methods (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  kind text not null check (kind in ('zelle','venmo','cashapp','card','bank','check','qr','other')),
  label text,
  value text,
  image_path text,
  members_only boolean default false,
  note text,
  created_at timestamptz default now()
);

create table if not exists public.saves (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  event_id uuid references public.events(id) on delete set null,
  user_id uuid references auth.users(id) default auth.uid(),
  url text,
  title text,
  note text,
  category text default 'General',
  share_with text,
  created_at timestamptz default now()
);

-- ---------- Chat and feedback ----------
create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  event_id uuid references public.events(id) on delete cascade,
  channel text not null default 'general',
  user_id uuid references auth.users(id) default auth.uid(),
  user_name text,
  body text not null check (length(body) <= 4000),
  created_at timestamptz default now()
);

create table if not exists public.feedback (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) default auth.uid(),
  org_id uuid references public.orgs(id) on delete set null,
  kind text default 'Idea',
  body text not null,
  page text,
  status text default 'new',
  reply text,
  created_at timestamptz default now()
);

-- ---------- Row-level security ----------
alter table public.profiles enable row level security;
alter table public.app_admins enable row level security;
alter table public.orgs enable row level security;
alter table public.org_members enable row level security;
alter table public.events enable row level security;
alter table public.teams enable row level security;
alter table public.tasks enable row level security;
alter table public.rsvps enable row level security;
alter table public.guest_questions enable row level security;
alter table public.recipes enable row level security;
alter table public.recipe_votes enable row level security;
alter table public.menu_items enable row level security;
alter table public.garland_sizes enable row level security;
alter table public.suppliers enable row level security;
alter table public.donation_methods enable row level security;
alter table public.saves enable row level security;
alter table public.messages enable row level security;
alter table public.feedback enable row level security;
alter table public.invites enable row level security;

do $$ declare r record; begin
  for r in select policyname, tablename from pg_policies where schemaname = 'public' loop
    execute format('drop policy if exists %I on public.%I', r.policyname, r.tablename);
  end loop;
end $$;

-- profiles: signed-in people can see names and presence; you edit your own
create policy profiles_read on public.profiles for select to authenticated using (true);
create policy profiles_write on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid() and plan = (select p.plan from public.profiles p where p.id = auth.uid()));
create policy app_admins_read on public.app_admins for select to authenticated using (user_id = auth.uid());

-- orgs
create policy orgs_read on public.orgs for select to authenticated using (is_member(id) or created_by = auth.uid());
create policy orgs_insert on public.orgs for insert to authenticated with check (created_by = auth.uid());
create policy orgs_update on public.orgs for update to authenticated using (is_org_admin(id));
create policy orgs_delete on public.orgs for delete to authenticated using (is_org_admin(id));

create policy members_read on public.org_members for select to authenticated using (is_member(org_id));
create policy members_admin on public.org_members for update to authenticated using (is_org_admin(org_id));
create policy members_leave on public.org_members for delete to authenticated using (user_id = auth.uid() or is_org_admin(org_id));

create policy invites_admin on public.invites for all to authenticated using (is_org_admin(org_id)) with check (is_org_admin(org_id) and created_by = auth.uid());

-- events: public and unlisted are readable by anyone with the link; members see members-only; private is leaders only
create policy events_public on public.events for select to anon, authenticated using (visibility in ('public','unlisted'));
create policy events_members on public.events for select to authenticated using (
  (visibility = 'members' and is_member(org_id)) or is_leader(org_id));
create policy events_insert on public.events for insert to authenticated with check (is_leader(org_id));
create policy events_update on public.events for update to authenticated using (is_leader(org_id));
create policy events_delete on public.events for delete to authenticated using (is_org_admin(org_id));

-- helper: org of an event
create or replace function public.event_org(e uuid) returns uuid
language sql stable security definer set search_path = public as $$ select org_id from events where id = e $$;
create or replace function public.event_open(e uuid) returns boolean
language sql stable security definer set search_path = public as $$ select exists(select 1 from events where id = e and visibility in ('public','unlisted')) $$;

create policy teams_read on public.teams for select to authenticated using (is_member(event_org(event_id)));
create policy teams_write on public.teams for all to authenticated using (is_leader(event_org(event_id))) with check (is_leader(event_org(event_id)));

create policy tasks_read on public.tasks for select to authenticated using (is_member(event_org(event_id)));
create policy tasks_write on public.tasks for all to authenticated using (is_member(event_org(event_id))) with check (is_member(event_org(event_id)));

-- guests can RSVP and ask questions on public/unlisted events; only members read them
create policy rsvps_insert on public.rsvps for insert to anon, authenticated with check (event_open(event_id));
create policy rsvps_read on public.rsvps for select to authenticated using (is_member(event_org(event_id)));
create policy rsvps_delete on public.rsvps for delete to authenticated using (is_leader(event_org(event_id)));

create policy gq_insert on public.guest_questions for insert to anon, authenticated with check (event_open(event_id) and answer is null);
create policy gq_read on public.guest_questions for select to authenticated using (is_member(event_org(event_id)));
create policy gq_update on public.guest_questions for update to authenticated using (is_leader(event_org(event_id)));

-- recipes are shared with everyone who signs in; the public can read them too
create policy recipes_read on public.recipes for select to anon, authenticated using (true);
create policy recipes_insert on public.recipes for insert to authenticated with check (author = auth.uid() and level = 'community');
create policy recipes_update on public.recipes for update to authenticated using (author = auth.uid() or is_app_admin());
create policy recipes_delete on public.recipes for delete to authenticated using (author = auth.uid() or is_app_admin());

create policy votes_read on public.recipe_votes for select to anon, authenticated using (true);
create policy votes_write on public.recipe_votes for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy menu_read on public.menu_items for select to authenticated using (is_member(event_org(event_id)));
create policy menu_write on public.menu_items for all to authenticated using (is_leader(event_org(event_id))) with check (is_leader(event_org(event_id)));

create policy garlands_read on public.garland_sizes for select to authenticated using (is_member(org_id));
create policy garlands_write on public.garland_sizes for all to authenticated using (is_member(org_id)) with check (is_member(org_id));

create policy suppliers_read on public.suppliers for select to authenticated using (is_member(org_id));
create policy suppliers_write on public.suppliers for all to authenticated using (is_member(org_id)) with check (is_member(org_id));

-- donation methods: public ones show on the guest page; bank details stay members-only; only admins change them
create policy give_public on public.donation_methods for select to anon, authenticated using (not members_only);
create policy give_members on public.donation_methods for select to authenticated using (is_member(org_id));
create policy give_write on public.donation_methods for all to authenticated using (is_org_admin(org_id)) with check (is_org_admin(org_id));

create policy saves_read on public.saves for select to authenticated using (is_member(org_id));
create policy saves_insert on public.saves for insert to authenticated with check (is_member(org_id) and user_id = auth.uid());
create policy saves_change on public.saves for update to authenticated using (user_id = auth.uid() or is_leader(org_id));
create policy saves_delete on public.saves for delete to authenticated using (user_id = auth.uid() or is_leader(org_id));

create policy msg_read on public.messages for select to authenticated using (is_member(org_id));
create policy msg_insert on public.messages for insert to authenticated with check (is_member(org_id) and user_id = auth.uid());
create policy msg_delete on public.messages for delete to authenticated using (user_id = auth.uid() or is_leader(org_id));

create policy fb_insert on public.feedback for insert to authenticated with check (user_id = auth.uid());
create policy fb_read on public.feedback for select to authenticated using (user_id = auth.uid() or is_app_admin());
create policy fb_update on public.feedback for update to authenticated using (is_app_admin());

-- public view of a group's name for guest pages (no invite code)
create or replace function public.org_public(o uuid) returns table(name text, city text, tradition text)
language sql stable security definer set search_path = public as $$ select name, city, tradition from orgs where id = o $$;
grant execute on function public.org_public(uuid) to anon, authenticated;
grant execute on function public.join_org(text) to authenticated;
grant execute on function public.join_invite(text) to authenticated;

-- ---------- Realtime for chat, tasks and presence ----------
do $$ begin
  begin alter publication supabase_realtime add table public.messages; exception when others then null; end;
  begin alter publication supabase_realtime add table public.tasks; exception when others then null; end;
  begin alter publication supabase_realtime add table public.profiles; exception when others then null; end;
end $$;

-- ---------- Storage for photos and QR codes ----------
insert into storage.buckets (id, name, public) values ('media','media', true) on conflict (id) do nothing;
drop policy if exists media_read on storage.objects;
drop policy if exists media_write on storage.objects;
drop policy if exists media_delete on storage.objects;
create policy media_read on storage.objects for select to anon, authenticated using (bucket_id = 'media');
create policy media_write on storage.objects for insert to authenticated with check (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text);
create policy media_delete on storage.objects for delete to authenticated using (bucket_id = 'media' and owner = auth.uid());

-- ---------- Grants ----------
grant usage on schema public to anon, authenticated;
grant select on public.events, public.recipes, public.recipe_votes, public.donation_methods to anon;
grant insert on public.rsvps, public.guest_questions to anon;
grant select, insert, update, delete on all tables in schema public to authenticated;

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
