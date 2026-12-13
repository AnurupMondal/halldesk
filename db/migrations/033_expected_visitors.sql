-- A student can tell the gate whom to expect: name, phone, day. The hall office sees today's list
-- and signs them in with one click, which writes the ordinary visitor log entry.
create table expected_visits (
  id uuid primary key default gen_random_uuid(),
  college_id uuid not null references colleges,
  hall_id uuid not null,
  student_id uuid not null references students,
  name text not null check (length(trim(name)) between 1 and 120),
  phone text check (phone is null or phone ~ '^[0-9+() -]{6,20}$'),
  on_date date not null,
  note text check (note is null or length(note) <= 200),
  visit_id uuid references visitors,
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (hall_id, college_id) references halls (id, college_id)
);
create index on expected_visits (hall_id, on_date);
alter table expected_visits enable row level security;
create policy read on expected_visits for select using (
  app.runs_hall(college_id, hall_id) or student_id = app.my_student(college_id));
grant select on expected_visits to app_user;
create trigger module_guard before insert on expected_visits for each row execute function app.module_guard('hall_life');

create function app.expect_visitor(c uuid, name_ text, phone_ text, on_ date, note_ text) returns uuid
language plpgsql security definer set search_path = public as $$
declare me uuid := app.my_student(c); h uuid; id_ uuid;
begin
  if me is null then raise exception 'Only a resident can tell the gate to expect someone' using errcode = '42501'; end if;
  select hall_id into h from allotments where student_id = me and end_date is null;
  if h is null then raise exception 'You have no room in a hall' using errcode = 'check_violation'; end if;
  if on_ < app.today() or on_ > app.today() + 14 then raise exception 'Choose a day from today to two weeks ahead' using errcode = 'check_violation'; end if;
  if (select count(*) from expected_visits where student_id = me and on_date = on_ and cancelled_at is null) >= 5 then
    raise exception 'At most five visitors a day' using errcode = 'check_violation';
  end if;
  insert into expected_visits (college_id, hall_id, student_id, name, phone, on_date, note)
  values (c, h, me, trim(name_), nullif(trim(phone_), ''), on_, nullif(trim(note_), '')) returning id into id_;
  return id_;
end $$;

create function app.cancel_expected_visit(e uuid) returns void
language plpgsql security definer set search_path = public as $$
declare x expected_visits;
begin
  select * into x from expected_visits where id = e for update;
  if x.id is null or x.student_id is distinct from app.my_student(x.college_id) then raise exception 'No such visitor of yours' using errcode = '42501'; end if;
  if x.visit_id is not null then raise exception 'They have already arrived' using errcode = 'check_violation'; end if;
  update expected_visits set cancelled_at = now() where id = e and cancelled_at is null;
end $$;

-- The gate signs an expected visitor in: writes the visitor log entry and links it.
create function app.arrive_expected_visit(e uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare x expected_visits; v uuid;
begin
  select * into x from expected_visits where id = e for update;
  if x.id is null or not app.runs_hall(x.college_id, x.hall_id) then raise exception 'Only the hall office can sign visitors in' using errcode = '42501'; end if;
  if x.cancelled_at is not null then raise exception 'The student cancelled this visit' using errcode = 'check_violation'; end if;
  if x.visit_id is not null then raise exception 'Already signed in' using errcode = 'check_violation'; end if;
  if x.on_date <> app.today() then raise exception 'This visitor is expected on another day' using errcode = 'check_violation'; end if;
  insert into visitors (college_id, hall_id, name, phone, student_id, purpose, recorded_by)
  values (x.college_id, x.hall_id, x.name, x.phone, x.student_id, coalesce(x.note, 'Expected visitor'), app.uid()) returning id into v;
  update expected_visits set visit_id = v where id = e;
  return v;
end $$;

-- Erasing a student removes whom they said to expect (arrivals are erased with the visitor log).
create function app.forget_expected_visits() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from expected_visits where student_id = new.id;
  return null;
end $$;
create trigger forget_expected_visits after update of erased_at on students
  for each row when (new.erased_at is not null and old.erased_at is null) execute function app.forget_expected_visits();

grant execute on function app.expect_visitor(uuid, text, text, date, text), app.cancel_expected_visit(uuid), app.arrive_expected_visit(uuid) to app_user;
revoke execute on all functions in schema app from public;
