-- runs_hall(c, h) let a college admin act on any hall id, even another college's, because the
-- admin branch never checked that the hall is in c. Rows written that way (a guest room whose
-- college is one and hall another) would mix two colleges. Check it in the helper, and pin the
-- newer per-hall tables to their college's halls with a composite foreign key.
create or replace function app.runs_hall(c uuid, h uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from halls where id = h and college_id = c)
     and (app.has_role(c, array['admin']) or app.has_hall_role(c, h, array['hall_warden', 'hall_clerk']))
$$;

alter table halls add constraint halls_id_college unique (id, college_id);
alter table guest_rooms add constraint guest_rooms_hall_in_college foreign key (hall_id, college_id) references halls (id, college_id);
alter table guest_bookings add constraint guest_bookings_hall_in_college foreign key (hall_id, college_id) references halls (id, college_id);
alter table roll_calls add constraint roll_calls_hall_in_college foreign key (hall_id, college_id) references halls (id, college_id);
alter table room_requests add constraint room_requests_hall_in_college foreign key (hall_id, college_id) references halls (id, college_id);

revoke execute on all functions in schema app from public;
