-- Piece 3: the daily mess loop (menu, skips, counter scan, headcount, ratings) and
-- leave with gate pass, whose approved days skip meals and earn a mess rebate.
-- Every write goes through a checked function; app_user may only read these tables.

-- Rules set at setup -------------------------------------------------------------

alter table colleges
  add column meal_times jsonb not null default '{"breakfast":"07:30","lunch":"12:30","snacks":"16:30","dinner":"19:30"}',
  add column skip_cutoff_hours int not null default 4 check (skip_cutoff_hours between 0 and 48),
  add column leave_parent_approval boolean not null default false,
  add column rebate_min_days int not null default 3 check (rebate_min_days >= 1),
  add column rebate_per_day numeric(10,2) not null default 0 check (rebate_per_day >= 0),
  add column rebate_cap_days int check (rebate_cap_days >= 1);

-- shortcut: every college is in India, so "today" is India's date; make it per college if that changes.
create function app.today() returns date language sql stable as $$ select (now() at time zone 'Asia/Kolkata')::date $$;

create function app.meal_ok(c uuid, meal text) returns boolean
language sql stable security definer set search_path = public as $$
  select meal in ('breakfast', 'lunch', 'snacks', 'dinner') and (select meal_times ? meal from colleges where id = c)
$$;

-- The code in a student's QR. Eight characters so staff can also type it.
alter table students add column scan_code text unique
  default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
update students set scan_code = upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)) where scan_code is null;
alter table students alter column scan_code set not null;

-- Who eats where on a given day: residents of halls the mess serves.
create function app.residents(ms uuid, d date) returns table (student_id uuid, hall_id uuid, room text)
language sql stable security definer set search_path = public as $$
  select a.student_id, a.hall_id, r.number
  from allotments a join halls h on h.id = a.hall_id join rooms r on r.id = a.room_id
  where h.mess_id = ms and a.start_date <= d and (a.end_date is null or a.end_date > d)
$$;

-- Menu: a weekly cycle, one line of dishes per weekday (1 = Monday) and meal. ----------

create table menus (
  mess_id uuid not null references messes on delete cascade,
  college_id uuid not null references colleges,
  weekday smallint not null check (weekday between 1 and 7),
  meal text not null check (meal in ('breakfast', 'lunch', 'snacks', 'dinner')),
  items text not null check (length(trim(items)) > 0),
  updated_by text default app.uid(),
  updated_at timestamptz not null default now(),
  primary key (mess_id, weekday, meal)
);

create function app.set_menu(ms uuid, wd int, meal_ text, items_ text) returns void
language plpgsql security definer set search_path = public as $$
declare c uuid;
begin
  select college_id into c from messes where id = ms;
  if c is null then raise exception 'No such mess'; end if;
  if not (app.has_role(c, array['admin']) or app.has_mess_role(c, ms)) then
    raise exception 'Only the mess manager or the college admin can change the menu' using errcode = '42501';
  end if;
  if not app.meal_ok(c, meal_) then raise exception 'That meal is not served at this college' using errcode = 'check_violation'; end if;
  if coalesce(trim(items_), '') = '' then
    delete from menus where mess_id = ms and weekday = wd and meal = meal_;
  else
    insert into menus (mess_id, college_id, weekday, meal, items) values (ms, c, wd, meal_, trim(items_))
    on conflict (mess_id, weekday, meal) do update set items = excluded.items, updated_by = app.uid(), updated_at = now();
  end if;
end $$;

-- Leave and gate pass ------------------------------------------------------------------

create table leaves (
  id uuid primary key default gen_random_uuid(),
  college_id uuid not null references colleges,
  student_id uuid not null references students,
  hall_id uuid not null references halls,
  from_date date not null,
  to_date date not null check (to_date >= from_date),
  reason text not null check (length(trim(reason)) > 0),
  status text not null check (status in ('awaiting_parent', 'pending', 'approved', 'rejected', 'cancelled')),
  parent_token text unique,
  parent_decided_at timestamptz,
  decided_by text, decided_at timestamptz, decision_note text,
  out_at timestamptz, out_by text,
  in_at timestamptz, in_by text,
  created_at timestamptz not null default now(),
  check (in_at is null or out_at is not null)
);
create index on leaves (student_id, from_date);

