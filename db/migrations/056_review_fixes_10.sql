-- Fixes from the final four-angle review.

-- Audit rows no longer copy bill photos or the applications link secret; existing rows are cleaned.
create or replace function app.audit() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  row_ jsonb;
  details jsonb;
begin
  if tg_op = 'DELETE' then row_ := to_jsonb(old); else row_ := to_jsonb(new); end if;
  details := case when tg_op = 'UPDATE'
                  then jsonb_build_object('before', to_jsonb(old) - 'photo' - 'bill_photo' - 'token' - 'parent_token' - 'apply_token',
                                          'after', row_ - 'photo' - 'bill_photo' - 'token' - 'parent_token' - 'apply_token')
                  else row_ - 'photo' - 'bill_photo' - 'token' - 'parent_token' - 'apply_token' end;
  insert into audit_log (college_id, actor, via, action, entity, entity_id, details)
  values (case when tg_table_name = 'colleges' then (row_->>'id')::uuid else (row_->>'college_id')::uuid end,
          app.uid(), coalesce(nullif(current_setting('app.via', true), ''), 'system'),
          lower(tg_op), tg_table_name, row_->>'id', details);
  return null;
end $$;

do $$
begin
  perform set_config('app.redacting', 'yes', true);
  update audit_log set details = case when details ? 'before'
      then jsonb_set(jsonb_set(details, '{before}', (details->'before') - 'bill_photo' - 'apply_token'), '{after}', (details->'after') - 'bill_photo' - 'apply_token')
      else details - 'bill_photo' - 'apply_token' end
  where details ? 'bill_photo' or details ? 'apply_token' or details->'before' ? 'bill_photo' or details->'after' ? 'bill_photo'
     or details->'before' ? 'apply_token' or details->'after' ? 'apply_token';
  perform set_config('app.redacting', '', true);
end $$;

-- Residents see inspections made after their allotment row, so a move-in-day note about the
-- previous occupant stays hidden.
drop policy read on room_inspections;
create policy read on room_inspections for select using (
  app.runs_hall(college_id, hall_id)
  or app.has_role(college_id, array['controlling_warden'])
  or exists (select 1 from allotments a where a.room_id = room_inspections.room_id and a.end_date is null
             and a.student_id = app.my_student(room_inspections.college_id) and room_inspections.created_at >= a.created_at));

-- The controlling warden oversees parcels like upkeep and inspections.
drop policy read on parcels;
create policy read on parcels for select using (
  app.runs_hall(college_id, hall_id) or app.has_role(college_id, array['controlling_warden']) or student_id = app.my_student(college_id));

-- Tenders follow the mess module like the rest of the mess.
create trigger module_guard before insert on tenders for each row execute function app.module_guard('mess');
create trigger module_guard before insert on bids for each row execute function app.module_guard('mess');

-- Slots must start exactly on the slot grid (no fractional seconds); booking locks the facility and
-- the stay, so closing a facility or moving the student waits for it and then cancels it.
create or replace function app.book_facility(f uuid, d date, s time) returns uuid
language plpgsql security definer set search_path = public as $$
declare x facilities; st uuid; id_ uuid;
begin
  select * into x from facilities where id = f and active for share;
  if x.id is null then raise exception 'No such facility' using errcode = 'check_violation'; end if;
  st := app.my_student(x.college_id);
  perform 1 from allotments a where a.student_id = st and a.hall_id = x.hall_id and a.end_date is null for share;
  if st is null or not found then raise exception 'Only residents of this hall can book it' using errcode = '42501'; end if;
  if d is null or s is null or d < app.today() or d > app.today() + 7 then raise exception 'Book from today up to a week ahead' using errcode = 'check_violation'; end if;
  if s < x.opens or (s - x.opens) + make_interval(mins => x.slot_minutes) > (x.closes - x.opens)
     or extract(epoch from (s - x.opens)) % (x.slot_minutes * 60) <> 0 then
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

