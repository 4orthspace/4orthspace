-- ════════════════════════════════════════════════════════════════════
--  4orth Space — member & staff portals
--  Run this once in Supabase: Dashboard → SQL Editor → New query → paste → Run.
--  Safe to re-run: it drops and recreates policies/functions, and only
--  creates tables that don't exist yet.
-- ════════════════════════════════════════════════════════════════════

-- ── Tables ──────────────────────────────────────────────────────────

-- Staff accounts. Anyone can sign up on staff.html, but they get no access
-- until a manager approves them.
create table if not exists public.staff (
  id          uuid primary key references auth.users(id) on delete cascade,
  email       text not null,
  name        text not null default '',
  phone       text default '',
  title       text default 'Team member',
  dept        text default 'Front of house',
  role        text not null default 'staff',  -- staff | manager | director
  approved    boolean not null default false,
  created_at  timestamptz not null default now()
);

-- Members. Created automatically when someone signs up on member.html.
create table if not exists public.members (
  id          uuid primary key references auth.users(id) on delete cascade,
  member_no   text unique,
  email       text not null,
  name        text not null default '',
  phone       text default '',
  birthday    text default '',
  prefs       text default '',
  tier        text not null default 'Resident' check (tier in ('Resident','Signature','Founding 40')),
  space       text not null default 'Hot desk',
  points      integer not null default 0,
  rep_id      uuid references public.staff(id) on delete set null,
  since       date not null default current_date,
  created_at  timestamptz not null default now()
);
create sequence if not exists public.member_no_seq start 1001;
-- New sign-ups wait for approval (after paying the membership fee). They get a
-- member number only when a manager approves them. Existing members stay Active.
alter table public.members add column if not exists status text not null default 'Active';
alter table public.members alter column status set default 'Pending';
alter table public.members drop constraint if exists members_status_check;
alter table public.members add constraint members_status_check check (status in ('Pending','Active','Declined'));

-- Three levels: staff < manager < director (re-applied so older projects update).
-- 'station' is the 4orth clock-in phone: it can only clock people in and out.
alter table public.staff drop constraint if exists staff_role_check;
alter table public.staff add constraint staff_role_check check (role in ('staff','manager','director','station'));

-- A member's private planner: to-dos, notes and calendar entries.
create table if not exists public.member_tools (
  member_id   uuid primary key references public.members(id) on delete cascade,
  todos       jsonb not null default '[]',
  notes       text not null default '',
  cal_notes   jsonb not null default '{}',
  cal_events  jsonb not null default '[]',
  daily       jsonb not null default '{}',  -- daily checklist: { "2026-12-09": [{id, text, done, at}] }
  updated_at  timestamptz not null default now()
);
alter table public.member_tools add column if not exists daily jsonb not null default '{}';

create table if not exists public.bookings (
  id          bigint generated always as identity primary key,
  ref         text unique,
  member_id   uuid references public.members(id) on delete cascade,
  space       text not null,
  date        date not null,
  value       text default '',
  status      text not null default 'Requested' check (status in ('Requested','Confirmed','Declined','Cancelled','Completed')),
  note        text default '',
  created_at  timestamptz not null default now()
);

-- Bookable places: work tables (booked by the seat, per day) and rooms
-- (booked by the hour). Managers edit the list in the staff portal
-- (Planner → Manage tables and rooms).
create table if not exists public.desks (
  id          bigint generated always as identity primary key,
  kind        text not null default 'table',
  name        text not null,
  area        text not null default '',
  seats       integer not null default 2 check (seats between 1 and 50),
  active      boolean not null default true,
  sort        integer not null default 0,
  created_at  timestamptz not null default now()
);
alter table public.desks add column if not exists kind text not null default 'table';
-- Room prices (₦): per hour, half day (up to 4 hours), full day (up to 8 hours), and minimum booking.
alter table public.desks add column if not exists hour_price integer;
alter table public.desks add column if not exists half_price integer;
alter table public.desks add column if not exists full_price integer;
alter table public.desks add column if not exists min_hours  integer not null default 1;
alter table public.desks drop constraint if exists desks_kind_check;
alter table public.desks add constraint desks_kind_check check (kind in ('table','room'));
alter table public.bookings add column if not exists desk_id bigint references public.desks(id) on delete set null;
alter table public.bookings add column if not exists start_time time;
alter table public.bookings add column if not exists end_time time;
create index if not exists bookings_date_idx on public.bookings (date);
-- Payments received by bank transfer, POS or cash. Staff mark bookings paid;
-- the director marks invoices paid. Members see it in their portal.
alter table public.bookings add column if not exists paid        boolean not null default false;
alter table public.bookings add column if not exists paid_at     timestamptz;
alter table public.bookings add column if not exists paid_method text;
alter table public.bookings add column if not exists payment_ref text;
alter table public.bookings add column if not exists paid_by     uuid references public.staff(id) on delete set null;
alter table public.invoices add column if not exists paid_at     timestamptz;
alter table public.invoices add column if not exists paid_method text;
alter table public.invoices add column if not exists payment_ref text;
alter table public.invoices add column if not exists paid_by     uuid references public.staff(id) on delete set null;

-- Invoices for guests (non-members): no member, a name instead. Optionally
-- linked to the booking they're for.
alter table public.invoices alter column member_id drop not null;
alter table public.invoices add column if not exists guest_name  text;
alter table public.invoices add column if not exists guest_phone text;
alter table public.invoices add column if not exists guest_email text;
alter table public.invoices add column if not exists booking_id  bigint references public.bookings(id) on delete set null;
alter table public.invoices drop constraint if exists invoices_who_check;
alter table public.invoices add constraint invoices_who_check check (member_id is not null or coalesce(trim(guest_name), '') <> '');

-- Check-ins: members scan the QR poster at the entrance. One per member per day
-- (Lagos time). The poster carries a code so check-in only works from the poster.
create table if not exists public.checkins (
  id         bigint generated always as identity primary key,
  member_id  uuid not null references public.members(id) on delete cascade,
  date       date not null default ((now() at time zone 'Africa/Lagos')::date),
  at         timestamptz not null default now(),
  unique (member_id, date)
);
create table if not exists public.checkin_poster (
  id    integer primary key default 1 check (id = 1),
  code  text not null default substr(md5(random()::text || clock_timestamp()::text), 1, 16)
);
-- First poster's code (printed on the PDF poster). "Make a new poster" replaces it.
insert into public.checkin_poster (id, code) values (1, '72cb80e226b58779') on conflict (id) do nothing;

-- Member checks in from the poster. Returns the check-in time (same time if already in today).
create or replace function public.check_in(p_code text) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare c checkins; d date := (now() at time zone 'Africa/Lagos')::date;
begin
  if not exists (select 1 from members where id = auth.uid() and status = 'Active') then
    raise exception 'Your membership is waiting for approval. Please see the front desk.';
  end if;
  if p_code is null or p_code <> (select code from checkin_poster where id = 1) then
    raise exception 'This check-in code is out of date. Please scan the poster at the entrance again.';
  end if;
  insert into checkins (member_id, date) values (auth.uid(), d) on conflict (member_id, date) do nothing;
  select * into c from checkins where member_id = auth.uid() and date = d;
  return c.at;
end $$;
-- Managers print a new poster (the old one stops working).
create or replace function public.new_checkin_code() returns text
language plpgsql security definer set search_path = public as $$
declare v text := substr(md5(random()::text || clock_timestamp()::text), 1, 16);
begin
  if not is_manager() then raise exception 'Managers only'; end if;
  update checkin_poster set code = v where id = 1;
  return v;
end $$;

-- Member discount on room bookings, by membership tier (managers set it in
-- the staff portal: Bookings → Day view → Member discounts). Guests pay full price.
create table if not exists public.tier_discounts (
  tier     text primary key check (tier in ('Resident','Signature','Founding 40')),
  percent  integer not null default 0 check (percent between 0 and 100)
);
insert into public.tier_discounts (tier) values ('Founding 40'), ('Resident'), ('Signature')
on conflict (tier) do nothing;