-- The days a student is actually away: from the day they went out (or were due to)
-- to the day they came back (or are due to, or today if they are late).
create function app.away_from(l leaves) returns date language sql stable as $$
  select coalesce((l.out_at at time zone 'Asia/Kolkata')::date, l.from_date) $$;
create function app.away_to(l leaves) returns date language sql stable as $$
  select coalesce((l.in_at at time zone 'Asia/Kolkata')::date,
                  case when l.out_at is not null then greatest(l.to_date, app.today()) else l.to_date end) $$;

create function app.is_away(s uuid, d date) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from leaves l where l.student_id = s and l.status = 'approved'
                 and d between app.away_from(l) and app.away_to(l))
$$;

create function app.apply_leave(c uuid, from_ date, to_ date, reason_ text) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  st students;
  h uuid;
  l leaves;
  parent boolean;
begin
  select * into st from students where college_id = c and user_id = app.uid();
  if st.id is null then raise exception 'Only a student of this college can apply for leave' using errcode = '42501'; end if;
  h := app.student_hall(st.id);
  if h is null then raise exception 'You need a room before you can apply for leave' using errcode = 'check_violation'; end if;
  if from_ is null or to_ is null or to_ < from_ then raise exception 'The return date must be on or after the leaving date' using errcode = 'check_violation'; end if;
  if from_ < app.today() then raise exception 'Leave cannot start in the past' using errcode = 'check_violation'; end if;
  if coalesce(trim(reason_), '') = '' then raise exception 'Give a reason' using errcode = 'check_violation'; end if;
  if exists (select 1 from leaves x where x.student_id = st.id and x.status in ('awaiting_parent', 'pending', 'approved')
             and x.from_date <= to_ and x.to_date >= from_) then
    raise exception 'You already have leave on some of these days' using errcode = 'check_violation';
  end if;
  select leave_parent_approval into parent from colleges where id = c;
  if parent and st.parent_email is null then
    raise exception 'Your college needs a parent to approve leave. Ask the hall office to add your parent''s email first' using errcode = 'check_violation';
  end if;
  insert into leaves (college_id, student_id, hall_id, from_date, to_date, reason, status, parent_token)
  values (c, st.id, h, from_, to_, trim(reason_), case when parent then 'awaiting_parent' else 'pending' end,
          case when parent then replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '') end)
  returning * into l;
  return l.id;
end $$;

-- Called from the parent's emailed link; the token is the only key, so there is no uid.
create function app.parent_decide(token text, approve boolean) returns uuid
language plpgsql security definer set search_path = public as $$
declare l leaves;
begin
  select * into l from leaves where parent_token = token for update;
  if l.id is null then raise exception 'This link is not valid' using errcode = 'check_violation'; end if;
  if l.status <> 'awaiting_parent' then raise exception 'This leave has already been decided' using errcode = 'check_violation'; end if;
  update leaves set status = case when approve then 'pending' else 'rejected' end, parent_decided_at = now(),
                    decision_note = case when approve then null else 'Not approved by parent' end
  where id = l.id returning * into l;
  return l.id;
end $$;

create function app.can_decide_leave(l leaves) returns boolean
language sql stable security definer set search_path = public as $$
  select app.has_role(l.college_id, array['admin', 'controlling_warden'])
      or app.has_hall_role(l.college_id, l.hall_id, array['hall_warden'])
$$;

