-- Festival Seva: equipment, venues and rentals.
-- equipment: the group's list of things it owns or usually hires (sound, stage, venue, tents, lights, seating, kitchen, power...)
-- event_equipment: what each program needs, where it comes from, and the rental booking details.

create table if not exists public.equipment (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  name text not null,
  category text not null default 'Other',
  ownership text not null default 'owned' check (ownership in ('owned', 'hire')),
  qty int not null default 1 check (qty between 0 and 100000),
  details text,              -- size, watts, capacity, model
  supplier text,             -- for hire: company or person
  contact text,              -- phone, email or website
  rate numeric,              -- for hire: price
  rate_unit text default 'per day',
  deposit numeric,
  storage text,              -- owned: where it's kept or who has it
  condition text,
  lend_out boolean not null default false,  -- owned: can be lent or rented to other groups
  lend_rate text,            -- owned and lent out: what we ask
  notes text,
  created_at timestamptz default now()
);
create index if not exists equipment_org on public.equipment (org_id);

create table if not exists public.event_equipment (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  equipment_id uuid references public.equipment(id) on delete set null,
  name text not null,
  category text not null default 'Other',
  ownership text not null default 'hire' check (ownership in ('owned', 'hire', 'borrowed')),
  qty int not null default 1 check (qty between 0 and 100000),
  supplier text,
  contact text,
  cost numeric,
  deposit numeric,
  deposit_back boolean not null default false,
  pickup_at timestamptz,
  return_by timestamptz,
  status text not null default 'needed' check (status in ('needed', 'requested', 'booked', 'picked up', 'set up', 'returned', 'cancelled')),
  responsible text,
  notes text,
  created_at timestamptz default now()
);
create index if not exists event_equipment_event on public.event_equipment (event_id);

alter table public.equipment enable row level security;
alter table public.event_equipment enable row level security;

drop policy if exists equipment_read on public.equipment;
drop policy if exists equipment_write on public.equipment;
create policy equipment_read on public.equipment for select to authenticated using (is_member(org_id));
create policy equipment_write on public.equipment for all to authenticated using (is_leader(org_id)) with check (is_leader(org_id));

drop policy if exists event_equipment_read on public.event_equipment;
drop policy if exists event_equipment_write on public.event_equipment;
create policy event_equipment_read on public.event_equipment for select to authenticated using (is_member(event_org(event_id)));
create policy event_equipment_write on public.event_equipment for all to authenticated using (is_leader(event_org(event_id))) with check (is_leader(event_org(event_id)));
