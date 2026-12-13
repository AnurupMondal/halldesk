-- An extra added while its month's mess bill is being finalised could land on the month
-- just posted and never be billed. Finalising and adding an extra now take the same lock
-- on the mess, and an extra re-picks its bill month once it holds it.

create function app.lock_mess(ms uuid) returns void
language sql security definer set search_path = public as $$
  select null::void from messes where id = ms for update
$$;

create function app.extra_bill_month() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform app.lock_mess(new.mess_id);
  new.bill_month := app.open_bill_month(new.mess_id, new.bill_month);
  return new;
end $$;
create trigger bill_month before insert on mess_extras for each row execute function app.extra_bill_month();

alter function app.finalise_mess_bill(uuid, date, jsonb) rename to finalise_mess_bill_unlocked;
create function app.finalise_mess_bill(ms uuid, m date, lines jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
begin
  perform app.lock_mess(ms);
  return app.finalise_mess_bill_unlocked(ms, m, lines);
end $$;

-- The admin may not make themselves a warden: staff complaints go to wardens and never to
-- the admin, so that has to be someone else's grant (or set up by another admin).
drop policy admin_write on memberships;
create policy admin_write on memberships for all using (app.has_role(college_id, array['admin']))
  with check (app.has_role(college_id, array['admin'])
              and not (user_id = app.uid() and role in ('hall_warden', 'controlling_warden')));
drop policy write on invites;
create policy write on invites for insert
  with check ((app.has_role(college_id, array['admin'])
               and not (role in ('hall_warden', 'controlling_warden')
                        and lower(email) = (select lower(m.email) from memberships m where m.user_id = app.uid() and m.college_id = invites.college_id limit 1)))
              or (role = 'student' and app.has_role(college_id, array['hall_clerk'])));

grant execute on function app.finalise_mess_bill(uuid, date, jsonb) to app_user;
revoke execute on function app.finalise_mess_bill_unlocked(uuid, date, jsonb), app.lock_mess(uuid) from app_user;
