-- The receipt register names the payer even after they have moved out of the hall, which the
-- students table's row-level security would hide from the hall office.
create function app.payer_name(p uuid) returns text
language sql stable security definer set search_path = public as $$
  select s.name from payments x join students s on s.id = x.student_id
  where x.id = p and (app.has_role(x.college_id, array['admin', 'controlling_warden'])
                      or app.has_hall_role(x.college_id, x.hall_id, array['hall_warden', 'hall_clerk']))
$$;
revoke execute on function app.payer_name(uuid) from public;
grant execute on function app.payer_name(uuid) to app_user;