-- No Executive tier (removed 2026-12): tidy older databases.
delete from public.tier_discounts where tier = 'Executive';
update public.members set tier = 'Signature' where tier = 'Executive';
alter table public.tier_discounts drop constraint if exists tier_discounts_tier_check;
alter table public.tier_discounts add  constraint tier_discounts_tier_check check (tier in ('Resident','Signature','Founding 40'));
alter table public.members drop constraint if exists members_tier_check;
alter table public.members add  constraint members_tier_check check (tier in ('Resident','Signature','Founding 40'));

-- Non-member (guest) bookings made by staff, e.g. from WhatsApp or walk-ins.
alter table public.bookings add column if not exists guest_name  text;
alter table public.bookings add column if not exists guest_phone text;
alter table public.bookings add column if not exists guest_email text;
alter table public.bookings add column if not exists booked_by   uuid references public.staff(id) on delete set null;

create table if not exists public.invoices (
  id          bigint generated always as identity primary key,
  ref         text unique,
  member_id   uuid not null references public.members(id) on delete cascade,
  description text not null,
  amount      numeric(12,2) not null check (amount >= 0),
  date        date not null default current_date,
  status      text not null default 'Due' check (status in ('Due','Paid','Void')),
  created_at  timestamptz not null default now()
);

create table if not exists public.rewards (
  id          bigint generated always as identity primary key,
  name        text not null,
  cost        integer not null check (cost > 0),
  active      boolean not null default true
);

create table if not exists public.loyalty_tx (
  id          bigint generated always as identity primary key,
  member_id   uuid not null references public.members(id) on delete cascade,
  points      integer not null,
  note        text not null default '',
  by_staff    uuid references public.staff(id) on delete set null,
  created_at  timestamptz not null default now()
);

create table if not exists public.events (
  id          bigint generated always as identity primary key,
  title       text not null,
  date        date not null,
  time        text default '',
  description text default '',
  capacity    integer,
  created_at  timestamptz not null default now()
);

create table if not exists public.event_rsvps (
  event_id    bigint references public.events(id) on delete cascade,
  member_id   uuid references public.members(id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (event_id, member_id)
);

-- Files staff share with a member. The file itself lives in the private
-- "member-docs" storage bucket under <member_id>/<filename>.
create table if not exists public.documents (
  id          bigint generated always as identity primary key,
  member_id   uuid not null references public.members(id) on delete cascade,
  name        text not null,
  kind        text default 'Document',
  path        text not null,
  created_at  timestamptz not null default now()
);

-- Facilities requests and messages to a member's relationship manager.
create table if not exists public.member_requests (
  id          bigint generated always as identity primary key,
  member_id   uuid not null references public.members(id) on delete cascade,
  kind        text not null check (kind in ('Facilities','Message','Reward')),
  body        text not null,
  status      text not null default 'Open' check (status in ('Open','Done')),
  created_at  timestamptz not null default now()
);

create table if not exists public.founding_applications (
  id          bigint generated always as identity primary key,
  name        text not null,
  email       text not null,
  phone       text not null,
  work        text default '',
  days        text default '',
  start_pref  text default '',
  visit_date  date,
  visit_time  text default '',
  why         text default '',
  consent     boolean not null default false,
  media_policy boolean not null default false,
  status      text not null default 'New' check (status in ('New','Accepted','Waitlist','Declined')),
  created_at  timestamptz not null default now()
);
-- Bank transfer details members see on their Invoices tab and on invoices.
-- One row; only the director edits it (in the staff portal, Invoices tab).
create table if not exists public.payment_details (
  id            integer primary key default 1 check (id = 1),
  bank          text not null default '' check (length(bank) <= 80),
  account_name  text not null default '' check (length(account_name) <= 120),
  account_no    text not null default '' check (length(account_no) <= 30),
  note          text not null default '' check (length(note) <= 300),
  updated_at    timestamptz not null default now(),
  updated_by    uuid references public.staff(id) on delete set null
);
insert into public.payment_details (id) values (1) on conflict (id) do nothing;

-- Messages from the homepage contact form (they also go to WhatsApp).
create table if not exists public.contact_messages (
  id          bigint generated always as identity primary key,
  name        text not null check (length(name) between 1 and 120),
  email       text not null default '' check (length(email) <= 200),
  phone       text not null default '' check (length(phone) <= 40),
  interest    text not null default '' check (length(interest) <= 80),
  message     text not null default '' check (length(message) <= 3000),
  status      text not null default 'New' check (status in ('New','Replied','Done')),
  created_at  timestamptz not null default now()
);

-- The member account an accepted applicant signed up with (filled in automatically).
alter table public.founding_applications add column if not exists member_id uuid references public.members(id) on delete set null;

-- Staff tools
-- Each team member's private daily checklist (same format as members').
create table if not exists public.staff_tools (
  staff_id    uuid primary key references public.staff(id) on delete cascade,
  daily       jsonb not null default '{}',
  updated_at  timestamptz not null default now()
);

create table if not exists public.attendance (
  id          bigint generated always as identity primary key,
  staff_id    uuid not null references public.staff(id) on delete cascade,
  date        date not null default current_date,
  in_at       timestamptz not null default now(),
  out_at      timestamptz,
  hours       numeric(5,2)
);
-- Shift corrections by a manager or the director.
alter table public.attendance add column if not exists edited_by uuid references public.staff(id) on delete set null;
alter table public.attendance add column if not exists edited_at timestamptz;
alter table public.attendance add column if not exists note text;

create table if not exists public.daily_reports (
  id          bigint generated always as identity primary key,
  staff_id    uuid not null references public.staff(id) on delete cascade,
  date        date not null default current_date,
  done        text not null,
  tomorrow    text default '',
  blockers    text default '',
  hours       numeric(4,1) default 0,
  manager_note text default '',
  updated_at  timestamptz not null default now(),
  unique (staff_id, date)
);

create table if not exists public.tasks (
  id          bigint generated always as identity primary key,
  owner_id    uuid references public.staff(id) on delete set null,
  title       text not null,
  due         date,
  priority    text not null default 'Medium' check (priority in ('Low','Medium','High')),
  status      text not null default 'To do' check (status in ('To do','In progress','Done')),
  created_by  uuid references public.staff(id) on delete set null,
  created_at  timestamptz not null default now()
);

create table if not exists public.queries (
  id          bigint generated always as identity primary key,
  staff_id    uuid not null references public.staff(id) on delete cascade,
  issued_by   uuid references public.staff(id) on delete set null,
  subject     text not null,
  body        text not null,
  deadline    date,
  status      text not null default 'Open' check (status in ('Open','Replied','Closed')),
  created_at  timestamptz not null default now()
);

create table if not exists public.query_replies (
  id          bigint generated always as identity primary key,
  query_id    bigint not null references public.queries(id) on delete cascade,
  by_id       uuid references public.staff(id) on delete set null,
  body        text not null,
  created_at  timestamptz not null default now()
);

create table if not exists public.notices (
  id          bigint generated always as identity primary key,
  staff_id    uuid not null references public.staff(id) on delete cascade,
  by_id       uuid references public.staff(id) on delete set null,
  message     text not null,
  read        boolean not null default false,
  created_at  timestamptz not null default now()
);

-- ── Helper functions ────────────────────────────────────────────────

create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from staff where id = auth.uid() and approved and role <> 'station');
$$;

-- Managers and directors both count as managers.
create or replace function public.is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from members where id = auth.uid() and status = 'Active');
$$;

create or replace function public.is_manager() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from staff where id = auth.uid() and approved and role in ('manager','director'));
$$;

create or replace function public.is_director() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from staff where id = auth.uid() and approved and role = 'director');
$$;

