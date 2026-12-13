-- Tell an applicant up front when they cannot apply, instead of after they fill the form:
-- 'staff' if they work at the college, 'record' if the office already has a student record with
-- their email (they should open the invite the office sent, which links it to their account).
drop function app.application_form(text);
create function app.application_form(t text)
returns table (college_id uuid, college text, already_student boolean, application_id uuid, status text, decision_note text, blocked text)
-- plpgsql, not sql: the body names Better Auth's "user" table, which may not exist yet when migrations run.
language plpgsql stable security definer set search_path = public as $$
begin
  return query
  select c.id, c.name, exists (select 1 from students s where s.college_id = c.id and s.user_id = app.uid()),
         a.id, a.status, a.decision_note,
         case when exists (select 1 from memberships m where m.college_id = c.id and m.user_id = app.uid() and m.role <> 'student') then 'staff'
              when exists (select 1 from students s join "user" u on lower(u.email) = lower(s.email)
                           where s.college_id = c.id and s.user_id is null and u.id = app.uid()) then 'record' end
  from colleges c left join lateral (select * from applications a where a.college_id = c.id and a.user_id = app.uid() order by a.created_at desc limit 1) a on true
  where c.apply_token = t and app.uid() is not null;
end $$;
revoke execute on all functions in schema app from public;
grant execute on function app.application_form(text) to app_user;
