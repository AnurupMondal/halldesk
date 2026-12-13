-- Parcels and couriers received at the hall desk for a resident, until they collect them.
create table parcels (
  id uuid primary key default gen_random_uuid(),
  college_id uuid not null references colleges on delete cascade,
  hall_id uuid not null,
  student_id uuid not null references students on delete cascade,
  carrier text check (carrier is null or length(carrier) <= 60),
  note text check (note is null or length(note) <= 200),
  arrived_at timestamptz not null default now(),
  logged_by text not null default app.uid(),
  collected_at timestamptz,
  handed_by text
);
create index parcels_waiting on parcels (college_id, hall_id) where collected_at is null;

alter table parcels enable row level security;
create policy read on parcels for select using (app.runs_hall(college_id, hall_id) or student_id = app.my_student(college_id));
grant select on parcels to app_user;
create trigger module_guard before insert on parcels for each row execute function app.module_guard('hall_life');
create trigger audit after insert or update on parcels for each row execute function app.audit();

create function app.log_parcel(st uuid, carrier_ text, note_ text) returns uuid
language plpgsql security definer set search_path = public as $$
declare a allotments; c uuid; id_ uuid;
begin
  select college_id into c from students where id = st;
  select * into a from allotments where student_id = st and end_date is null;
  if a.id is null then raise exception 'That student has no room in a hall' using errcode = 'check_violation'; end if;
  if not app.runs_hall(c, a.hall_id) then raise exception 'Only this hall''s warden or clerk can log parcels' using errcode = '42501'; end if;
  insert into parcels (college_id, hall_id, student_id, carrier, note) values (c, a.hall_id, st, nullif(trim(carrier_), ''), nullif(trim(note_), '')) returning id into id_;
  return id_;
end $$;

create function app.hand_over_parcel(p uuid) returns void
language plpgsql security definer set search_path = public as $$
declare x parcels;
begin
  select * into x from parcels where id = p and collected_at is null;
  if x.id is null then raise exception 'That parcel was already handed over' using errcode = 'check_violation'; end if;
  if not app.runs_hall(x.college_id, x.hall_id) then raise exception 'Only this hall''s warden or clerk can hand over parcels' using errcode = '42501'; end if;
  update parcels set collected_at = now(), handed_by = app.uid() where id = p;
end $$;

-- Erasing a former student also clears what their parcels said.
create function app.forget_parcels() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.erased_at is not null and old.erased_at is null then
    update parcels set carrier = null, note = null where student_id = new.id;
  end if;
  return new;
end $$;
create trigger forget_parcels after update of erased_at on students
  for each row when (new.erased_at is not null and old.erased_at is null) execute function app.forget_parcels();

revoke execute on all functions in schema app from public;
grant execute on function app.log_parcel(uuid, text, text), app.hand_over_parcel(uuid) to app_user;