-- Can the signed-in person oversee this other team member?
-- Directors oversee everyone; managers oversee regular staff only (not
-- other managers, not directors, and not themselves).
create or replace function public.can_oversee(target uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select target is distinct from auth.uid() and (
    is_director()
    or (is_manager() and exists (select 1 from staff where id = target and role = 'staff'))
  );
$$;

-- New sign-ups: the sign-up form says which portal it came from.
-- Founding 40: an accepted applicant's member account (matched by email)
-- becomes Founding 40 automatically, whichever happens first: the sign-up
-- or the acceptance. A Signature member is never moved down.
-- Founding 40 members get their own numbers, F4-01 to F4-40, in the order
-- they join. They keep it for good, even after moving to a paid tier.
create or replace function public.assign_f4_no(p_member uuid) returns void
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if exists (select 1 from members where id = p_member and member_no ~ '^F4-') then return; end if;
  select coalesce(max(substring(member_no from 4)::int), 0) + 1 into n
    from members where member_no ~ '^F4-[0-9]+$';
  if n > 40 then raise exception 'All 40 Founding 40 places have been given out. The offer has ended.'; end if;
  update members set member_no = 'F4-' || lpad(n::text, 2, '0') where id = p_member;
end $$;

create or replace function public.link_founding(p_member uuid, p_email text) returns void
language plpgsql security definer set search_path = public as $$
declare app bigint;
begin
  perform pg_advisory_xact_lock(hashtext('founding40'));
  select id into app from founding_applications
   where status = 'Accepted' and member_id is null and lower(trim(email)) = lower(trim(p_email))
   order by created_at limit 1;
  if app is null then return; end if;
  update founding_applications set member_id = p_member where id = app;
  update members set tier = 'Founding 40' where id = p_member and tier = 'Resident';
  if exists (select 1 from members where id = p_member and status = 'Active') then perform assign_f4_no(p_member); end if;
end $$;

create or replace function public.founding_on_accept() returns trigger
language plpgsql security definer set search_path = public as $$
declare m uuid;
begin
  if new.status = 'Accepted' and old.status is distinct from 'Accepted' then
    -- Only forty charter seats.
    perform pg_advisory_xact_lock(hashtext('founding40'));
    if (select count(*) from founding_applications where status = 'Accepted' and id <> new.id) >= 40
       or (select count(*) from members where member_no ~ '^F4-') >= 40 then
      raise exception 'All 40 charter seats are taken. Put this applicant on the waitlist instead.';
    end if;
    if new.member_id is null then
      select id into m from members where lower(trim(email)) = lower(trim(new.email)) limit 1;
      if m is not null then
        new.member_id := m;
        update members set tier = 'Founding 40' where id = m and tier = 'Resident';
        if exists (select 1 from members where id = m and status = 'Active') then perform assign_f4_no(m); end if;
      end if;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists founding_accept on public.founding_applications;
create trigger founding_accept before update on public.founding_applications
  for each row execute function public.founding_on_accept();

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(new.raw_user_meta_data->>'portal','member') = 'staff' then
    insert into staff (id, email, name, phone)
    values (new.id, new.email,
            coalesce(new.raw_user_meta_data->>'name',''),
            coalesce(new.raw_user_meta_data->>'phone',''))
    on conflict (id) do nothing;
  else
    -- No member number yet: that's given when a manager approves them.
    insert into members (id, email, name, phone, status)
    values (new.id, new.email,
            coalesce(new.raw_user_meta_data->>'name',''),
            coalesce(new.raw_user_meta_data->>'phone',''),
            'Pending')
    on conflict (id) do nothing;
    insert into member_tools (member_id) values (new.id) on conflict do nothing;
    perform link_founding(new.id, new.email);
  end if;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Points balance follows the loyalty ledger.
create or replace function public.apply_points() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update members set points = points + new.points where id = new.member_id;
  return new;
end $$;
drop trigger if exists loyalty_apply on public.loyalty_tx;
create trigger loyalty_apply after insert on public.loyalty_tx
  for each row execute function public.apply_points();

-- Readable references for bookings and invoices.
create or replace function public.set_refs() returns trigger
language plpgsql as $$
begin
  if tg_table_name = 'bookings' and new.ref is null then
    new.ref := 'BK-' || lpad(new.id::text, 5, '0');
  elsif tg_table_name = 'invoices' and new.ref is null then
    new.ref := 'INV-' || lpad(new.id::text, 5, '0');
  end if;
  return new;
end $$;
drop trigger if exists bookings_ref on public.bookings;
create trigger bookings_ref before insert on public.bookings for each row execute function public.set_refs();
-- Keep payment details tidy: stamped when marked paid, cleared when undone.
-- Only staff may change a booking's payment.
create or replace function public.payment_fields() returns trigger
language plpgsql set search_path = public as $$
declare is_paid boolean;
begin
  if tg_table_name = 'bookings' then
    is_paid := new.paid;
    if tg_op = 'UPDATE' and not is_staff() and (new.paid is distinct from old.paid or new.paid_method is distinct from old.paid_method
       or new.payment_ref is distinct from old.payment_ref or new.paid_at is distinct from old.paid_at) then
      raise exception 'Only staff can record payments';
    end if;
    if tg_op = 'INSERT' and not is_staff() then new.paid := false; is_paid := false; end if;
  else
    is_paid := new.status = 'Paid';
    -- Voiding, restoring a void, or undoing a payment: managers and the director only.
    if tg_op = 'UPDATE' and new.status is distinct from old.status
       and (new.status = 'Void' or old.status in ('Void','Paid')) and not is_manager() then
      raise exception 'Only a manager can void an invoice or undo a payment';
    end if;
  end if;
  if is_paid then
    if new.paid_method is null or new.paid_method not in ('Transfer','POS','Cash') then new.paid_method := 'Transfer'; end if;
    if new.paid_at is null then new.paid_at := now(); end if;
    if new.paid_by is null then new.paid_by := auth.uid(); end if;
  else
    new.paid_at := null; new.paid_method := null; new.payment_ref := null; new.paid_by := null;
  end if;
  return new;
end $$;
drop trigger if exists bookings_payment on public.bookings;
create trigger bookings_payment before insert or update on public.bookings for each row execute function public.payment_fields();
drop trigger if exists invoices_payment on public.invoices;
create trigger invoices_payment before insert or update on public.invoices for each row execute function public.payment_fields();

-- Loyalty points: members earn 1 point for every ₦100 paid, on bookings and
-- invoices, when the payment is marked received. Undoing the payment takes
-- the same points back. Guests (no member) don't earn points.
alter table public.bookings add column if not exists points_awarded integer not null default 0;
alter table public.invoices add column if not exists points_awarded integer not null default 0;
create or replace function public.award_points() returns trigger
language plpgsql security definer set search_path = public as $$
declare amt numeric; pts integer; now_paid boolean; was_paid boolean; who uuid;
begin
  if new.member_id is null then return new; end if;
  -- Membership fees don't earn points.
  if tg_table_name = 'invoices' and new.description like 'Membership fee%' then return new; end if;
  if tg_table_name = 'bookings' then
    now_paid := coalesce(new.paid, false);
    was_paid := tg_op = 'UPDATE' and coalesce(old.paid, false);
    amt := nullif(replace(coalesce(substring(coalesce(new.value, '') from '[0-9][0-9,]*'), ''), ',', ''), '')::numeric;
  else
    now_paid := new.status = 'Paid';
    was_paid := tg_op = 'UPDATE' and old.status = 'Paid';
    amt := new.amount;
  end if;
  who := case when is_staff() then auth.uid() end;
  if now_paid and not was_paid and coalesce(new.points_awarded, 0) = 0 then
    pts := floor(coalesce(amt, 0) / 100);
    if pts > 0 then
      insert into loyalty_tx (member_id, points, note, by_staff)
      values (new.member_id, pts,
        case when tg_table_name = 'invoices' then new.description || ' · ' else '' end ||
        'Paid ' || coalesce(new.ref, '') || ' (₦' || to_char(amt, 'FM999,999,999') || ')', who);
      new.points_awarded := pts;
    end if;
  elsif was_paid and not now_paid and coalesce(old.points_awarded, 0) > 0 then
    insert into loyalty_tx (member_id, points, note, by_staff)
    values (new.member_id, -old.points_awarded, 'Payment undone: ' || coalesce(new.ref, ''), who);
    new.points_awarded := 0;
  end if;
  return new;
end $$;
-- Named "z_points" so it runs after the "ref" trigger has set the receipt number
-- (Postgres runs a table's triggers in name order).
drop trigger if exists bookings_points on public.bookings;
drop trigger if exists invoices_points on public.invoices;
drop trigger if exists bookings_z_points on public.bookings;
create trigger bookings_z_points before insert or update on public.bookings for each row execute function public.award_points();
drop trigger if exists invoices_z_points on public.invoices;
create trigger invoices_z_points before insert or update on public.invoices for each row execute function public.award_points();

drop trigger if exists invoices_ref on public.invoices;
create trigger invoices_ref before insert on public.invoices for each row execute function public.set_refs();

-- ── Table bookings ──
-- Desk bookings (hot desk / dedicated desk) take a seat at a work table.
create or replace function public.is_desk_booking(p_space text) returns boolean
language sql immutable as $$ select coalesce(p_space ilike '%desk%', false) $$;

-- Stops overbooking: checked on the server for every new or changed booking,
-- so it holds even when two people book at the same moment.
--   Tables: no more people than seats (per table and in total) each day.
--   Rooms:  no two bookings overlapping in time.
create or replace function public.check_desk_booking() returns trigger
language plpgsql security definer set search_path = public as $$
declare total_seats int; taken int; d desks; clash bookings;
begin
  if new.desk_id is not null then select * into d from desks where id = new.desk_id; end if;
  if not is_desk_booking(new.space) and (d.id is null or d.kind <> 'room') then
    new.desk_id := null; new.start_time := null; new.end_time := null; return new;
  end if;
  if new.status not in ('Requested','Confirmed') then return new; end if;
  if tg_op = 'UPDATE' and old.status in ('Requested','Confirmed') and old.date = new.date
     and old.desk_id is not distinct from new.desk_id
     and old.start_time is not distinct from new.start_time and old.end_time is not distinct from new.end_time then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtext('desks:' || new.date::text));

  if d.id is not null and d.kind = 'room' then
    if not d.active then raise exception '% isn''t available', d.name; end if;
    if new.start_time is null or new.end_time is null or new.end_time <= new.start_time then
      raise exception 'Please choose a start and end time for %', d.name;
    end if;
    if new.end_time - new.start_time < make_interval(hours => d.min_hours) then
      raise exception '% has a minimum booking of % hours', d.name, d.min_hours;
    end if;
    -- Opening hours (as on the homepage): Mon–Sat 9am–9pm, Sun 10am–6pm.
    if extract(dow from new.date) = 0 then
      if new.start_time < time '10:00' or new.end_time > time '18:00' then
        raise exception 'On Sundays % can be booked between 10:00 and 18:00', d.name;
      end if;
    elsif new.start_time < time '09:00' or new.end_time > time '21:00' then
      raise exception '% can be booked between 09:00 and 21:00', d.name;
    end if;
    select * into clash from bookings
     where desk_id = d.id and date = new.date and status in ('Requested','Confirmed') and id is distinct from new.id
       and start_time < new.end_time and end_time > new.start_time
     limit 1;
    if clash.id is not null then
      raise exception '% is already booked from % to % that day. Please pick another time.',
        d.name, to_char(clash.start_time, 'HH24:MI'), to_char(clash.end_time, 'HH24:MI');
    end if;
    return new;
  end if;

  -- table / desk booking
  new.start_time := null; new.end_time := null;
  select coalesce(sum(seats), 0) into total_seats from desks where active and kind = 'table';
  select count(*) into taken from bookings
   where date = new.date and status in ('Requested','Confirmed') and is_desk_booking(space)
     and id is distinct from new.id;
  if taken >= total_seats then
    raise exception 'Fully booked: every seat is taken on %', to_char(new.date, 'FMDay FMDD Mon');
  end if;
  if d.id is not null then
    if not d.active or d.kind <> 'table' then raise exception 'That table isn''t available'; end if;
    select count(*) into taken from bookings
     where date = new.date and desk_id = new.desk_id and status in ('Requested','Confirmed')
       and id is distinct from new.id;
    if taken >= d.seats then raise exception '% is full that day. Please pick another table.', d.name; end if;
  end if;
  return new;
end $$;
drop trigger if exists bookings_desk_check on public.bookings;
create trigger bookings_desk_check before insert or update on public.bookings
  for each row execute function public.check_desk_booking();

-- Included meeting room hours (as promised on the homepage): each month,
-- Resident members get 2 free hours and Signature members 4 free hours in the
-- Conference room. Worked out on the server when a member books; cancelled or
-- declined bookings give their hours back.
alter table public.bookings add column if not exists free_hours numeric not null default 0;
create or replace function public.free_meeting_hours() returns trigger
language plpgsql security definer set search_path = public as $$
declare d desks; t text; allow numeric; used numeric; dur numeric;
begin
  new.free_hours := 0;
  if new.member_id is null or new.desk_id is null or new.start_time is null or new.end_time is null then return new; end if;
  select * into d from desks where id = new.desk_id;
  if d.id is null or d.name not ilike 'conference%' then return new; end if;
  select tier into t from members where id = new.member_id;
  allow := case t when 'Signature' then 4 when 'Resident' then 2 else 0 end;
  if allow = 0 then return new; end if;
  perform pg_advisory_xact_lock(hashtext('freehours:' || new.member_id::text));
  select coalesce(sum(free_hours), 0) into used from bookings
   where member_id = new.member_id and date_trunc('month', date) = date_trunc('month', new.date)
     and status in ('Requested','Confirmed','Completed');
  dur := extract(epoch from (new.end_time - new.start_time)) / 3600;
  new.free_hours := greatest(0, least(dur, allow - used));
  return new;
end $$;
revoke execute on function public.free_meeting_hours() from public, anon, authenticated;
drop trigger if exists bookings_free_hours on public.bookings;
create trigger bookings_free_hours before insert on public.bookings
  for each row execute function public.free_meeting_hours();

-- What members see when booking: free seats per table and busy times per
-- room. No names, so members never see who else booked.
create or replace function public.desk_day(p_date date) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when auth.uid() is null then null else jsonb_build_object(
    'total', (select coalesce(sum(seats), 0) from desks where active and kind = 'table'),
    'taken', (select count(*) from bookings where date = p_date and status in ('Requested','Confirmed') and is_desk_booking(space)),
    'tables', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'area', d.area, 'seats', d.seats,
        'taken', (select count(*) from bookings b where b.desk_id = d.id and b.date = p_date and b.status in ('Requested','Confirmed')))
        order by d.sort, d.id) from desks d where d.active and d.kind = 'table'), '[]'::jsonb),
    'rooms', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'area', d.area, 'seats', d.seats,
        'hour_price', d.hour_price, 'half_price', d.half_price, 'full_price', d.full_price, 'min_hours', d.min_hours,
        'busy', coalesce((select jsonb_agg(jsonb_build_object('start', to_char(b.start_time, 'HH24:MI'), 'end', to_char(b.end_time, 'HH24:MI')) order by b.start_time)
                 from bookings b where b.desk_id = d.id and b.date = p_date and b.status in ('Requested','Confirmed')), '[]'::jsonb))
        order by d.sort, d.id) from desks d where d.active and d.kind = 'room'), '[]'::jsonb)
  ) end;
