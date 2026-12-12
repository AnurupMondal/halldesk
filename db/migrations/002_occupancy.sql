-- Bed counts are not private, so any member may see how full every room is,
-- even when they cannot see who is in it.
create function app.room_taken(r uuid) returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from allotments a
  where a.room_id = r and a.end_date is null and app.is_member(a.college_id)
$$;
grant execute on function app.room_taken(uuid) to app_user;
