-- Fixes from the ninth review.
-- Erasing a student also redacts carrier and note from the audit rows of their parcels (the
-- forget trigger's own update writes one more such row, so redact after it).
-- A resident sees only inspections made since they moved into the room.
-- Parcels: the hall desk holding a parcel can name its student even after they move halls.
create or replace function app.forget_parcels() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update parcels set carrier = null, note = null where student_id = new.id and (carrier is not null or note is not null);
  perform set_config('app.redacting', 'yes', true);
  update audit_log set details = app.redact(details, array['carrier', 'note'])
  where college_id = new.college_id and entity = 'parcels'
    and new.id::text in (details->>'student_id', details->'before'->>'student_id', details->'after'->>'student_id');
  perform set_config('app.redacting', '', true);
  return null;
end $$;

drop policy read on room_inspections;
create policy read on room_inspections for select using (
  app.runs_hall(college_id, hall_id)
  or app.has_role(college_id, array['controlling_warden'])
  or exists (select 1 from allotments a where a.room_id = room_inspections.room_id and a.end_date is null
             and a.student_id = app.my_student(room_inspections.college_id) and room_inspections.on_date >= a.start_date));

-- The name of a parcel's student, for whoever may read the parcel (its hall's desk, or the student).
create function app.parcel_student(p uuid) returns text
language sql stable security definer set search_path = public as $$
  select s.name from parcels x join students s on s.id = x.student_id
  where x.id = p and (app.runs_hall(x.college_id, x.hall_id) or x.student_id = app.my_student(x.college_id))
$$;

create or replace function app.hand_over_parcel(p uuid) returns void
language plpgsql security definer set search_path = public as $$
declare x parcels;
begin
  select * into x from parcels where id = p;
  if x.id is null then raise exception 'No such parcel' using errcode = 'check_violation'; end if;
  if not app.runs_hall(x.college_id, x.hall_id) then raise exception 'Only this hall''s warden or clerk can hand over parcels' using errcode = '42501'; end if;
  if x.collected_at is not null then raise exception 'That parcel was already handed over' using errcode = 'check_violation'; end if;
  update parcels set collected_at = now(), handed_by = app.uid() where id = p;
end $$;

revoke execute on all functions in schema app from public;
grant execute on function app.parcel_student(uuid) to app_user;