$$;

-- Redeem a reward: checks the balance on the server so it can't be faked.
create or replace function public.redeem_reward(p_reward bigint) returns integer
language plpgsql security definer set search_path = public as $$
declare r rewards; bal integer;
begin
  select * into r from rewards where id = p_reward and active;
  if r.id is null then raise exception 'Reward not available'; end if;
  select points into bal from members where id = auth.uid() and status = 'Active' for update;
  if bal is null then raise exception 'Members only'; end if;
  if bal < r.cost then raise exception 'Not enough points'; end if;
  insert into loyalty_tx (member_id, points, note) values (auth.uid(), -r.cost, 'Redeemed: ' || r.name);
  insert into member_requests (member_id, kind, body) values (auth.uid(), 'Reward', 'Redeemed: ' || r.name);
  return bal - r.cost;
end $$;

-- Clocking out from your own portal is switched off: staff scan their ID card
-- at the clock-in station instead. (Kept so older pages get a clear message.)
create or replace function public.clock_out() returns void
language plpgsql security definer set search_path = public as $$
begin
  raise exception 'Please scan your ID card at the clock-in station.';
end $$;

-- Hours are always worked out on the server from clock-in and clock-out.
create or replace function public.attendance_hours() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.out_at is not null then
    if new.out_at <= new.in_at then raise exception 'Clock-out must be after clock-in.'; end if;
    if new.out_at - new.in_at > interval '24 hours' then raise exception 'A shift can''t be longer than 24 hours.'; end if;
    new.hours := round(extract(epoch from (new.out_at - new.in_at)) / 3600.0, 2);
  else
    new.hours := null;
  end if;
  return new;
