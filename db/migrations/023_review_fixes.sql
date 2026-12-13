-- Fixes from review of 017-021.

-- 1. No-dues certificate: hall staff see only their own hall's ledger rows, so a student who
-- owes another hall looked clear. The certificate now reads the whole account, and every stay.
create function app.clearance_of(s uuid)
returns table (due numeric, last_billed date, stays jsonb)
language plpgsql stable security definer set search_path = public as $$
declare c uuid;
begin
  select college_id into c from students where id = s;
  if c is null or not (app.can_manage_student(c, s) and app.has_role(c, array['admin', 'controlling_warden', 'hall_warden', 'hall_clerk'])) then
    raise exception 'Only the hall office or a warden can issue a no-dues certificate' using errcode = '42501';
  end if;
  return query select
    (select coalesce(sum(b), 0) from (select greatest(sum(amount), 0) b from ledger where student_id = s group by month) x),
    (select max(month) from ledger where student_id = s and kind <> 'payment'),
    (select coalesce(jsonb_agg(jsonb_build_object('hall', h.name, 'room', r.number, 'from', a.start_date, 'to', a.end_date) order by a.start_date), '[]')
     from allotments a join halls h on h.id = a.hall_id join rooms r on r.id = a.room_id where a.student_id = s);
end $$;

-- 2. Roll call: someone overdue from leave is absent, not excused (the mess rule that keeps
-- them away until they are marked in is right for meals, wrong for the night register), and
-- they are back in the hall from the night they are marked in.
create function app.on_leave_night(s uuid, d date) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from leaves l where l.student_id = s and l.status = 'approved'
                 and d >= coalesce((l.out_at at time zone 'Asia/Kolkata')::date, l.from_date)
                 and d <= l.to_date
                 and (l.in_at is null or d < (l.in_at at time zone 'Asia/Kolkata')::date))
$$;
revoke execute on function app.on_leave_night(uuid, date) from public, app_user;

drop function app.roll_sheet(uuid, date);
create function app.roll_sheet(h uuid, d date)
returns table (student_id uuid, name text, room text, on_leave boolean, status text)
language plpgsql stable security definer set search_path = public as $$
declare c uuid;
begin
  select college_id into c from halls where id = h;
  if c is null or not app.can_take_roll(c, h) then raise exception 'Only the hall office or a warden can take roll call' using errcode = '42501'; end if;
  return query
  select s.id, s.name, r.number, app.on_leave_night(s.id, d), m.status
  from allotments a join students s on s.id = a.student_id join rooms r on r.id = a.room_id
  left join roll_calls rc on rc.hall_id = h and rc.on_date = d
  left join roll_marks m on m.roll_call_id = rc.id and m.student_id = s.id
  where a.hall_id = h and a.start_date <= d and (a.end_date is null or a.end_date > d)
  order by length(r.number), r.number, s.name;
end $$;

create or replace function app.take_roll(h uuid, d date, absent uuid[]) returns table (present int, absent_n int, on_leave int)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare c uuid; rc uuid;
begin
  select college_id into c from halls where id = h;
  if c is null or not app.can_take_roll(c, h) then raise exception 'Only the hall office or a warden can take roll call' using errcode = '42501'; end if;
  if d > app.today() then raise exception 'Roll call cannot be taken for a future night' using errcode = 'check_violation'; end if;
  if d < app.today() - 7 then raise exception 'Roll call can only be corrected for the last seven nights' using errcode = 'check_violation'; end if;
  insert into roll_calls (college_id, hall_id, on_date) values (c, h, d)
  on conflict (hall_id, on_date) do update set taken_by = app.uid(), taken_at = now()
  returning id into rc;
  delete from roll_marks where roll_call_id = rc;
  insert into roll_marks (roll_call_id, student_id, status)
  select rc, a.student_id, case when app.on_leave_night(a.student_id, d) then 'on_leave' when a.student_id = any(absent) then 'absent' else 'present' end
  from allotments a where a.hall_id = h and a.start_date <= d and (a.end_date is null or a.end_date > d);
  return query select count(*) filter (where status = 'present')::int, count(*) filter (where status = 'absent')::int, count(*) filter (where status = 'on_leave')::int
  from roll_marks where roll_call_id = rc;
end $$;

-- Who took it, by name: hall staff cannot read other people's membership rows.
create function app.roll_taken(h uuid, d date) returns table (taken_at timestamptz, taken_by text)
language plpgsql stable security definer set search_path = public as $$
declare c uuid;
begin
  select college_id into c from halls where id = h;
  if c is null or not app.can_take_roll(c, h) then return; end if;
  return query select r.taken_at, (select coalesce(m.name, m.email) from memberships m where m.user_id = r.taken_by and m.college_id = r.college_id limit 1)
  from roll_calls r where r.hall_id = h and r.on_date = d;
end $$;

-- An absence later covered by leave approved after the fact no longer counts against them.
create function app.absentees(h uuid, days int)
returns table (student_id uuid, name text, nights int, last text)
language plpgsql stable security definer set search_path = public as $$
declare c uuid;
begin
  select college_id into c from halls where id = h;
  if c is null or not app.can_take_roll(c, h) then return; end if;
  return query
  select s.id, s.name, count(*)::int, to_char(max(r.on_date), 'YYYY-MM-DD')
  from roll_marks m join roll_calls r on r.id = m.roll_call_id join students s on s.id = m.student_id
  where r.hall_id = h and m.status = 'absent' and r.on_date > app.today() - days and not app.on_leave_night(s.id, r.on_date)
  group by s.id, s.name order by count(*) desc, max(r.on_date) desc limit 50;
end $$;

-- 3. Room requests: any move closes an open request (approved or not), and moving out
-- without a new room withdraws it, checked at commit so a move (end, then new allotment)
-- is not mistaken for moving out.
create or replace function app.close_room_request() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update room_requests set status = 'done' where student_id = new.student_id and status in ('pending', 'approved');
  return null;
end $$;
create function app.withdraw_on_vacate() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.end_date is not null and not exists (select 1 from allotments where student_id = new.student_id and end_date is null) then
    update room_requests set status = 'withdrawn', note = coalesce(note, 'Moved out of the hall')
    where student_id = new.student_id and status in ('pending', 'approved');
  end if;
  return null;
end $$;
create constraint trigger withdraw_on_vacate after update of end_date on allotments
  deferrable initially deferred for each row execute function app.withdraw_on_vacate();

revoke execute on function app.withdraw_on_vacate() from public, app_user;
grant execute on function app.clearance_of(uuid), app.roll_sheet(uuid, date), app.roll_taken(uuid, date), app.absentees(uuid, int) to app_user;
revoke execute on all functions in schema app from public;
