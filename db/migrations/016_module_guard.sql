-- A switched-off module takes no new records, whichever way they come: a web form, an agent,
-- or anything else. Pages already hide switched-off modules; this is the database's own check.
create function app.module_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from colleges where id = new.college_id and tg_argv[0] = any(modules)) then
    raise exception 'The % module is switched off for this college', replace(tg_argv[0], '_', ' ') using errcode = 'check_violation';
  end if;
  return new;
end $$;

do $$
declare
  guard record;
begin
  for guard in select * from (values
    ('payments', 'charges'), ('payment_reversals', 'charges'), ('bill_runs', 'charges'),
    ('menus', 'mess'), ('skips', 'mess'), ('meal_ratings', 'mess'), ('scans', 'mess'), ('mess_bills', 'mess'), ('mess_extras', 'mess'),
    ('payouts', 'payouts'), ('leaves', 'leave'), ('complaints', 'complaints'), ('atrs', 'complaints'),
    ('staff', 'payroll'), ('staff_leave', 'payroll'), ('payroll_runs', 'payroll'),
    ('grants', 'grants'), ('grant_shares', 'grants'), ('expenses', 'grants'),
    ('notices', 'hall_life'), ('lost_found', 'hall_life'), ('visitors', 'hall_life'), ('elections', 'hall_life'), ('candidates', 'hall_life'),
    ('scorecard_shares', 'scorecard')
  ) as g(tbl, module)
  loop
    execute format('create trigger module_guard before insert on %I for each row execute function app.module_guard(%L)', guard.tbl, guard.module);
  end loop;
end $$;

revoke execute on function app.module_guard() from public;
