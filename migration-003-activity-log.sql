-- Festival Seva: daily activity log (visitors, sign-ins, sign-ups).
-- Readable only by the main admin accounts: betaroof@gmail.com and vpdas.kks@gmail.com (with a confirmed email).

create table if not exists public.activity_log (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  kind text not null check (kind in ('visit', 'signin', 'signup')),
  visitor_id text,          -- random id kept on the visitor's device, no personal data
  user_id uuid,             -- set when the visitor is signed in, and for sign-ins and sign-ups
  email text,               -- sign-ins and sign-ups only
  method text,              -- how the account was first created: email, google, ...
  page text,                -- section of the app (no links, codes or tokens)
  referrer text,            -- the website they came from (site name only)
  device text               -- phone, tablet or computer
);
create index if not exists activity_log_created on public.activity_log (created_at desc);
create index if not exists activity_log_visitor on public.activity_log (visitor_id, created_at desc);
alter table public.activity_log enable row level security;
revoke insert, update, delete on public.activity_log from anon, authenticated;

-- Who may read the log
create or replace function public.is_log_admin() returns boolean
language sql stable security definer set search_path = public, auth as $$
  select exists (
    select 1 from auth.users u
    where u.id = auth.uid()
      and lower(u.email) in ('betaroof@gmail.com', 'vpdas.kks@gmail.com')
      and u.email_confirmed_at is not null
  );
$$;
grant execute on function public.is_log_admin() to anon, authenticated;

drop policy if exists activity_read on public.activity_log;
create policy activity_read on public.activity_log for select to authenticated using (public.is_log_admin());

-- Visits: one entry per visitor every 30 minutes
create or replace function public.log_visit(p_visitor text, p_page text, p_referrer text, p_device text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_visitor is null or length(p_visitor) < 8 or length(p_visitor) > 64 then return; end if;
  if exists (select 1 from activity_log where kind = 'visit' and visitor_id = p_visitor and created_at > now() - interval '30 minutes') then return; end if;
  insert into activity_log (kind, visitor_id, user_id, page, referrer, device)
  values ('visit', p_visitor, auth.uid(), left(p_page, 60), left(p_referrer, 120), left(p_device, 20));
end $$;
grant execute on function public.log_visit(text, text, text, text) to anon, authenticated;

-- Sign-ups and sign-ins are recorded by the database itself, so they can't be faked or missed
create or replace function public.log_auth_activity() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    insert into activity_log (kind, user_id, email, method) values ('signup', new.id, new.email, coalesce(new.raw_app_meta_data ->> 'provider', 'email'));
  elsif new.last_sign_in_at is not null and new.last_sign_in_at is distinct from old.last_sign_in_at then
    insert into activity_log (kind, user_id, email, method) values ('signin', new.id, new.email, coalesce(new.raw_app_meta_data ->> 'provider', 'email'));
  end if;
  return new;
exception when others then
  return new; -- logging must never block anyone from signing in
end $$;
drop trigger if exists fs_log_signup on auth.users;
create trigger fs_log_signup after insert on auth.users for each row execute function public.log_auth_activity();
drop trigger if exists fs_log_signin on auth.users;
create trigger fs_log_signin after update of last_sign_in_at on auth.users for each row execute function public.log_auth_activity();

-- Daily totals (empty for anyone who isn't a main admin)
create or replace function public.activity_daily(p_days int default 30, p_tz text default 'America/Chicago')
returns table (day date, visitors bigint, visits bigint, signed_in bigint, signins bigint, signups bigint)
language sql stable security definer set search_path = public as $$
  select d::date,
    count(distinct a.visitor_id) filter (where a.kind = 'visit'),
    count(a.id) filter (where a.kind = 'visit'),
    count(distinct a.user_id) filter (where a.kind = 'visit' and a.user_id is not null),
    count(a.id) filter (where a.kind = 'signin'),
    count(a.id) filter (where a.kind = 'signup')
  from generate_series((now() at time zone p_tz)::date - (least(greatest(p_days, 1), 366) - 1), (now() at time zone p_tz)::date, interval '1 day') d
  left join activity_log a on (a.created_at at time zone p_tz)::date = d::date
  where public.is_log_admin()
  group by d
  order by d desc;
$$;
grant execute on function public.activity_daily(int, text) to authenticated;

-- One-time fill from existing accounts, so the history starts complete
insert into public.activity_log (created_at, kind, user_id, email, method)
select u.created_at, 'signup', u.id, u.email, coalesce(u.raw_app_meta_data ->> 'provider', 'email')
from auth.users u
where not exists (select 1 from public.activity_log l where l.kind = 'signup' and l.user_id = u.id);
insert into public.activity_log (created_at, kind, user_id, email, method)
select u.last_sign_in_at, 'signin', u.id, u.email, coalesce(u.raw_app_meta_data ->> 'provider', 'email')
from auth.users u
where u.last_sign_in_at is not null
  and not exists (select 1 from public.activity_log l where l.kind = 'signin' and l.user_id = u.id);
