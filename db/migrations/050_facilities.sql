-- Hall facilities students book by the slot: common room, badminton court, music room.
-- Hall staff list each facility with its hours and slot length. A resident of that hall books
-- up to a week ahead, one slot a day per facility. Other students see a slot as taken, not who
-- took it; hall staff see names.
create table facilities (
  id uuid primary key default gen_random_uuid(),
  college_id uuid not null,
  hall_id uuid not null,
  name text not null check (length(trim(name)) between 1 and 60),
  opens time not null,
  closes time not null,
  slot_minutes int not null default 60 check (slot_minutes between 15 and 240),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  foreign key (hall_id, college_id) references halls (id, college_id) on delete cascade,
  check (closes > opens)
);
create unique index facilities_name on facilities (hall_id, lower(name)) where active;

create table facility_bookings (
  id uuid primary key default gen_random_uuid(),
  college_id uuid not null references colleges on delete cascade,
  facility_id uuid not null references facilities on delete cascade,
  student_id uuid not null references students on delete cascade,
  on_date date not null,
  starts time not null,
  created_at timestamptz not null default now(),
  cancelled_at timestamptz
);
create unique index facility_slot_taken on facility_bookings (facility_id, on_date, starts) where cancelled_at is null;
create unique index facility_one_a_day on facility_bookings (facility_id, on_date, student_id) where cancelled_at is null;

alter table facilities enable row level security;
alter table facility_bookings enable row level security;
create policy read on facilities for select using (app.is_member(college_id));
create policy read on facility_bookings for select using (
  student_id = app.my_student(college_id)
  or exists (select 1 from facilities f where f.id = facility_id and app.runs_hall(f.college_id, f.hall_id))
  or app.has_role(college_id, array['controlling_warden']));
grant select on facilities, facility_bookings to app_user;

create trigger module_guard before insert on facilities for each row execute function app.module_guard('hall_life');
create trigger module_guard before insert on facility_bookings for each row execute function app.module_guard('hall_life');
create trigger audit after insert or update on facilities for each row execute function app.audit();

create function app.add_facility(h uuid, name_ text, opens_ time, closes_ time, slot_ int) returns uuid
language plpgsql security definer set search_path = public as $$
declare c uuid; id_ uuid;
begin
  select college_id into c from halls where id = h;
  if c is null or not app.runs_hall(c, h) then raise exception 'Only this hall''s warden or clerk can add facilities' using errcode = '42501'; end if;
  insert into facilities (college_id, hall_id, name, opens, closes, slot_minutes) values (c, h, trim(name_), opens_, closes_, slot_) returning id into id_;
  return id_;
end $$;

create function app.close_facility(f uuid) returns void
language plpgsql security definer set search_path = public as $$
declare x facilities;
begin
  select * into x from facilities where id = f;
  if x.id is null or not app.runs_hall(x.college_id, x.hall_id) then raise exception 'Only this hall''s warden or clerk can change its facilities' using errcode = '42501'; end if;
  update facilities set active = false where id = f;
  update facility_bookings set cancelled_at = now() where facility_id = f and cancelled_at is null and on_date >= app.today();
end $$;

-- The slots of a facility on a day: when each starts, whether it is taken, and whether by me.
create function app.facility_slots(f uuid, d date) returns table (starts time, taken boolean, mine boolean, booking_id uuid)
language plpgsql stable security definer set search_path = public as $$
declare x facilities; me uuid;
begin
  select * into x from facilities where id = f and active;
  if x.id is null or not app.is_member(x.college_id) then return; end if;
  me := app.my_student(x.college_id);
  return query
    select s.t::time, b.id is not null, b.student_id is not distinct from me and me is not null,
           case when b.student_id = me then b.id end
    from generate_series(d + x.opens, d + x.closes - make_interval(mins => x.slot_minutes), make_interval(mins => x.slot_minutes)) s(t)
    left join facility_bookings b on b.facility_id = f and b.on_date = d and b.starts = s.t::time and b.cancelled_at is null
    order by 1;
end $$;

create function app.book_facility(f uuid, d date, s time) returns uuid
language plpgsql security definer set search_path = public as $$
declare x facilities; st uuid; id_ uuid;
begin
  select * into x from facilities where id = f and active;
  if x.id is null then raise exception 'No such facility' using errcode = 'check_violation'; end if;
  st := app.my_student(x.college_id);
  if st is null or not exists (select 1 from allotments a where a.student_id = st and a.hall_id = x.hall_id and a.end_date is null) then
    raise exception 'Only residents of this hall can book it' using errcode = '42501';
  end if;
  if d < app.today() or d > app.today() + 7 then raise exception 'Book from today up to a week ahead' using errcode = 'check_violation'; end if;
  if s < x.opens or s + make_interval(mins => x.slot_minutes) > x.closes
     or extract(epoch from (s - x.opens))::int % (x.slot_minutes * 60) <> 0 then
    raise exception 'That is not one of the slots' using errcode = 'check_violation';
  end if;
  if (d + s) < (now() at time zone 'Asia/Kolkata') then raise exception 'That slot has already started' using errcode = 'check_violation'; end if;
  begin
    insert into facility_bookings (college_id, facility_id, student_id, on_date, starts) values (x.college_id, f, st, d, s) returning id into id_;
  exception when unique_violation then
    raise exception 'That slot is taken, or you already have a slot here that day' using errcode = 'check_violation';
  end;
  return id_;
end $$;

create function app.cancel_facility_booking(b uuid) returns void
language plpgsql security definer set search_path = public as $$
declare x facility_bookings; f facilities;
begin
  select * into x from facility_bookings where id = b and cancelled_at is null;
  if x.id is null then raise exception 'No such booking' using errcode = 'check_violation'; end if;
  select * into f from facilities where id = x.facility_id;
  if x.student_id is distinct from app.my_student(x.college_id) and not app.runs_hall(f.college_id, f.hall_id) then
    raise exception 'Only the student who booked, or the hall office, can cancel this' using errcode = '42501';
  end if;
  update facility_bookings set cancelled_at = now() where id = b;
end $$;

revoke execute on all functions in schema app from public;
grant execute on function app.add_facility(uuid, text, time, time, int), app.close_facility(uuid), app.facility_slots(uuid, date),
  app.book_facility(uuid, date, time), app.cancel_facility_booking(uuid) to app_user;
