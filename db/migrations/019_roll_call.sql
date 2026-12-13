-- Night roll call, part of the leave module: the hall office marks who is absent; everyone else
-- living in the hall that night is present, and anyone on approved leave is excused, not absent.
-- Taking it again the same night replaces the marks (a late arrival, a mistake).
create table roll_calls (
  id uuid primary key default gen_random_uuid(),
  college_id uuid not null references colleges,
  hall_id uuid not null references halls,
  on_date date not null,
  taken_by text not null default app.uid(),
  taken_at timestamptz not null default now(),
  unique (hall_id, on_date)
);
create table roll_marks (
  roll_call_id uuid not null references roll_calls on delete cascade,
  student_id uuid not null references students,
  status text not null check (status in ('present', 'absent', 'on_leave')),
  primary key (roll_call_id, student_id)
);
alter table roll_calls enable row level security;
alter table roll_marks enable row level security;

create function app.can_take_roll(c uuid, h uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select app.has_role(c, array['admin', 'controlling_warden']) or app.has_hall_role(c, h, array['hall_warden', 'hall_clerk'])
$$;

create policy read on roll_calls for select using (app.can_take_roll(college_id, hall_id));
create policy read on roll_marks for select using (
  exists (select 1 from roll_calls r where r.id = roll_call_id and app.can_take_roll(r.college_id, r.hall_id))
  or exists (select 1 from students s where s.id = student_id and s.user_id = app.uid()));
grant select on roll_calls, roll_marks to app_user;
create trigger module_guard before insert on roll_calls for each row execute function app.module_guard('leave');
create trigger audit after insert or update on roll_calls for each row execute function app.audit();

-- Everyone living in the hall on night d, with whether they are on leave and any mark already made.
create function app.roll_sheet(h uuid, d date)
returns table (student_id uuid, name text, room text, on_leave boolean, status text)
language plpgsql stable security definer set search_path = public as $$
declare c uuid;
begin
  select college_id into c from halls where id = h;
  if c is null or not app.can_take_roll(c, h) then raise exception 'Only the hall office or a warden can take roll call' using errcode = '42501'; end if;
  return query
  select s.id, s.name, r.number, app.is_away(s.id, d), m.status
  from allotments a join students s on s.id = a.student_id join rooms r on r.id = a.room_id
  left join roll_calls rc on rc.hall_id = h and rc.on_date = d
  left join roll_marks m on m.roll_call_id = rc.id and m.student_id = s.id
  where a.hall_id = h and a.start_date <= d and (a.end_date is null or a.end_date > d)
  order by length(r.number), r.number, s.name;
end $$;

create function app.take_roll(h uuid, d date, absent uuid[]) returns table (present int, absent_n int, on_leave int)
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
  select rc, a.student_id, case when app.is_away(a.student_id, d) then 'on_leave' when a.student_id = any(absent) then 'absent' else 'present' end
  from allotments a where a.hall_id = h and a.start_date <= d and (a.end_date is null or a.end_date > d);
  return query select count(*) filter (where status = 'present')::int, count(*) filter (where status = 'absent')::int, count(*) filter (where status = 'on_leave')::int
  from roll_marks where roll_call_id = rc;
end $$;

grant execute on function app.can_take_roll(uuid, uuid), app.roll_sheet(uuid, date), app.take_roll(uuid, date, uuid[]) to app_user;
revoke execute on all functions in schema app from public;
