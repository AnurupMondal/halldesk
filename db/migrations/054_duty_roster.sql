-- A weekly duty roster for hall staff: who works the morning, evening or night shift each day.
-- Hall wardens, clerks and the admin set it for their halls; college staff can read it.
create table duty_shifts (
  college_id uuid not null references colleges on delete cascade,
  hall_id uuid not null references halls on delete cascade,
  staff_id uuid not null references staff on delete cascade,
  on_date date not null,
  shift text not null check (shift in ('morning', 'evening', 'night')),
  set_by text not null default app.uid(),
  primary key (staff_id, on_date)
);
alter table duty_shifts enable row level security;
create policy read on duty_shifts for select using (app.is_staff_of(college_id));
grant select on duty_shifts to app_user;
create trigger module_guard before insert on duty_shifts for each row execute function app.module_guard('payroll');

-- Saves one week for the halls the caller runs: rows is [{staff, date, shift}] where an empty
-- shift clears the day. Every date must fall in the week starting week_.
create function app.set_roster(week_ date, rows_ jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare r jsonb; st staff; d date; sh text; n int := 0;
begin
  for r in select * from jsonb_array_elements(rows_) loop
    select * into st from staff where id = (r->>'staff')::uuid;
    if st.id is null or not app.runs_hall(st.college_id, st.hall_id) then raise exception 'Only this hall''s warden or clerk can set its roster' using errcode = '42501'; end if;
    d := (r->>'date')::date;
    if d < week_ or d > week_ + 6 then raise exception 'A day outside the week' using errcode = 'check_violation'; end if;
    if st.left_on is not null and d > st.left_on then continue; end if;
    sh := nullif(r->>'shift', '');
    if sh is null then
      delete from duty_shifts where staff_id = st.id and on_date = d;
    else
      insert into duty_shifts (college_id, hall_id, staff_id, on_date, shift) values (st.college_id, st.hall_id, st.id, d, sh)
      on conflict (staff_id, on_date) do update set shift = excluded.shift, set_by = app.uid();
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;

revoke execute on all functions in schema app from public;
grant execute on function app.set_roster(date, jsonb) to app_user;