end $$;
drop trigger if exists attendance_hours on public.attendance;
create trigger attendance_hours before insert or update on public.attendance
  for each row execute function public.attendance_hours();

-- A member may see their relationship manager's name (but not the staff list).
create or replace function public.my_rep_name() returns text
language sql stable security definer set search_path = public as $$
  select s.name from members m join staff s on s.id = m.rep_id where m.id = auth.uid();
$$;

-- Public count for the "charter seats claimed" counter (no personal data).
-- Founding 40 is a one-off opening offer: once 40 places are taken it's over.
-- A place stays taken for good: moving a Founding 40 member to Resident or
-- Signature keeps their F4 number and doesn't free the place.
create or replace function public.founding_claimed() returns integer
language sql stable security definer set search_path = public as $$
  select greatest(
    (select count(*) from founding_applications where status = 'Accepted'),
    (select count(*) from members where member_no ~ '^F4-')
  )::int;
$$;

-- ── Row level security ──────────────────────────────────────────────

alter table public.staff                 enable row level security;
alter table public.members               enable row level security;
alter table public.member_tools          enable row level security;
alter table public.bookings              enable row level security;
alter table public.desks                 enable row level security;
alter table public.tier_discounts        enable row level security;
alter table public.checkins              enable row level security;
alter table public.checkin_poster        enable row level security;
alter table public.invoices              enable row level security;
alter table public.rewards               enable row level security;
alter table public.loyalty_tx            enable row level security;
alter table public.events                enable row level security;
alter table public.event_rsvps           enable row level security;
alter table public.documents             enable row level security;
alter table public.member_requests       enable row level security;
alter table public.founding_applications enable row level security;
alter table public.contact_messages      enable row level security;
alter table public.payment_details       enable row level security;
alter table public.staff_tools           enable row level security;
alter table public.attendance            enable row level security;
alter table public.daily_reports         enable row level security;
alter table public.tasks                 enable row level security;
alter table public.queries               enable row level security;
alter table public.query_replies         enable row level security;
alter table public.notices               enable row level security;

do $$ declare p record; begin
  for p in select policyname, tablename from pg_policies where schemaname = 'public' loop
    execute format('drop policy %I on public.%I', p.policyname, p.tablename);
  end loop;
end $$;

-- staff: see yourself; approved staff see the team; managers manage it.
create policy staff_self   on public.staff for select using (id = auth.uid() or is_staff());
create policy staff_manage on public.staff for update using (can_oversee(id)) with check (can_oversee(id));
create policy staff_edit_self on public.staff for update using (id = auth.uid()) with check (id = auth.uid());

-- members: a member sees and edits their own profile; staff see all; managers edit all.
create policy members_read   on public.members for select using (id = auth.uid() or is_staff());
create policy members_self   on public.members for update using (id = auth.uid()) with check (id = auth.uid());
create policy members_manage on public.members for update using (is_manager()) with check (is_manager());

create policy tools_own on public.member_tools for all using (member_id = auth.uid()) with check (member_id = auth.uid());

-- bookings: members request their own; staff handle them.
create policy bookings_read    on public.bookings for select using (member_id = auth.uid() or is_staff());
create policy bookings_request on public.bookings for insert
  with check (member_id = auth.uid() and is_member() and status = 'Requested');
create policy bookings_cancel  on public.bookings for update
  using (member_id = auth.uid() and status = 'Requested') with check (member_id = auth.uid() and status = 'Cancelled');
create policy bookings_staff   on public.bookings for all using (is_staff()) with check (is_staff());

-- tables: anyone signed in can see the list; managers edit it.
create policy desks_read   on public.desks for select using (auth.uid() is not null);
create policy desks_manage on public.desks for all using (is_manager()) with check (is_manager());
create policy discounts_read   on public.tier_discounts for select using (auth.uid() is not null);
create policy checkins_read   on public.checkins for select using (member_id = auth.uid() or is_staff());
create policy poster_read     on public.checkin_poster for select using (is_staff());
create policy discounts_manage on public.tier_discounts for update using (is_manager()) with check (is_manager());

-- Invoices: all staff create, see and mark them paid (void / undo is checked
-- in payment_fields below). Members see their own.
create policy invoices_read   on public.invoices for select using (member_id = auth.uid() or is_staff());
create policy invoices_add    on public.invoices for insert with check (is_staff());
create policy invoices_update on public.invoices for update using (is_staff()) with check (is_staff());
create policy invoices_delete on public.invoices for delete using (is_director());

create policy rewards_read   on public.rewards for select using (auth.uid() is not null);
create policy rewards_manage on public.rewards for all using (is_director()) with check (is_director());

create policy loyalty_read   on public.loyalty_tx for select using (member_id = auth.uid() or is_staff());
create policy loyalty_manage on public.loyalty_tx for insert with check (is_director());

create policy events_read   on public.events for select using (auth.uid() is not null);
create policy events_manage on public.events for all using (is_staff()) with check (is_staff());

create policy rsvp_read on public.event_rsvps for select using (auth.uid() is not null);
create policy rsvp_own  on public.event_rsvps for insert with check (member_id = auth.uid() and is_member());
create policy rsvp_drop on public.event_rsvps for delete using (member_id = auth.uid());

create policy docs_read   on public.documents for select using (member_id = auth.uid() or is_staff());
create policy docs_manage on public.documents for all using (is_staff()) with check (is_staff());

create policy req_read   on public.member_requests for select using (member_id = auth.uid() or is_staff());
create policy req_create on public.member_requests for insert
  with check (member_id = auth.uid() and is_member() and kind in ('Facilities','Message') and status = 'Open');
create policy req_staff  on public.member_requests for update using (is_staff()) with check (is_staff());

-- Founding 40: anyone may apply; only staff can read applications.
create policy f40_apply  on public.founding_applications for insert
  with check (status = 'New' and consent and media_policy);
create policy f40_read   on public.founding_applications for select using (is_staff());
create policy f40_manage on public.founding_applications for update using (is_staff()) with check (is_staff());
-- Contact form: anyone may send; only staff can read and update.
create policy paydet_read   on public.payment_details for select using (auth.uid() is not null);
create policy paydet_update on public.payment_details for update using (is_director()) with check (is_director());
create policy msg_send   on public.contact_messages for insert with check (status = 'New');
create policy msg_read   on public.contact_messages for select using (is_staff());
create policy msg_manage on public.contact_messages for update using (is_staff()) with check (is_staff());

create policy staff_tools_own on public.staff_tools for all
  using (staff_id = auth.uid() and is_staff()) with check (staff_id = auth.uid() and is_staff());

