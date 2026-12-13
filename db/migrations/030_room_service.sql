-- A room can be taken out of service (repairs, damp, a broken door) so it is not allotted while
-- it is down. Students already in it stay; only new allotments are refused.
alter table rooms add column out_reason text check (out_reason is null or length(trim(out_reason)) between 1 and 200),
                  add column out_since date;

create or replace function app.allotment_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  r rooms;
  taken int;
begin
  select * into r from rooms where id = new.room_id for update;  -- serialises allotments to one room
  if not found then raise exception 'Room not found'; end if;
  if (select college_id from students where id = new.student_id) is distinct from r.college_id then
    raise exception 'Student and room belong to different colleges';
  end if;
  if r.out_reason is not null then
    raise exception 'Room % is out of service: %', r.number, r.out_reason using errcode = 'check_violation';
  end if;
  new.college_id := r.college_id;
  new.hall_id := r.hall_id;
  select count(*) into taken from allotments where room_id = r.id and end_date is null;
  if taken >= (case r.type when 'twin' then 2 else 1 end) then
    raise exception 'Room % is full', r.number using errcode = 'check_violation';
  end if;
  return new;
end $$;

-- reason null puts the room back in service.
create function app.set_room_service(room uuid, reason text) returns void
language plpgsql security definer set search_path = public as $$
declare r rooms;
begin
  select * into r from rooms where id = room for update;
  if r.id is null or not app.runs_hall(r.college_id, r.hall_id) then raise exception 'Only the hall office can do that' using errcode = '42501'; end if;
  reason := nullif(trim(reason), '');
  update rooms set out_reason = reason, out_since = case when reason is null then null else coalesce(out_since, app.today()) end where id = room;
end $$;

grant execute on function app.set_room_service(uuid, text) to app_user;
revoke execute on all functions in schema app from public;
