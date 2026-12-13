-- Room inspections on the warden's rounds: a 1-5 score for how the room is kept, and a note.
-- Hall staff record them; the controlling warden reads them; residents see their own room's.
create table room_inspections (
  id uuid primary key default gen_random_uuid(),
  college_id uuid not null references colleges on delete cascade,
  hall_id uuid not null,
  room_id uuid not null references rooms on delete cascade,
  on_date date not null default app.today(),
  score int not null check (score between 1 and 5),
  note text check (note is null or length(note) <= 300),
  inspected_by text not null default app.uid(),
  created_at timestamptz not null default now()
);
create index room_inspections_room on room_inspections (room_id, on_date desc);

alter table room_inspections enable row level security;
create policy read on room_inspections for select using (
  app.runs_hall(college_id, hall_id)
  or app.has_role(college_id, array['controlling_warden'])
  or exists (select 1 from allotments a where a.room_id = room_inspections.room_id and a.end_date is null and a.student_id = app.my_student(room_inspections.college_id)));
grant select on room_inspections to app_user;
create trigger audit after insert on room_inspections for each row execute function app.audit();

create function app.inspect_room(r uuid, score_ int, note_ text) returns uuid
language plpgsql security definer set search_path = public as $$
declare x rooms; id_ uuid;
begin
  select * into x from rooms where id = r;
  if x.id is null or not app.runs_hall(x.college_id, x.hall_id) then raise exception 'Only this hall''s warden or clerk can inspect its rooms' using errcode = '42501'; end if;
  insert into room_inspections (college_id, hall_id, room_id, score, note) values (x.college_id, x.hall_id, r, score_, nullif(trim(note_), '')) returning id into id_;
  return id_;
end $$;

revoke execute on all functions in schema app from public;
grant execute on function app.inspect_room(uuid, int, text) to app_user;
