-- Fixes from the eighth review.
-- book_facility: a slot's end is checked as an interval from opening, so 23:00 + 60 minutes no
-- longer wraps to 00:00 and passes a 22:00 closing. Past bookings cannot be cancelled.
-- Leaving a hall (no room left there) cancels the student's future facility bookings in it.
-- close_facility leaves bookings that have already started alone.
-- app.has_room lets hall staff check whether a student already has a room in any hall (bulk
-- allotment skips them), without seeing where.
create or replace function app.book_facility(f uuid, d date, s time) returns uuid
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
  if s < x.opens or (s - x.opens) + make_interval(mins => x.slot_minutes) > (x.closes - x.opens)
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

create or replace function app.cancel_facility_booking(b uuid) returns void
language plpgsql security definer set search_path = public as $$
declare x facility_bookings; f facilities;
begin
  select * into x from facility_bookings where id = b and cancelled_at is null;
  if x.id is null then raise exception 'No such booking' using errcode = 'check_violation'; end if;
  select * into f from facilities where id = x.facility_id;
  if x.student_id is distinct from app.my_student(x.college_id) and not app.runs_hall(f.college_id, f.hall_id) then
    raise exception 'Only the student who booked, or the hall office, can cancel this' using errcode = '42501';
  end if;
  if (x.on_date + x.starts) < (now() at time zone 'Asia/Kolkata') then raise exception 'That slot has already started' using errcode = 'check_violation'; end if;
  update facility_bookings set cancelled_at = now() where id = b;
end $$;

create or replace function app.close_facility(f uuid) returns void
language plpgsql security definer set search_path = public as $$
declare x facilities;
begin
  select * into x from facilities where id = f;
  if x.id is null or not app.runs_hall(x.college_id, x.hall_id) then raise exception 'Only this hall''s warden or clerk can change its facilities' using errcode = '42501'; end if;
  update facilities set active = false where id = f;
  update facility_bookings set cancelled_at = now()
  where facility_id = f and cancelled_at is null and (on_date + starts) > (now() at time zone 'Asia/Kolkata');
end $$;

create function app.cancel_bookings_on_move() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.end_date is not null and not exists (select 1 from allotments where student_id = new.student_id and hall_id = new.hall_id and end_date is null) then
    update facility_bookings b set cancelled_at = now()
    from facilities f
    where f.id = b.facility_id and f.hall_id = new.hall_id and b.student_id = new.student_id
      and b.cancelled_at is null and (b.on_date + b.starts) > (now() at time zone 'Asia/Kolkata');
  end if;
  return null;
end $$;
create constraint trigger cancel_bookings_on_move after update of end_date on allotments
  deferrable initially deferred for each row execute function app.cancel_bookings_on_move();

create function app.has_room(st uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from students s join allotments a on a.student_id = s.id and a.end_date is null
                 where s.id = st and app.has_role(s.college_id, array['admin', 'hall_warden', 'hall_clerk']))
$$;

revoke execute on all functions in schema app from public;
grant execute on function app.has_room(uuid) to app_user;
