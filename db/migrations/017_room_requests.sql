-- Room change requests: a resident asks to move, saying what they want and why; the warden
-- approves or declines; once approved the hall office moves them with the usual allotment.
create table room_requests (
  id uuid primary key default gen_random_uuid(),
  college_id uuid not null references colleges,
  student_id uuid not null references students,
  hall_id uuid not null references halls,  -- the hall they live in when asking
  wants text not null check (length(trim(wants)) between 1 and 200),
  reason text not null check (length(trim(reason)) between 1 and 1000),
  status text not null default 'pending' check (status in ('pending', 'approved', 'declined', 'withdrawn', 'done')),
  decided_by text, decided_at timestamptz, note text,
  created_at timestamptz not null default now()
);
create unique index one_open_request on room_requests (student_id) where status in ('pending', 'approved');
create index on room_requests (college_id, status);
alter table room_requests enable row level security;
create policy read on room_requests for select
  using (app.can_manage_student(college_id, student_id) or exists (select 1 from students s where s.id = student_id and s.user_id = app.uid()));
grant select on room_requests to app_user;
create trigger audit after insert or update on room_requests for each row execute function app.audit();

create function app.request_room_change(c uuid, wants_ text, reason_ text) returns uuid
language plpgsql security definer set search_path = public as $$
declare st uuid; h uuid; id_ uuid;
begin
  st := app.my_student(c);
  if st is null then raise exception 'Only a student of this college can ask for a room change' using errcode = '42501'; end if;
  select a.hall_id into h from allotments a where a.student_id = st and a.end_date is null;
  if h is null then raise exception 'You need a room before you can ask to change it' using errcode = 'check_violation'; end if;
  if exists (select 1 from room_requests where student_id = st and status in ('pending', 'approved')) then
    raise exception 'You already have a request open' using errcode = 'check_violation';
  end if;
  insert into room_requests (college_id, student_id, hall_id, wants, reason) values (c, st, h, trim(wants_), trim(reason_)) returning id into id_;
  return id_;
end $$;

-- The hall warden of the student's hall, the controlling warden or the admin decide.
create function app.decide_room_request(r uuid, approve boolean, note_ text) returns void
language plpgsql security definer set search_path = public as $$
declare q room_requests;
begin
  select * into q from room_requests where id = r for update;
  if q.id is null then raise exception 'No such request'; end if;
  if not (app.has_role(q.college_id, array['admin', 'controlling_warden']) or app.has_hall_role(q.college_id, q.hall_id, array['hall_warden'])) then
    raise exception 'Only a warden can decide a room change' using errcode = '42501';
  end if;
  if q.status <> 'pending' then raise exception 'This request has already been decided' using errcode = 'check_violation'; end if;
  if not approve and coalesce(trim(note_), '') = '' then raise exception 'Say why it is declined' using errcode = 'check_violation'; end if;
  update room_requests set status = case when approve then 'approved' else 'declined' end,
         decided_by = app.uid(), decided_at = now(), note = nullif(trim(note_), '') where id = r;
end $$;

create function app.withdraw_room_request(r uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update room_requests set status = 'withdrawn'
  where id = r and status in ('pending', 'approved') and student_id = app.my_student(college_id);
  if not found then raise exception 'No open request of yours to withdraw' using errcode = 'check_violation'; end if;
end $$;

-- An approved request is done once the student is allotted a different room.
create function app.close_room_request() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update room_requests set status = 'done' where student_id = new.student_id and status = 'approved';
  return null;
end $$;
create trigger close_request after insert on allotments for each row execute function app.close_room_request();

revoke execute on function app.close_room_request() from public;
grant execute on function app.request_room_change(uuid, text, text), app.decide_room_request(uuid, boolean, text), app.withdraw_room_request(uuid) to app_user;
revoke execute on all functions in schema app from public;
