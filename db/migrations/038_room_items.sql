-- What a room has in it (bed, table, chair, fan, keys), so the hall office can check it at
-- handover. The hall's warden or clerk (or the admin) keeps the list; the controlling warden
-- and the students living in the room can read it.
create table room_items (
  id uuid primary key default gen_random_uuid(),
  college_id uuid not null references colleges on delete cascade,
  room_id uuid not null references rooms on delete cascade,
  item text not null check (length(trim(item)) between 1 and 60),
  qty int not null default 1 check (qty between 1 and 50),
  note text check (note is null or length(note) <= 200),
  created_at timestamptz not null default now()
);
create index on room_items (room_id);

create function app.room_hall(r uuid) returns uuid
language sql stable security definer set search_path = public as $$ select hall_id from rooms where id = r $$;

alter table room_items enable row level security;
create policy read on room_items for select using (
  app.runs_hall(college_id, app.room_hall(room_id))
  or app.has_role(college_id, array['controlling_warden'])
  or exists (select 1 from allotments a where a.room_id = room_items.room_id and a.end_date is null and a.student_id = app.my_student(room_items.college_id)));
grant select on room_items to app_user;

create function app.add_room_item(r uuid, item_ text, qty_ int, note_ text) returns uuid
language plpgsql security definer set search_path = public as $$
declare x rooms; id_ uuid;
begin
  select * into x from rooms where id = r;
  if x.id is null or not app.runs_hall(x.college_id, x.hall_id) then
    raise exception 'Only this hall''s warden or clerk can change what is in a room' using errcode = '42501';
  end if;
  insert into room_items (college_id, room_id, item, qty, note)
  values (x.college_id, r, trim(item_), coalesce(qty_, 1), nullif(trim(note_), '')) returning id into id_;
  return id_;
end $$;

create function app.remove_room_item(id_ uuid) returns void
language plpgsql security definer set search_path = public as $$
declare x room_items;
begin
  select * into x from room_items where id = id_;
  if x.id is null or not app.runs_hall(x.college_id, app.room_hall(x.room_id)) then
    raise exception 'Only this hall''s warden or clerk can change what is in a room' using errcode = '42501';
  end if;
  delete from room_items where id = id_;
end $$;

create trigger audit after insert or update or delete on room_items for each row execute function app.audit();

revoke execute on all functions in schema app from public;
grant execute on function app.add_room_item(uuid, text, int, text), app.remove_room_item(uuid), app.room_hall(uuid) to app_user;