create function app.decide_leave(id_ uuid, approve boolean, note text) returns uuid
language plpgsql security definer set search_path = public as $$
declare l leaves;
begin
  select * into l from leaves where id = id_ for update;
  if l.id is null then raise exception 'No such leave'; end if;
  if not app.can_decide_leave(l) then raise exception 'Only the hall warden can decide leave' using errcode = '42501'; end if;
  if l.status = 'awaiting_parent' then raise exception 'Waiting for the parent to approve first' using errcode = 'check_violation'; end if;
  if l.status <> 'pending' then raise exception 'This leave has already been decided' using errcode = 'check_violation'; end if;
  if not approve and coalesce(trim(note), '') = '' then raise exception 'Give a reason for rejecting' using errcode = 'check_violation'; end if;
  update leaves set status = case when approve then 'approved' else 'rejected' end,
                    decided_by = app.uid(), decided_at = now(), decision_note = nullif(trim(note), '')
  where id = l.id returning * into l;
  return l.id;
end $$;

create function app.cancel_leave(id_ uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare l leaves;
begin
  select * into l from leaves where id = id_ for update;
  if l.id is null or not exists (select 1 from students s where s.id = l.student_id and s.user_id = app.uid()) then
    raise exception 'You can cancel only your own leave' using errcode = '42501';
  end if;
  if l.status not in ('awaiting_parent', 'pending', 'approved') then raise exception 'This leave is already closed' using errcode = 'check_violation'; end if;
  if l.out_at is not null then raise exception 'You have already gone out on this leave' using errcode = 'check_violation'; end if;
  update leaves set status = 'cancelled' where id = l.id returning * into l;
  return l.id;
end $$;

-- The hall office marks the student out at the gate and back in.
create function app.mark_gate(id_ uuid, going_out boolean) returns uuid
language plpgsql security definer set search_path = public as $$
declare l leaves;
begin
  select * into l from leaves where id = id_ for update;
  if l.id is null then raise exception 'No such leave'; end if;
  if not (app.has_role(l.college_id, array['admin']) or app.has_hall_role(l.college_id, l.hall_id, array['hall_warden', 'hall_clerk'])) then
    raise exception 'Only the hall office can mark students out and in' using errcode = '42501';
  end if;
  if l.status <> 'approved' then raise exception 'Only approved leave can be used at the gate' using errcode = 'check_violation'; end if;
  if going_out then
    if l.out_at is not null then raise exception 'Already marked out' using errcode = 'check_violation'; end if;
    update leaves set out_at = now(), out_by = app.uid() where id = l.id returning * into l;
  else
    if l.out_at is null then raise exception 'Mark them out first' using errcode = 'check_violation'; end if;
    if l.in_at is not null then raise exception 'Already marked back in' using errcode = 'check_violation'; end if;
    update leaves set in_at = now(), in_by = app.uid() where id = l.id returning * into l;
  end if;
  return l.id;
end $$;

-- Rebate days in a month: days away on approved leaves at least the college's minimum
-- length, capped per month if the college sets a cap.
create function app.rebate_days(s uuid, m date) returns int
language sql stable security definer set search_path = public as $$
  -- coalesce before least: least() ignores nulls, so no leave would otherwise give the cap.
  select least(coalesce(sum(greatest(0, least(app.away_to(l), (m + interval '1 month')::date - 1) - greatest(app.away_from(l), m) + 1)), 0),
               coalesce(c.rebate_cap_days, 31))::int
  from colleges c left join leaves l
    on l.student_id = s and l.status = 'approved' and l.college_id = c.id
   and app.away_to(l) - app.away_from(l) + 1 >= c.rebate_min_days
   and app.away_from(l) < (m + interval '1 month')::date and app.away_to(l) >= m
  where c.id = (select college_id from students where id = s)
  group by c.rebate_cap_days
$$;

-- The mess bill now starts from the monthly rate less the leave rebate.
drop function app.mess_lines(uuid, date);
create function app.mess_lines(ms uuid, m date)
returns table (student_id uuid, hall_id uuid, days int, amount numeric, rebate_days int)
language sql stable as $$
  with bounds as (select m as s, (m + interval '1 month')::date as e),
  span as (
    select a.student_id, a.hall_id, a.start_date,
           least(coalesce(a.end_date, b.e), b.e) - greatest(a.start_date, b.s) as d
    from allotments a join halls h on h.id = a.hall_id, bounds b
    where h.mess_id = ms and a.start_date < b.e and (a.end_date is null or a.end_date > b.s)
  ),
  per as (
    select sp.student_id, (array_agg(sp.hall_id order by sp.start_date desc))[1] as hall_id, sum(sp.d)::int as days, b.e - b.s as month_days
    from span sp, bounds b where sp.d > 0 group by sp.student_id, b.e, b.s
  )
  select p.student_id, p.hall_id, p.days,
         greatest(0, round(x.monthly_rate * p.days / p.month_days - c.rebate_per_day * app.rebate_days(p.student_id, m), 0)),
         app.rebate_days(p.student_id, m)
  from per p, messes x join colleges c on c.id = x.college_id
  where x.id = ms
$$;

-- Skipping meals -------------------------------------------------------------------------

create table skips (
  student_id uuid not null references students,
  college_id uuid not null references colleges,
  day date not null,
  meal text not null check (meal in ('breakfast', 'lunch', 'snacks', 'dinner')),
  created_at timestamptz not null default now(),
  primary key (student_id, day, meal)
);

-- When a meal stops taking skips: its start time less the college's cutoff.
create function app.skip_deadline(c uuid, d date, meal text) returns timestamptz
language sql stable security definer set search_path = public as $$
  select ((d + (meal_times->>meal)::time) at time zone 'Asia/Kolkata') - make_interval(hours => skip_cutoff_hours)
  from colleges where id = c
$$;

create function app.set_skip(c uuid, d date, meal_ text, skip boolean) returns void
language plpgsql security definer set search_path = public as $$
declare st uuid;
begin
  select id into st from students where college_id = c and user_id = app.uid();
  if st is null then raise exception 'Only a student of this college can skip meals' using errcode = '42501'; end if;
  if not app.meal_ok(c, meal_) then raise exception 'That meal is not served at this college' using errcode = 'check_violation'; end if;
  if now() >= app.skip_deadline(c, d, meal_) then
    raise exception 'Too late to change this meal; the mess has started cooking' using errcode = 'check_violation';
  end if;
  if skip then
    if not exists (select 1 from allotments a join halls h on h.id = a.hall_id
                   where a.student_id = st and h.mess_id is not null and a.start_date <= d and (a.end_date is null or a.end_date > d)) then
      raise exception 'You do not eat at a mess on that day' using errcode = 'check_violation';
    end if;
    insert into skips (student_id, college_id, day, meal) values (st, c, d, meal_) on conflict do nothing;
  else
    delete from skips where student_id = st and day = d and meal = meal_;
  end if;
end $$;

-- Counter scan ------------------------------------------------------------------------------

create table scans (
  student_id uuid not null references students,
  college_id uuid not null references colleges,
  mess_id uuid not null references messes,
  day date not null,
  meal text not null check (meal in ('breakfast', 'lunch', 'snacks', 'dinner')),
  scanned_by text not null default app.uid(),
  scanned_at timestamptz not null default now(),
  primary key (student_id, day, meal)
);

-- One scan per student per meal. A student who skipped or is on leave is still let in
-- (they are standing at the counter), but the screen says so.
create function app.scan(ms uuid, code text, meal_ text)
returns table (student_id uuid, name text, hall text, room text, note text)
language plpgsql security definer set search_path = public as $$
declare
  c uuid;
  st students;
  r record;
  at_ timestamptz;
  d date := app.today();
begin
  select college_id into c from messes where id = ms;
  if c is null then raise exception 'No such mess'; end if;
  if not (app.has_role(c, array['admin']) or app.has_mess_role(c, ms)) then
    raise exception 'Only mess staff can scan at the counter' using errcode = '42501';
  end if;
  if not app.meal_ok(c, meal_) then raise exception 'That meal is not served at this college' using errcode = 'check_violation'; end if;
  select * into st from students where college_id = c and scan_code = upper(trim(code));
  if st.id is null then raise exception 'Code not recognised' using errcode = 'check_violation'; end if;
  select x.hall_id, x.room into r from app.residents(ms, d) x where x.student_id = st.id;
  if r.hall_id is null then raise exception '% does not eat at this mess today', st.name using errcode = 'check_violation'; end if;
  select s.scanned_at into at_ from scans s where s.student_id = st.id and s.day = d and s.meal = meal_;
  if at_ is not null then
    raise exception '% already had % at %', st.name, meal_, to_char(at_ at time zone 'Asia/Kolkata', 'HH24:MI') using errcode = 'check_violation';
  end if;
  insert into scans (student_id, college_id, mess_id, day, meal) values (st.id, c, ms, d, meal_);
  return query select st.id, st.name, (select h.name from halls h where h.id = r.hall_id), r.room,
    case when app.is_away(st.id, d) then 'On leave today'
         when exists (select 1 from skips k where k.student_id = st.id and k.day = d and k.meal = meal_) then 'Had skipped this meal'
         end;
end $$;

-- Headcount for each day and meal: residents, less those away, less skips. ----------------

create function app.headcount(ms uuid, from_ date, n int)
returns table (day date, meal text, residents int, away int, skipped int, expected int, scanned int)
language plpgsql stable security definer set search_path = public as $$
begin
  if not app.can_see_mess(ms) then raise exception 'You cannot see this mess' using errcode = '42501'; end if;
  return query
  with days as (select (from_ + i)::date as d from generate_series(0, n - 1) i),
  meals as (select key as meal, value::time as t from messes x join colleges c on c.id = x.college_id, jsonb_each_text(c.meal_times) where x.id = ms),
  res as (select d.d, r.student_id, app.is_away(r.student_id, d.d) as away from days d, lateral app.residents(ms, d.d) r)
  select d.d, m.meal,
         (select count(*) from res where res.d = d.d)::int,
         (select count(*) from res where res.d = d.d and res.away)::int,
         (select count(*) from res join skips k on k.student_id = res.student_id and k.day = d.d and k.meal = m.meal where res.d = d.d and not res.away)::int,
         (select count(*) from res where res.d = d.d and not res.away
            and not exists (select 1 from skips k where k.student_id = res.student_id and k.day = d.d and k.meal = m.meal))::int,
         (select count(*) from scans s where s.mess_id = ms and s.day = d.d and s.meal = m.meal)::int
  from days d, meals m
  order by d.d, m.t;
end $$;

-- Ratings ------------------------------------------------------------------------------------

create table meal_ratings (
  student_id uuid not null references students,
  college_id uuid not null references colleges,
  mess_id uuid not null references messes,
  day date not null,
  meal text not null check (meal in ('breakfast', 'lunch', 'snacks', 'dinner')),
  stars smallint not null check (stars between 1 and 5),
  comment text,
  created_at timestamptz not null default now(),
  primary key (student_id, day, meal)
);

create function app.rate_meal(c uuid, d date, meal_ text, stars_ int, comment_ text) returns void
language plpgsql security definer set search_path = public as $$
declare st uuid; ms uuid;
begin
  select id into st from students where college_id = c and user_id = app.uid();
  if st is null then raise exception 'Only a student of this college can rate meals' using errcode = '42501'; end if;
  if d > app.today() or d < app.today() - 2 then raise exception 'You can rate meals from the last three days' using errcode = 'check_violation'; end if;
  if now() < (d + ((select meal_times->>meal_ from colleges where id = c))::time) at time zone 'Asia/Kolkata' then
    raise exception 'This meal has not been served yet' using errcode = 'check_violation';
  end if;
  select h.mess_id into ms from allotments a join halls h on h.id = a.hall_id
  where a.student_id = st and a.start_date <= d and (a.end_date is null or a.end_date > d);
  if ms is null then raise exception 'You did not eat at a mess that day' using errcode = 'check_violation'; end if;
  insert into meal_ratings (student_id, college_id, mess_id, day, meal, stars, comment)
  values (st, c, ms, d, meal_, stars_, nullif(trim(comment_), ''))
  on conflict (student_id, day, meal) do update set stars = excluded.stars, comment = excluded.comment, created_at = now();
end $$;

-- A colleague's name, for "decided by" lines: visible to members of the same college.
create function app.person_name(c uuid, u text) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(m.name, m.email) from memberships m
  where m.college_id = c and m.user_id = u and app.is_member(c) limit 1
$$;

-- The hall office emails the parent's link; nobody else may see the token.
create function app.parent_token(id_ uuid) returns text
language sql stable security definer set search_path = public as $$
  select l.parent_token from leaves l
  where l.id = id_ and l.status = 'awaiting_parent'
    and (app.has_role(l.college_id, array['admin', 'controlling_warden'])
         or app.has_hall_role(l.college_id, l.hall_id, array['hall_warden', 'hall_clerk']))
$$;

-- Audit ---------------------------------------------------------------------------------------

create or replace function app.audit() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  row_ jsonb;
  details jsonb;
begin
  if tg_op = 'DELETE' then row_ := to_jsonb(old); else row_ := to_jsonb(new); end if;
  details := case when tg_op = 'UPDATE'
                  then jsonb_build_object('before', to_jsonb(old) - 'photo' - 'token' - 'parent_token', 'after', row_ - 'photo' - 'token' - 'parent_token')
                  else row_ - 'photo' - 'token' - 'parent_token' end;
  insert into audit_log (college_id, actor, via, action, entity, entity_id, details)
  values (case when tg_table_name = 'colleges' then (row_->>'id')::uuid else (row_->>'college_id')::uuid end,
          app.uid(), coalesce(nullif(current_setting('app.via', true), ''), 'system'),
          lower(tg_op), tg_table_name, row_->>'id', details);
  return null;
end $$;


create trigger audit after insert or update or delete on menus for each row execute function app.audit();
create trigger audit after insert or update on leaves for each row execute function app.audit();

-- Access ----------------------------------------------------------------------------------------

grant select on menus, skips, scans, meal_ratings to app_user;
-- Not parent_token: a student who could read it could approve their own leave.
grant select (id, college_id, student_id, hall_id, from_date, to_date, reason, status, parent_decided_at,
              decided_by, decided_at, decision_note, out_at, out_by, in_at, in_by, created_at) on leaves to app_user;
grant execute on all functions in schema app to app_user;

alter table menus enable row level security;
alter table leaves enable row level security;
alter table skips enable row level security;
alter table scans enable row level security;
alter table meal_ratings enable row level security;

create policy read on menus for select using (app.is_member(college_id));

create policy read on leaves for select
  using (app.has_role(college_id, array['admin', 'controlling_warden'])
         or app.has_hall_role(college_id, hall_id, array['hall_warden', 'hall_clerk'])
         or exists (select 1 from students s where s.id = student_id and s.user_id = app.uid()));

create policy read on skips for select
  using (exists (select 1 from students s where s.id = student_id and s.user_id = app.uid())
         or app.can_manage_student(college_id, student_id)
         or app.has_mess_role(college_id, app.hall_mess(app.student_hall(student_id))));
create policy read on scans for select
  using (app.can_see_mess(mess_id) or exists (select 1 from students s where s.id = student_id and s.user_id = app.uid()));
create policy read on meal_ratings for select
  using (app.can_see_mess(mess_id) or exists (select 1 from students s where s.id = student_id and s.user_id = app.uid()));