create policy att_read   on public.attendance for select using (staff_id = auth.uid() or can_oversee(staff_id));
-- Clocking in and out is done only at the clock-in station (station_scan below),
-- so there's no policy letting staff add their own shifts.
-- Managers correct their staff's shifts; the director corrects anyone's, including their own.
-- Nobody else can change their own shifts.
create policy att_add    on public.attendance for insert with check (can_oversee(staff_id) or (staff_id = auth.uid() and is_director()));
create policy att_fix    on public.attendance for update using (can_oversee(staff_id) or (staff_id = auth.uid() and is_director()))
                                               with check (can_oversee(staff_id) or (staff_id = auth.uid() and is_director()));
create policy att_del    on public.attendance for delete using (can_oversee(staff_id) or (staff_id = auth.uid() and is_director()));

create policy rep_read   on public.daily_reports for select using (staff_id = auth.uid() or can_oversee(staff_id));
create policy rep_write  on public.daily_reports for insert with check (staff_id = auth.uid() and is_staff());
create policy rep_edit   on public.daily_reports for update using (staff_id = auth.uid()) with check (staff_id = auth.uid());
create policy rep_mgr    on public.daily_reports for update using (can_oversee(staff_id)) with check (can_oversee(staff_id));

create policy tasks_read   on public.tasks for select using (owner_id = auth.uid() or can_oversee(owner_id));
create policy tasks_status on public.tasks for update using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy tasks_manage on public.tasks for all using (can_oversee(owner_id)) with check (can_oversee(owner_id));
-- Anyone on the team can add tasks for themselves, and remove the ones they added.
create policy tasks_self_add on public.tasks for insert
  with check (owner_id = auth.uid() and created_by = auth.uid() and is_staff());
create policy tasks_self_del on public.tasks for delete
  using (owner_id = auth.uid() and created_by = auth.uid());

create policy q_read   on public.queries for select using (staff_id = auth.uid() or can_oversee(staff_id));
create policy q_reply  on public.queries for update using (staff_id = auth.uid()) with check (staff_id = auth.uid());
create policy q_manage on public.queries for all using (can_oversee(staff_id)) with check (can_oversee(staff_id));

create policy qr_read  on public.query_replies for select
  using (exists (select 1 from queries q where q.id = query_id and (q.staff_id = auth.uid() or can_oversee(q.staff_id))));
create policy qr_write on public.query_replies for insert
  with check (by_id = auth.uid() and exists (select 1 from queries q where q.id = query_id and (q.staff_id = auth.uid() or can_oversee(q.staff_id))));

create policy n_read   on public.notices for select using (staff_id = auth.uid() or can_oversee(staff_id));
create policy n_mark   on public.notices for update using (staff_id = auth.uid()) with check (staff_id = auth.uid());
create policy n_manage on public.notices for all using (can_oversee(staff_id)) with check (can_oversee(staff_id));

-- ── Table access for signed-in users ────────────────────────────────
-- Newer Supabase projects don't grant table access by default. Signed-in
-- users get table access here; the row level security policies above still
-- decide exactly which rows each person can see or change.
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
-- Internal helpers that must never be called directly from the app.
revoke execute on function public.link_founding(uuid, text) from public, anon, authenticated;
revoke execute on function public.founding_on_accept() from public, anon, authenticated;
revoke execute on function public.assign_f4_no(uuid) from public, anon, authenticated;
revoke execute on function public.award_points() from public, anon, authenticated;

-- Member numbers are 4S-1001, 4S-1002… (4orth Space). Rename any made with the old 4M prefix.
update public.members set member_no = '4S-' || substring(member_no from 4) where member_no like '4M-%';

-- Give F4 numbers to any Founding 40 members linked before numbers existed.
do $$
declare r record;
begin
  for r in select a.member_id from public.founding_applications a
            join public.members m on m.id = a.member_id
           where a.status = 'Accepted' and m.status = 'Active' and coalesce(m.member_no, '') !~ '^F4-'
           order by a.created_at
  loop perform public.assign_f4_no(r.member_id); end loop;
end $$;
grant execute on function public.founding_claimed() to anon;

-- ── Column limits: what non-managers may change ─────────────────────
-- RLS decides which rows; these grants decide which columns.

revoke update on public.members from authenticated;
grant  update (name, phone, birthday, prefs) on public.members to authenticated;
-- Managers change tier, space, rep through manager_update_member() below.

revoke update on public.staff from authenticated;
grant  update (name, phone) on public.staff to authenticated;

revoke update on public.tasks from authenticated;
grant  update (status, title, due, priority) on public.tasks to authenticated;
-- Anyone can update the status of their own tasks. Changing a task's wording,
-- due date or priority is for whoever created it, or a manager over the owner.
create or replace function public.tasks_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (new.title is distinct from old.title or new.due is distinct from old.due or new.priority is distinct from old.priority)
     and not (old.created_by = auth.uid() or can_oversee(old.owner_id)) then
    raise exception 'Only the person who set this task can change it. You can update its status.';
  end if;
  return new;
end $$;
drop trigger if exists tasks_guard on public.tasks;
create trigger tasks_guard before update on public.tasks for each row execute function public.tasks_guard();
revoke execute on function public.tasks_guard() from public, anon, authenticated;

revoke update on public.queries from authenticated;
grant  update (status) on public.queries to authenticated;

revoke update on public.notices from authenticated;
grant  update (read) on public.notices to authenticated;

revoke update on public.bookings from authenticated;
grant  update (status, note, desk_id, start_time, end_time, value, guest_name, guest_phone, guest_email, paid, paid_method, payment_ref, paid_by, paid_at) on public.bookings to authenticated;

revoke update on public.attendance from authenticated;
grant  update (date, in_at, out_at, note, edited_by, edited_at) on public.attendance to authenticated;

revoke update on public.daily_reports from authenticated;
grant  update (done, tomorrow, blockers, hours, updated_at, manager_note) on public.daily_reports to authenticated;

revoke insert, update, delete on public.founding_applications from anon;
grant  insert (name, email, phone, work, days, start_pref, visit_date, visit_time, why, consent, media_policy)
  on public.founding_applications to anon, authenticated;
revoke update on public.founding_applications from authenticated;
grant  update (status) on public.founding_applications to authenticated;
grant execute on function public.founding_claimed() to anon, authenticated;
revoke insert, update, delete on public.payment_details from anon, authenticated;
grant  update (bank, account_name, account_no, note, updated_at, updated_by) on public.payment_details to authenticated;
revoke insert, update, delete on public.contact_messages from anon, authenticated;
grant  insert (name, email, phone, interest, message) on public.contact_messages to anon, authenticated;
grant  update (status) on public.contact_messages to authenticated;

