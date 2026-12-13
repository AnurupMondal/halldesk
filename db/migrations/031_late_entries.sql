-- The late-entry register: the hall office records a resident coming back after the gate closes.
-- Part of the leave module (gate and roll call). The hall is taken from the student's room.
create table late_entries (
  id uuid primary key default gen_random_uuid(),
  college_id uuid not null references colleges,
  hall_id uuid not null,
  student_id uuid not null references students,
  came_in_at timestamptz not null,
  reason text check (reason is null or length(reason) <= 300),
  recorded_by text not null default app.uid(),
  created_at timestamptz not null default now(),
  foreign key (hall_id, college_id) references halls (id, college_id)
);
create index on late_entries (college_id, came_in_at desc);
create index on late_entries (student_id, came_in_at desc);
alter table late_entries enable row level security;
create policy read on late_entries for select using (
  app.can_take_roll(college_id, hall_id) or exists (select 1 from students s where s.id = student_id and s.user_id = app.uid()));
grant select on late_entries to app_user;
create trigger audit after insert or update or delete on late_entries for each row execute function app.audit();
create trigger module_guard before insert on late_entries for each row execute function app.module_guard('leave');

create function app.record_late_entry(s uuid, at_ timestamptz, reason_ text) returns uuid
language plpgsql security definer set search_path = public as $$
declare a allotments; id_ uuid;
begin
  select * into a from allotments where student_id = s and end_date is null;
  if a.id is null then raise exception 'That student has no room in a hall' using errcode = 'check_violation'; end if;
  if not app.can_take_roll(a.college_id, a.hall_id) then raise exception 'Only the hall office can keep the late register' using errcode = '42501'; end if;
  if at_ > now() + interval '5 minutes' or at_ < now() - interval '7 days' then
    raise exception 'Record the time they came in, within the last seven days' using errcode = 'check_violation';
  end if;
  insert into late_entries (college_id, hall_id, student_id, came_in_at, reason)
  values (a.college_id, a.hall_id, s, at_, nullif(trim(reason_), '')) returning id into id_;
  perform app.tell_student(s, 'Late entry recorded',
    'Came in at ' || to_char(at_ at time zone 'Asia/Kolkata', 'HH24:MI on DD Mon') || coalesce(': ' || nullif(trim(reason_), ''), ''), '/updates');
  return id_;
end $$;

-- Remove a mistaken entry: the hall office, on the day it was made.
create function app.delete_late_entry(e uuid) returns void
language plpgsql security definer set search_path = public as $$
declare l late_entries;
begin
  select * into l from late_entries where id = e for update;
  if l.id is null or not app.can_take_roll(l.college_id, l.hall_id) then raise exception 'Only the hall office can keep the late register' using errcode = '42501'; end if;
  if l.created_at < now() - interval '1 day' then raise exception 'Entries can be removed only on the day they were made' using errcode = 'check_violation'; end if;
  delete from late_entries where id = e;
end $$;

-- The parent page also shows late entries in the last 30 days.
create or replace function app.parent_view(t text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare l parent_links; st students;
begin
  select * into l from parent_links where token = t and revoked_at is null and expires_at > now();
  if l.id is null then return null; end if;
  select * into st from students where id = l.student_id and erased_at is null;
  if st.id is null then return null; end if;
  return jsonb_build_object(
    'college', (select name from colleges where id = st.college_id),
    'student', st.name,
    'expires_at', l.expires_at,
    'room', (select jsonb_build_object('hall', h.name, 'room', r.number, 'since', a.start_date) from allotments a join halls h on h.id = a.hall_id join rooms r on r.id = a.room_id
             where a.student_id = st.id and a.end_date is null),
    'due', (select coalesce(sum(b), 0) from (select greatest(sum(amount), 0) b from ledger where student_id = st.id group by month) x),
    'leaves', (select coalesce(jsonb_agg(jsonb_build_object('from', from_date, 'to', to_date, 'status', status, 'out', out_at, 'in', in_at) order by from_date desc), '[]')
               from leaves where student_id = st.id and to_date >= app.today() - 90 and status in ('approved', 'pending', 'awaiting_parent')),
    'absences', (select coalesce(jsonb_agg(r.on_date order by r.on_date desc), '[]') from roll_marks m join roll_calls r on r.id = m.roll_call_id
                 where m.student_id = st.id and m.status = 'absent' and r.on_date > app.today() - 30 and not app.on_leave_night(st.id, r.on_date)),
    'late', (select coalesce(jsonb_agg(came_in_at order by came_in_at desc), '[]') from late_entries where student_id = st.id and came_in_at > now() - interval '30 days'));
end $$;

revoke execute on function app.parent_view(text) from public, app_user;

grant execute on function app.record_late_entry(uuid, timestamptz, text), app.delete_late_entry(uuid) to app_user;
revoke execute on all functions in schema app from public;
