-- Guest rooms, part of hall life: a student asks for a hall's guest room for a visiting parent
-- or relative; the hall office confirms or declines it, and marks the fee paid at the office.
-- Two confirmed stays in one room never overlap (checked under a lock on the room).
create table guest_rooms (
  id uuid primary key default gen_random_uuid(),
  college_id uuid not null references colleges,
  hall_id uuid not null references halls,
  name text not null check (length(trim(name)) between 1 and 60),
  nightly_rate numeric(10, 2) not null check (nightly_rate >= 0),
  active boolean not null default true,
  unique (hall_id, name)
);
create table guest_bookings (
  id uuid primary key default gen_random_uuid(),
  college_id uuid not null references colleges,
  hall_id uuid not null references halls,
  guest_room_id uuid not null references guest_rooms,
  student_id uuid not null references students,
  guest_name text not null check (length(trim(guest_name)) between 1 and 120),
  relation text not null check (length(trim(relation)) between 1 and 60),
  guest_phone text check (guest_phone ~ '^[0-9+() -]{6,20}$'),
  from_date date not null,
  to_date date not null check (to_date > from_date and to_date - from_date <= 7),  -- to_date is the day they leave
  fee numeric(10, 2) not null,
  status text not null default 'requested' check (status in ('requested', 'confirmed', 'declined', 'cancelled')),
  note text, decided_by text, decided_at timestamptz,
  paid_on date, paid_ref text,
  created_at timestamptz not null default now()
);
create index on guest_bookings (guest_room_id, from_date);
alter table guest_rooms enable row level security;
alter table guest_bookings enable row level security;

-- app.runs_hall (006): the admin, or the warden or clerk of that hall.
create policy read on guest_rooms for select using (app.is_member(college_id));
create policy write on guest_rooms for all using (app.runs_hall(college_id, hall_id)) with check (app.runs_hall(college_id, hall_id));
grant select, insert, update on guest_rooms to app_user;
create policy read on guest_bookings for select using (
  app.runs_hall(college_id, hall_id) or app.has_role(college_id, array['controlling_warden'])
  or exists (select 1 from students s where s.id = student_id and s.user_id = app.uid()));
grant select on guest_bookings to app_user;
create trigger module_guard before insert on guest_rooms for each row execute function app.module_guard('hall_life');
create trigger module_guard before insert on guest_bookings for each row execute function app.module_guard('hall_life');
create trigger audit after insert or update on guest_rooms for each row execute function app.audit();
create trigger audit after insert or update on guest_bookings for each row execute function app.audit();

create function app.request_guest_room(room uuid, guest text, rel text, phone text, from_ date, to_ date) returns uuid
language plpgsql security definer set search_path = public as $$
declare g guest_rooms; st uuid; id_ uuid;
begin
  select * into g from guest_rooms where id = room and active;
  if g.id is null then raise exception 'No such guest room' using errcode = 'check_violation'; end if;
  st := app.my_student(g.college_id);
  if st is null then raise exception 'Only a student of this college can ask for a guest room' using errcode = '42501'; end if;
  if from_ < app.today() then raise exception 'The stay cannot start in the past' using errcode = 'check_violation'; end if;
  if from_ > app.today() + 90 then raise exception 'Guest rooms can be asked for up to 90 days ahead' using errcode = 'check_violation'; end if;
  insert into guest_bookings (college_id, hall_id, guest_room_id, student_id, guest_name, relation, guest_phone, from_date, to_date, fee)
  values (g.college_id, g.hall_id, g.id, st, trim(guest), trim(rel), nullif(trim(phone), ''), from_, to_, g.nightly_rate * (to_ - from_))
  returning id into id_;
  return id_;
end $$;

create function app.decide_guest_booking(b uuid, confirm boolean, note_ text) returns void
language plpgsql security definer set search_path = public as $$
declare q guest_bookings;
begin
  select * into q from guest_bookings where id = b;
  if q.id is null or not app.runs_hall(q.college_id, q.hall_id) then raise exception 'Only the hall office can decide guest rooms' using errcode = '42501'; end if;
  perform 1 from guest_rooms where id = q.guest_room_id for update;  -- one decision per room at a time
  select * into q from guest_bookings where id = b;
  if q.status <> 'requested' then raise exception 'This request has already been decided' using errcode = 'check_violation'; end if;
  if confirm and exists (select 1 from guest_bookings o where o.guest_room_id = q.guest_room_id and o.status = 'confirmed'
                         and o.from_date < q.to_date and q.from_date < o.to_date) then
    raise exception 'The room is already taken for some of those nights' using errcode = 'check_violation';
  end if;
  if not confirm and coalesce(trim(note_), '') = '' then raise exception 'Say why it is declined' using errcode = 'check_violation'; end if;
  update guest_bookings set status = case when confirm then 'confirmed' else 'declined' end, note = nullif(trim(note_), ''),
         decided_by = app.uid(), decided_at = now() where id = b;
end $$;

create function app.cancel_guest_booking(b uuid) returns void
language plpgsql security definer set search_path = public as $$
declare q guest_bookings;
begin
  select * into q from guest_bookings where id = b for update;
  if q.id is null or not (app.runs_hall(q.college_id, q.hall_id) or q.student_id = app.my_student(q.college_id)) then
    raise exception 'No such booking of yours' using errcode = '42501';
  end if;
  if q.status not in ('requested', 'confirmed') then raise exception 'This booking is already closed' using errcode = 'check_violation'; end if;
  if q.paid_on is not null then raise exception 'The fee has been paid: ask the hall office to refund it first' using errcode = 'check_violation'; end if;
  update guest_bookings set status = 'cancelled' where id = b;
end $$;

create function app.mark_guest_paid(b uuid, ref text) returns void
language plpgsql security definer set search_path = public as $$
declare q guest_bookings;
begin
  select * into q from guest_bookings where id = b for update;
  if q.id is null or not app.runs_hall(q.college_id, q.hall_id) then raise exception 'Only the hall office can take the fee' using errcode = '42501'; end if;
  if q.status <> 'confirmed' then raise exception 'Only a confirmed booking can be paid' using errcode = 'check_violation'; end if;
  if q.paid_on is not null then raise exception 'Already paid' using errcode = 'check_violation'; end if;
  update guest_bookings set paid_on = app.today(), paid_ref = nullif(trim(ref), '') where id = b;
end $$;

create function app.updates_on_guest_booking() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status is distinct from old.status and new.status in ('confirmed', 'declined') then
    perform app.tell_student(new.student_id,
      case when new.status = 'confirmed' then 'Guest room confirmed' else 'Guest room not available' end,
      new.guest_name || ', ' || to_char(new.from_date, 'DD Mon') || ' to ' || to_char(new.to_date, 'DD Mon') || coalesce(': ' || new.note, ''), '/life/guests');
  end if;
  return null;
end $$;
create trigger updates after update on guest_bookings for each row execute function app.updates_on_guest_booking();

revoke execute on function app.updates_on_guest_booking() from public, app_user;
grant execute on function app.request_guest_room(uuid, text, text, text, date, date),
  app.decide_guest_booking(uuid, boolean, text), app.cancel_guest_booking(uuid), app.mark_guest_paid(uuid, text) to app_user;
revoke execute on all functions in schema app from public;
