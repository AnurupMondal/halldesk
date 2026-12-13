-- Extras and guest meals at the counter, added to the month's mess bill; and the caterer
-- scorecard, built from ratings, mess complaints and counter scans.

-- Extras -------------------------------------------------------------------------------

create table mess_extras (
  id uuid primary key default gen_random_uuid(),
  college_id uuid not null references colleges,
  mess_id uuid not null references messes,
  student_id uuid not null references students,
  day date not null,
  bill_month date not null check (bill_month = date_trunc('month', bill_month)::date),  -- the mess bill it goes on
  item text not null check (length(trim(item)) between 1 and 80),
  amount numeric(10,2) not null check (amount <> 0),
  reverses uuid unique references mess_extras,
  reason text,
  recorded_by text not null default app.uid(),
  created_at timestamptz not null default now(),
  check ((reverses is null) = (amount > 0)),
  check (reverses is null or length(trim(reason)) > 0)
);
create index on mess_extras (mess_id, bill_month);
create index on mess_extras (student_id, day);
create trigger append_only before update or delete on mess_extras for each row execute function app.money_is_append_only();

-- The first month from d's whose mess bill is not yet posted: an extra taken after a
-- month's bill went out lands on the next bill instead of being refused at the counter.
create function app.open_bill_month(ms uuid, d date) returns date
language plpgsql stable security definer set search_path = public as $$
declare m date := date_trunc('month', d)::date;
begin
  while exists (select 1 from mess_bills where mess_id = ms and month = m and reopened_at is null) loop
    m := (m + interval '1 month')::date;
  end loop;
  return m;
end $$;

-- At the counter, by the student's code. Only residents eating at this mess today.
create function app.add_extra(ms uuid, code text, item_ text, amt numeric) returns uuid
language plpgsql security definer set search_path = public as $$
declare c uuid; st students; id_ uuid;
begin
  select college_id into c from messes where id = ms;
  if c is null then raise exception 'No such mess'; end if;
  if not (app.has_role(c, array['admin']) or app.has_mess_role(c, ms)) then
    raise exception 'Only mess staff can add extras' using errcode = '42501';
  end if;
  select * into st from students where college_id = c and scan_code = upper(trim(code));
  if st.id is null then raise exception 'Code not recognised' using errcode = 'check_violation'; end if;
  if not exists (select 1 from app.residents(ms, app.today()) r where r.student_id = st.id) then
    raise exception '% does not eat at this mess today', st.name using errcode = 'check_violation';
  end if;
  if coalesce(trim(item_), '') = '' then raise exception 'Say what the extra is' using errcode = 'check_violation'; end if;
  if amt is null or amt <= 0 or amt <> round(amt, 2) then raise exception 'Enter the price in rupees' using errcode = 'check_violation'; end if;
  insert into mess_extras (college_id, mess_id, student_id, day, bill_month, item, amount)
  values (c, ms, st.id, app.today(), app.open_bill_month(ms, app.today()), trim(item_), amt)
  returning id into id_;
  return id_;
end $$;

create function app.reverse_extra(id_ uuid, why text) returns void
language plpgsql security definer set search_path = public as $$
declare e mess_extras;
begin
  select * into e from mess_extras where id = id_;
  if e.id is null or e.reverses is not null then raise exception 'No such extra'; end if;
  if not (app.has_role(e.college_id, array['admin']) or app.has_mess_role(e.college_id, e.mess_id)) then
    raise exception 'Only mess staff can reverse an extra' using errcode = '42501';
  end if;
  if exists (select 1 from mess_extras where reverses = id_) then raise exception 'Already reversed' using errcode = 'check_violation'; end if;
  if coalesce(trim(why), '') = '' then raise exception 'Give a reason' using errcode = 'check_violation'; end if;
  insert into mess_extras (college_id, mess_id, student_id, day, bill_month, item, amount, reverses, reason)
  values (e.college_id, e.mess_id, e.student_id, app.today(), app.open_bill_month(e.mess_id, e.bill_month), e.item, -e.amount, e.id, trim(why));
end $$;

-- The month's mess charge now adds the student's extras at this mess.
drop function app.mess_lines(uuid, date);
create function app.mess_lines(ms uuid, m date)
returns table (student_id uuid, hall_id uuid, days int, amount numeric, rebate_days int, extras numeric)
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
  ),
  ext as (
    select x.student_id, sum(x.amount) as amt from mess_extras x, bounds b
    where x.mess_id = ms and x.bill_month = b.s group by x.student_id
  )
  select p.student_id, p.hall_id, p.days,
         greatest(0, round(x.monthly_rate * p.days / p.month_days - c.rebate_per_day * app.rebate_days(p.student_id, m), 0)) + coalesce(e.amt, 0),
         app.rebate_days(p.student_id, m),
         coalesce(e.amt, 0)
  from per p left join ext e on e.student_id = p.student_id, messes x join colleges c on c.id = x.college_id
  where x.id = ms
$$;

grant select on mess_extras to app_user;
alter table mess_extras enable row level security;
create policy read on mess_extras for select using (app.can_see_mess(mess_id) or exists (select 1 from students s where s.id = student_id and s.user_id = app.uid()));
create trigger audit after insert on mess_extras for each row execute function app.audit();

-- Scorecard ------------------------------------------------------------------------------

-- Per meal for a month: ratings, and counter scans against the headcount expected.
-- Days after today are left out, so the current month reads as month to date.
create function app.scorecard(ms uuid, m date)
returns table (meal text, ratings int, avg_stars numeric, expected int, scanned int)
language plpgsql stable security definer set search_path = public as $$
declare n int;
begin
  if not app.can_see_mess(ms) then raise exception 'You cannot see this mess' using errcode = '42501'; end if;
  n := least((m + interval '1 month')::date, app.today() + 1) - m;
  if n <= 0 then return; end if;
  return query
  select h.meal, (select count(*)::int from meal_ratings r where r.mess_id = ms and r.meal = h.meal and r.day >= m and r.day < m + n),
         (select round(avg(r.stars), 2) from meal_ratings r where r.mess_id = ms and r.meal = h.meal and r.day >= m and r.day < m + n),
         sum(h.expected)::int, sum(h.scanned)::int
  from app.headcount(ms, m, n) h
  group by h.meal
  order by array_position(array['breakfast', 'lunch', 'snacks', 'dinner'], h.meal);
end $$;

-- Mess complaints filed in the month and how quickly they closed.
create function app.complaint_score(ms uuid, m date)
returns table (filed int, closed int, open int, median_hours numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  if not app.can_see_mess(ms) then raise exception 'You cannot see this mess' using errcode = '42501'; end if;
  return query
  select count(*)::int, count(*) filter (where x.status = 'closed')::int, count(*) filter (where x.status <> 'closed')::int,
         round((percentile_cont(0.5) within group (order by extract(epoch from x.closed_at - x.created_at) / 3600)
                filter (where x.status = 'closed'))::numeric, 1)
  from complaints x
  where x.mess_id = ms and x.category = 'mess' and x.created_at >= m and x.created_at < (m + interval '1 month');
end $$;

grant execute on all functions in schema app to app_user;