-- Manager-only edits that touch protected columns.
create or replace function public.manager_update_member(p_id uuid, p_tier text, p_space text, p_rep uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_manager() then raise exception 'Managers only'; end if;
  update members set tier = p_tier, space = p_space, rep_id = p_rep where id = p_id;
end $$;

-- Approve a new member once they've paid: sets their tier, gives them a
-- member number (F4-xx for Founding 40, otherwise 4S-xxxx) and records the
-- membership fee as a paid invoice (no invoice if the fee is 0, e.g. waived).
-- Founding 40 membership is free, so there's never a fee for it.
drop function if exists public.approve_member(uuid, text);
create or replace function public.approve_member(p_id uuid, p_tier text, p_amount numeric, p_method text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare m members; inv invoices;
begin
  if not is_manager() then raise exception 'Only a manager can approve members'; end if;
  if p_tier not in ('Resident','Signature','Founding 40') then raise exception 'Unknown membership'; end if;
  if p_amount is null or p_amount < 0 then raise exception 'Enter the membership fee they paid (0 if waived).'; end if;
  if p_method not in ('POS','Transfer','Cash') then raise exception 'Choose how they paid.'; end if;
  perform pg_advisory_xact_lock(hashtext('approve_member'));
  select * into m from members where id = p_id for update;
  if m.id is null then raise exception 'No such member'; end if;
  if m.status = 'Active' then raise exception 'Already a member'; end if;
  if p_tier = 'Founding 40' then
    perform pg_advisory_xact_lock(hashtext('founding40'));
    if coalesce(m.member_no, '') !~ '^F4-' and (select count(*) from members where member_no ~ '^F4-') >= 40 then
      raise exception 'All 40 Founding 40 places have been given out. The offer has ended.';
    end if;
  end if;
  update members set status = 'Active', tier = p_tier, since = current_date where id = p_id;
  if p_tier = 'Founding 40' then
    update members set member_no = null where id = p_id and member_no !~ '^F4-';
    perform assign_f4_no(p_id);
  elsif m.member_no is null or m.member_no ~ '^F4-' then
    update members set member_no = '4S-' || nextval('member_no_seq') where id = p_id;
  end if;
  if p_amount > 0 and p_tier <> 'Founding 40' then
    insert into invoices (member_id, description, amount, status, paid_method)
    values (p_id, 'Membership fee · ' || p_tier, p_amount, 'Paid', p_method) returning * into inv;
  end if;
  return jsonb_build_object('member_no', (select member_no from members where id = p_id), 'ref', inv.ref);
end $$;

create or replace function public.decline_member(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_manager() then raise exception 'Only a manager can decline members'; end if;
  update members set status = 'Declined' where id = p_id and status = 'Pending';
end $$;

create or replace function public.manager_update_staff(p_id uuid, p_approved boolean, p_role text, p_title text, p_dept text)
returns void language plpgsql security definer set search_path = public as $$
declare cur text;
begin
  if not is_manager() then raise exception 'Managers only'; end if;
  if p_role not in ('staff','manager','director','station') then raise exception 'Unknown role'; end if;
  select role into cur from staff where id = p_id;
  if cur is null then raise exception 'No such team member'; end if;

  if p_id = auth.uid() then
    -- Anyone may edit their own title and department, but not their own access.
    if p_role <> cur or not p_approved then raise exception 'You can''t change your own access or role'; end if;
  elsif not is_director() then
    -- Managers look after regular staff only, and can't promote anyone.
    if cur <> 'staff' then raise exception 'Only the director can change managers'; end if;
    if p_role <> 'staff' then raise exception 'Only the director can appoint managers'; end if;
  end if;

  update staff set approved = p_approved, role = p_role, title = p_title, dept = p_dept where id = p_id;
end $$;

-- ── Staff ID cards and the clock-in station ─────────────────────────
-- Each person's card carries a private random key (not their name or email).
-- Managers can print and replace cards for their staff; the director for anyone.
create table if not exists public.staff_badges (
  staff_id    uuid primary key references public.staff(id) on delete cascade,
  token       text not null unique,
  created_at  timestamptz not null default now()
);
alter table public.staff_badges enable row level security;   -- no policies: only the functions below use it
revoke all on public.staff_badges from anon, authenticated;

create or replace function public.badge_token(p_staff uuid) returns text
language plpgsql security definer set search_path = public as $$
declare t text;
begin
  if not ((p_staff = auth.uid() and is_staff()) or can_oversee(p_staff)) then raise exception 'Not allowed'; end if;
  if exists (select 1 from staff where id = p_staff and role in ('station','director')) then raise exception 'No ID card needed for this account'; end if;
  select token into t from staff_badges where staff_id = p_staff;
  if t is null then
    insert into staff_badges (staff_id, token) values (p_staff, replace(gen_random_uuid()::text, '-', ''))
    on conflict (staff_id) do nothing;
    select token into t from staff_badges where staff_id = p_staff;
  end if;
  return t;
end $$;

-- Replace a lost card: the old card stops working straight away.
create or replace function public.reset_badge(p_staff uuid) returns text
language plpgsql security definer set search_path = public as $$
declare t text := replace(gen_random_uuid()::text, '-', '');
begin
  if not (can_oversee(p_staff) or (p_staff = auth.uid() and is_director())) then raise exception 'Only a manager can replace a card'; end if;
  insert into staff_badges (staff_id, token) values (p_staff, t)
  on conflict (staff_id) do update set token = excluded.token, created_at = now();
  return t;
end $$;

-- The station phone scans a card: clocks that person in, or out if they're in.
-- A second scan within 2 minutes is ignored, so a double scan does nothing.
create or replace function public.station_scan(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare st staff; a attendance; last_out timestamptz;
begin
  if not exists (select 1 from staff where id = auth.uid() and approved and role = 'station') then
    raise exception 'This device isn''t set up as the clock-in station.';
  end if;
  select s.* into st from staff_badges b join staff s on s.id = b.staff_id where b.token = p_token;
  if st.id is null then raise exception 'Card not recognised. It may have been replaced: ask a manager for a new one.'; end if;
  if not st.approved or st.role = 'station' then raise exception 'This card isn''t active. Please see a manager.'; end if;
  if st.role = 'director' then raise exception 'The director doesn''t clock in.'; end if;
  perform pg_advisory_xact_lock(hashtext('clock:' || st.id::text));
  select * into a from attendance where staff_id = st.id and out_at is null and in_at > now() - interval '16 hours'
   order by in_at desc limit 1;
  if a.id is not null then
    if now() - a.in_at < interval '2 minutes' then
      return jsonb_build_object('action', 'repeat', 'name', st.name, 'at', a.in_at);
    end if;
    update attendance set out_at = now() where id = a.id returning * into a;
    return jsonb_build_object('action', 'out', 'name', st.name, 'at', a.out_at, 'in_at', a.in_at, 'hours', a.hours);
  end if;
  select max(out_at) into last_out from attendance where staff_id = st.id;
  if last_out is not null and now() - last_out < interval '2 minutes' then
    return jsonb_build_object('action', 'repeat', 'name', st.name, 'at', last_out);
  end if;
  insert into attendance (staff_id, date, in_at) values (st.id, (now() at time zone 'Africa/Lagos')::date, now()) returning * into a;
  return jsonb_build_object('action', 'in', 'name', st.name, 'at', a.in_at);
end $$;
revoke execute on function public.badge_token(uuid), public.reset_badge(uuid), public.station_scan(text) from public, anon;
grant  execute on function public.badge_token(uuid), public.reset_badge(uuid), public.station_scan(text) to authenticated;

-- ── Classes (self-defence) ──────────────────────────────────────────
-- Staff add class sessions (Mondays and Thursdays, 6 places each). Members book
-- a place in their portal; booking creates an invoice to pay by transfer, which
-- staff mark paid as usual (members earn points when it's paid).
create table if not exists public.classes (
  id          bigint generated always as identity primary key,
  title       text not null default 'Self-defence class',
  date        date not null,
  start_time  time not null,
  end_time    time not null,
  capacity    integer not null default 6 check (capacity between 1 and 50),
  price       numeric(12,2) not null default 15000 check (price >= 0),
  cancelled   boolean not null default false,
  created_at  timestamptz not null default now(),
  check (end_time > start_time)
);
create index if not exists classes_date_idx on public.classes (date);

create table if not exists public.class_bookings (
  id          bigint generated always as identity primary key,
  class_id    bigint not null references public.classes(id) on delete cascade,
  member_id   uuid not null references public.members(id) on delete cascade,
  price       numeric(12,2) not null,
  invoice_id  bigint references public.invoices(id) on delete set null,
  created_at  timestamptz not null default now(),
  unique (class_id, member_id)
);

-- Class discount for each membership (separate from room discounts).
create table if not exists public.class_discounts (
  tier     text primary key check (tier in ('Resident','Signature','Founding 40')),
  percent  numeric(5,2) not null default 0 check (percent between 0 and 100)
);
insert into public.class_discounts (tier, percent) values ('Resident', 10), ('Signature', 20), ('Founding 40', 0)
on conflict (tier) do nothing;

alter table public.classes enable row level security;
alter table public.class_bookings enable row level security;
alter table public.class_discounts enable row level security;
drop policy if exists classes_read on public.classes;
drop policy if exists classes_manage on public.classes;
drop policy if exists cb_read on public.class_bookings;
drop policy if exists cdisc_read on public.class_discounts;
drop policy if exists cdisc_manage on public.class_discounts;
create policy classes_read   on public.classes for select using (auth.uid() is not null);
create policy classes_manage on public.classes for all using (is_staff()) with check (is_staff());
-- Bookings are made and cancelled only through book_class / cancel_class below.
create policy cb_read on public.class_bookings for select using (member_id = auth.uid() or is_staff());
create policy cdisc_read   on public.class_discounts for select using (auth.uid() is not null);
create policy cdisc_manage on public.class_discounts for update using (is_director()) with check (is_director());
revoke insert, update, delete on public.class_bookings from anon, authenticated;
revoke insert, delete on public.class_discounts from anon, authenticated;

-- Upcoming classes with places left, the member's price, and whether they're booked.
create or replace function public.class_schedule() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x order by x->>'date', x->>'start_time'), '[]'::jsonb) from (
    select jsonb_build_object(
      'id', c.id, 'title', c.title, 'date', c.date, 'start_time', c.start_time, 'end_time', c.end_time,
      'capacity', c.capacity, 'price', c.price,
      'booked', (select count(*) from class_bookings b where b.class_id = c.id),
      'mine', (select jsonb_build_object('id', b.id, 'price', b.price, 'invoice_id', b.invoice_id)
                 from class_bookings b where b.class_id = c.id and b.member_id = auth.uid()),
      'my_percent', coalesce((select d.percent from class_discounts d join members m on m.tier = d.tier where m.id = auth.uid()), 0)
    ) x
    from classes c
    where not c.cancelled and c.date >= (now() at time zone 'Africa/Lagos')::date
      and c.date <= (now() at time zone 'Africa/Lagos')::date + 60
  ) t;
$$;

create or replace function public.book_class(p_class bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c classes; m members; pct numeric; amt numeric; inv invoices; n int;
begin
  select * into m from members where id = auth.uid() and status = 'Active';
  if m.id is null then raise exception 'Only approved members can book classes.'; end if;
  perform pg_advisory_xact_lock(hashtext('class:' || p_class::text));
  select * into c from classes where id = p_class;
  if c.id is null or c.cancelled then raise exception 'This class isn''t running.'; end if;
  if (c.date + c.start_time) <= (now() at time zone 'Africa/Lagos') then raise exception 'This class has already started.'; end if;
  if exists (select 1 from class_bookings where class_id = c.id and member_id = m.id) then raise exception 'You''re already booked on this class.'; end if;
  select count(*) into n from class_bookings where class_id = c.id;
  if n >= c.capacity then raise exception 'Sorry, this class is full.'; end if;
  select coalesce((select percent from class_discounts where tier = m.tier), 0) into pct;
  amt := round(c.price * (100 - pct) / 100);
  if amt > 0 then
    insert into invoices (member_id, description, amount, status)
    values (m.id, c.title || ' · ' || to_char(c.date, 'Dy DD Mon') || ' ' || to_char(c.start_time, 'HH24:MI'), amt, 'Due')
    returning * into inv;
  end if;
  insert into class_bookings (class_id, member_id, price, invoice_id) values (c.id, m.id, amt, inv.id);
  return jsonb_build_object('amount', amt, 'percent', pct, 'ref', inv.ref, 'invoice_id', inv.id);
end $$;

-- Cancel a place: members cancel their own before the class if not yet paid;
-- staff can remove anyone. An unpaid invoice is removed with it; a paid one
-- stays (a manager voids it if you refund).
create or replace function public.cancel_class(p_booking bigint) returns void
language plpgsql security definer set search_path = public as $$
declare b class_bookings; c classes; paid boolean;
begin
  select * into b from class_bookings where id = p_booking;
  if b.id is null then raise exception 'Booking not found'; end if;
  select * into c from classes where id = b.class_id;
  paid := exists (select 1 from invoices where id = b.invoice_id and status = 'Paid');
  if not is_staff() then
    if b.member_id <> auth.uid() then raise exception 'Not allowed'; end if;
    if paid then raise exception 'You''ve already paid for this class. Please contact the front desk to cancel.'; end if;
    if (c.date + c.start_time) <= (now() at time zone 'Africa/Lagos') then raise exception 'This class has already started.'; end if;
  end if;
  delete from class_bookings where id = b.id;
  if b.invoice_id is not null and not paid then delete from invoices where id = b.invoice_id and status = 'Due'; end if;
end $$;
revoke execute on function public.class_schedule(), public.book_class(bigint), public.cancel_class(bigint) from public, anon;
grant  execute on function public.class_schedule(), public.book_class(bigint), public.cancel_class(bigint) to authenticated;
grant select on public.classes, public.class_bookings, public.class_discounts to authenticated;
grant insert, update, delete on public.classes to authenticated;
grant update (percent) on public.class_discounts to authenticated;

-- ── File storage for member documents ───────────────────────────────

insert into storage.buckets (id, name, public) values ('member-docs', 'member-docs', false)
on conflict (id) do nothing;

drop policy if exists "member docs read"  on storage.objects;
drop policy if exists "member docs write" on storage.objects;
drop policy if exists "member docs delete" on storage.objects;
create policy "member docs read" on storage.objects for select
  using (bucket_id = 'member-docs' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_staff()));
create policy "member docs write" on storage.objects for insert
  with check (bucket_id = 'member-docs' and public.is_staff());
create policy "member docs delete" on storage.objects for delete
  using (bucket_id = 'member-docs' and public.is_staff());

-- ── Starter tables, conference room and Flexible Space (only if missing) ──────────────────
insert into public.desks (kind, name, seats, sort)
select 'table', 'Table ' || g, 2, g from generate_series(1, 6) g
where not exists (select 1 from public.desks where kind = 'table');
-- Each table has 2 chairs (fixes starter tables created with the old default of 4).
update public.desks set seats = 2 where kind = 'table' and seats = 4 and name ~ '^Table [1-6]$';
insert into public.desks (kind, name, seats, sort, hour_price, half_price, full_price, min_hours)
select 'room', 'Conference room', 10, 100, 25000, 90000, 160000, 1
where not exists (select 1 from public.desks where kind = 'room' and name = 'Conference room');
-- The room first set up as "Studio" is the Flexible Space.
update public.desks set name = 'Flexible Space' where kind = 'room' and name = 'Studio';
update public.bookings set space = 'Flexible Space' where space = 'Studio';
insert into public.desks (kind, name, seats, sort, hour_price, half_price, full_price, min_hours)
select 'room', 'Flexible Space', 10, 101, 20000, 75000, 130000, 2
where not exists (select 1 from public.desks where kind = 'room' and name = 'Flexible Space');
-- Fill in prices for a conference room created before prices existed.
update public.desks set hour_price = 25000, half_price = 90000, full_price = 160000
 where kind = 'room' and name = 'Conference room' and hour_price is null;

-- ── Starter rewards catalogue (same as the live site) ───────────────
insert into public.rewards (name, cost)
select * from (values
  ('Conference room hour', 1500),
  ('Barista drinks voucher (₦5,000)', 500),
  ('Guest pass', 1000),
  ('Member event +1', 600)
) v(name, cost)
where not exists (select 1 from public.rewards);
-- No day passes at 4orth; the boardroom is the Conference room.
update public.rewards set active = false where name = 'Free day pass';
update public.rewards set name = 'Conference room hour' where name = 'Boardroom hour';

-- ════════════════════════════════════════════════════════════════════
--  After your first staff sign-up, make yourself the director:
--    update public.staff set approved = true, role = 'director'
--    where email = 'you@example.com';
-- ════════════════════════════════════════════════════════════════════