create or replace function app.add_facility(h uuid, name_ text, opens_ time, closes_ time, slot_ int) returns uuid
language plpgsql security definer set search_path = public as $$
declare c uuid; id_ uuid;
begin
  select college_id into c from halls where id = h;
  if c is null or not app.runs_hall(c, h) then raise exception 'Only this hall''s warden or clerk can add facilities' using errcode = '42501'; end if;
  if closes_ <= opens_ or closes_ - opens_ < make_interval(mins => slot_) then raise exception 'The hours must fit at least one slot' using errcode = 'check_violation'; end if;
  insert into facilities (college_id, hall_id, name, opens, closes, slot_minutes) values (c, h, trim(name_), opens_, closes_, slot_) returning id into id_;
  return id_;
end $$;

create or replace function app.hand_over_parcel(p uuid) returns void
language plpgsql security definer set search_path = public as $$
declare x parcels;
begin
  select * into x from parcels where id = p for update;
  if x.id is null then raise exception 'No such parcel' using errcode = 'check_violation'; end if;
  if not app.runs_hall(x.college_id, x.hall_id) then raise exception 'Only this hall''s warden or clerk can hand over parcels' using errcode = '42501'; end if;
  if x.collected_at is not null then raise exception 'That parcel was already handed over' using errcode = 'check_violation'; end if;
  update parcels set collected_at = now(), handed_by = app.uid() where id = p;
end $$;

-- Roster: a day after someone left can still be cleared; days before they joined or outside the
-- week are refused.
create or replace function app.set_roster(week_ date, rows_ jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare r jsonb; st staff; d date; sh text; n int := 0;
begin
  if week_ is null then raise exception 'Which week?' using errcode = 'check_violation'; end if;
  for r in select * from jsonb_array_elements(rows_) loop
    select * into st from staff where id = (r->>'staff')::uuid;
    if st.id is null or not app.runs_hall(st.college_id, st.hall_id) then raise exception 'Only this hall''s warden or clerk can set its roster' using errcode = '42501'; end if;
    d := (r->>'date')::date;
    if d is null or d < week_ or d > week_ + 6 then raise exception 'A day outside the week' using errcode = 'check_violation'; end if;
    sh := nullif(r->>'shift', '');
    if sh is not null and (d < st.joined_on or (st.left_on is not null and d > st.left_on)) then continue; end if;
    if sh is null then
      delete from duty_shifts where staff_id = st.id and on_date = d;
    else
      insert into duty_shifts (college_id, hall_id, staff_id, on_date, shift) values (st.college_id, st.hall_id, st.id, d, sh)
      on conflict (staff_id, on_date) do update set shift = excluded.shift, hall_id = excluded.hall_id, set_by = app.uid();
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;

-- Upkeep job names are unique per hall regardless of case; a missing date is a friendly error.
alter table upkeep_tasks drop constraint upkeep_tasks_hall_id_name_key;
create unique index upkeep_tasks_name on upkeep_tasks (hall_id, lower(name));
create or replace function app.log_upkeep(t uuid, on_ date, note_ text) returns void
language plpgsql security definer set search_path = public as $$
declare x upkeep_tasks;
begin
  select * into x from upkeep_tasks where id = t for update;
  if x.id is null or not app.runs_hall(x.college_id, x.hall_id) then raise exception 'Only this hall''s warden or clerk can record upkeep' using errcode = '42501'; end if;
  if on_ is null or on_ > app.today() or on_ < app.today() - 60 then raise exception 'Use a date in the last two months' using errcode = 'check_violation'; end if;
  insert into upkeep_log (college_id, task_id, done_on, note) values (x.college_id, t, on_, nullif(trim(note_), ''));
  update upkeep_tasks set last_done = greatest(coalesce(last_done, on_), on_) where id = t;
end $$;

revoke execute on all functions in schema app from public;
