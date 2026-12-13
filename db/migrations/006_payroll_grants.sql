-- Piece 5: staff and payroll, grants and expenses, and the statements of accounts.
-- Money rows only grow; payroll needs two people; grant shares are set by the
-- controlling warden alone and every change is in the audit log.

create function app.is_staff_of(c uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select app.has_role(c, array['admin', 'controlling_warden', 'hall_warden', 'hall_clerk'])
$$;

-- Hall office of h, or the admin.
create function app.runs_hall(c uuid, h uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select app.has_role(c, array['admin']) or app.has_hall_role(c, h, array['hall_warden', 'hall_clerk'])
$$;

-- Financial year bounds from its label ('2026-27', or '2026' when it runs January to December).
create function app.fy_start(c uuid, fy text) returns date
language sql stable security definer set search_path = public as $$
  select make_date(left(fy, 4)::int, fy_start_month, 1) from colleges where id = c
$$;

-- Staff ------------------------------------------------------------------------------

create table staff (
  id uuid primary key default gen_random_uuid(),
  college_id uuid not null references colleges,
  hall_id uuid not null references halls,
  name text not null check (length(trim(name)) > 0),
  job text not null check (length(trim(job)) > 0),
  daily_pay numeric(10,2) not null check (daily_pay >= 0),
  joined_on date not null default app.today(),
  left_on date check (left_on >= joined_on),
  created_at timestamptz not null default now()
);

create table staff_leave (
  staff_id uuid not null references staff,
  college_id uuid not null references colleges,
  day date not null,
  recorded_by text not null default app.uid(),
  created_at timestamptz not null default now(),
  primary key (staff_id, day)
);

-- Payroll: one consolidated run per college per month --------------------------------

create table payroll_runs (
  id uuid primary key default gen_random_uuid(),
  college_id uuid not null references colleges,
  month date not null check (month = date_trunc('month', month)::date),
  total numeric(12,2) not null,
  prepared_by text not null default app.uid(),
  prepared_at timestamptz not null default now(),
  approved_by text, approved_at timestamptz,
  discarded_by text, discarded_at timestamptz, discard_reason text,
  check (approved_by is distinct from prepared_by),  -- two people: whoever prepared cannot approve
  check (approved_at is null or discarded_at is null)
);
create unique index one_payroll on payroll_runs (college_id, month) where discarded_at is null;

create table payroll_lines (
  run_id uuid not null references payroll_runs,
  staff_id uuid not null references staff,
  college_id uuid not null references colleges,
  hall_id uuid not null references halls,
  name text not null, job text not null,
  daily_pay numeric(10,2) not null,
  days int not null, leave_days int not null, worked int not null,
  amount numeric(12,2) not null,
  primary key (run_id, staff_id)
);
create trigger append_only before update or delete on payroll_lines for each row execute function app.money_is_append_only();

-- Days employed in the month, less leave days recorded; all leave is unpaid.
create function app.payroll_preview(c uuid, m date)
returns table (staff_id uuid, hall_id uuid, name text, job text, daily_pay numeric, days int, leave_days int, worked int, amount numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  if not app.is_staff_of(c) then raise exception 'Only hall staff can see the payroll' using errcode = '42501'; end if;
  return query
  with b as (select m as s, (m + interval '1 month')::date as e),
  x as (
    select st.id, st.hall_id, st.name, st.job, st.daily_pay,
           (least(coalesce(st.left_on + 1, b.e), b.e) - greatest(st.joined_on, b.s))::int as d,
           (select count(*)::int from staff_leave l where l.staff_id = st.id and l.day >= greatest(st.joined_on, b.s)
              and l.day < least(coalesce(st.left_on + 1, b.e), b.e)) as lv
    from staff st, b
    where st.college_id = c and st.joined_on < b.e and (st.left_on is null or st.left_on >= b.s)
  )
  select x.id, x.hall_id, x.name, x.job, x.daily_pay, x.d, x.lv, greatest(x.d - x.lv, 0), round(x.daily_pay * greatest(x.d - x.lv, 0), 2)
  from x where x.d > 0
  order by (select h.name from halls h where h.id = x.hall_id), x.name;
end $$;

create function app.prepare_payroll(c uuid, m date) returns uuid
language plpgsql security definer set search_path = public as $$
declare run uuid;
begin
  if not app.has_role(c, array['admin', 'hall_clerk']) then
    raise exception 'Only a hall clerk or the college admin can prepare the payroll' using errcode = '42501';
  end if;
  if m <> date_trunc('month', m)::date then raise exception 'Give the first day of the month' using errcode = 'check_violation'; end if;
  if m >= date_trunc('month', app.today())::date then raise exception 'Payroll is prepared after the month ends' using errcode = 'check_violation'; end if;
  insert into payroll_runs (college_id, month, total) values (c, m, 0) returning id into run;
  insert into payroll_lines (run_id, staff_id, college_id, hall_id, name, job, daily_pay, days, leave_days, worked, amount)
    select run, p.staff_id, c, p.hall_id, p.name, p.job, p.daily_pay, p.days, p.leave_days, p.worked, p.amount from app.payroll_preview(c, m) p;
  update payroll_runs set total = coalesce((select sum(amount) from payroll_lines where run_id = run), 0) where id = run;
  return run;
end $$;

create function app.approve_payroll(run uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r payroll_runs;
begin
  select * into r from payroll_runs where id = run for update;
  if r.id is null then raise exception 'No such payroll'; end if;
  if not app.has_role(r.college_id, array['controlling_warden', 'hall_warden']) then
    raise exception 'Only a warden can approve the payroll' using errcode = '42501';
  end if;
  if r.discarded_at is not null then raise exception 'This payroll was discarded' using errcode = 'check_violation'; end if;
  if r.approved_at is not null then raise exception 'Already approved' using errcode = 'check_violation'; end if;
  if r.prepared_by = app.uid() then
    raise exception 'You prepared this payroll, so another warden or the controlling warden must approve it' using errcode = 'check_violation';
  end if;
  update payroll_runs set approved_by = app.uid(), approved_at = now() where id = run;
end $$;

-- A prepared payroll found wrong before approval is set aside, not deleted.
create function app.discard_payroll(run uuid, why text) returns void
language plpgsql security definer set search_path = public as $$
declare r payroll_runs;
begin
  select * into r from payroll_runs where id = run for update;
  if r.id is null then raise exception 'No such payroll'; end if;
  if not app.has_role(r.college_id, array['admin', 'controlling_warden', 'hall_clerk']) then
    raise exception 'Only the clerk, the controlling warden or the admin can discard a payroll' using errcode = '42501';
  end if;
  if r.approved_at is not null then raise exception 'An approved payroll cannot be discarded' using errcode = 'check_violation'; end if;
  if r.discarded_at is not null then raise exception 'Already discarded' using errcode = 'check_violation'; end if;
  if coalesce(trim(why), '') = '' then raise exception 'Give a reason' using errcode = 'check_violation'; end if;
  update payroll_runs set discarded_by = app.uid(), discarded_at = now(), discard_reason = trim(why) where id = run;
end $$;

-- Grants -------------------------------------------------------------------------------

create table grants (
  id uuid primary key default gen_random_uuid(),
  college_id uuid not null references colleges,
  fy text not null,
  amount numeric(14,2) not null check (amount <> 0),
  received_on date not null,
  note text,
  recorded_by text not null default app.uid(),
  created_at timestamptz not null default now(),
  check (amount > 0 or length(trim(note)) > 0)  -- a correction (negative) needs a note
);
create trigger append_only before update or delete on grants for each row execute function app.money_is_append_only();

create table grant_shares (
  college_id uuid not null references colleges,
  fy text not null,
  hall_id uuid not null references halls,
  amount numeric(14,2) not null check (amount >= 0),
  set_by text not null default app.uid(),
  set_at timestamptz not null default now(),
  primary key (college_id, fy, hall_id)
);

create function app.record_grant(c uuid, amt numeric, received date, note_ text) returns uuid
language plpgsql security definer set search_path = public as $$
declare id_ uuid;
begin
  if not app.has_role(c, array['controlling_warden']) then raise exception 'Only the controlling warden records the grant' using errcode = '42501'; end if;
  if amt is null or amt = 0 then raise exception 'Enter the amount received' using errcode = 'check_violation'; end if;
  if amt < 0 and coalesce(trim(note_), '') = '' then raise exception 'A correction needs a note' using errcode = 'check_violation'; end if;
  if received is null or received > app.today() then raise exception 'The date received cannot be in the future' using errcode = 'check_violation'; end if;
  insert into grants (college_id, fy, amount, received_on, note) values (c, app.fy(c, received), amt, received, nullif(trim(note_), ''))
  returning id into id_;
  return id_;
end $$;

create function app.set_share(c uuid, fy_ text, h uuid, amt numeric) returns void
language plpgsql security definer set search_path = public as $$
declare got numeric; given numeric;
begin
  if not app.has_role(c, array['controlling_warden']) then raise exception 'Only the controlling warden distributes the grant' using errcode = '42501'; end if;
  if not exists (select 1 from halls where id = h and college_id = c) then raise exception 'No such hall'; end if;
  if amt is null or amt < 0 then raise exception 'A share is zero or more' using errcode = 'check_violation'; end if;
  select coalesce(sum(amount), 0) into got from grants where college_id = c and fy = fy_;
  select coalesce(sum(amount), 0) into given from grant_shares where college_id = c and fy = fy_ and hall_id <> h;
  if given + amt > got then
    raise exception 'Shares would add up to ₹% but only ₹% of grant is recorded for %', given + amt, got, fy_ using errcode = 'check_violation';
  end if;
  insert into grant_shares (college_id, fy, hall_id, amount) values (c, fy_, h, amt)
  on conflict (college_id, fy, hall_id) do update set amount = excluded.amount, set_by = app.uid(), set_at = now();
end $$;

-- Expenses -----------------------------------------------------------------------------

create table expenses (
  id uuid primary key default gen_random_uuid(),
  college_id uuid not null references colleges,
  hall_id uuid not null references halls,
  fy text not null,
  spent_on date not null,
  category text not null check (category in ('repair', 'newspaper', 'magazine', 'supplies', 'electricity', 'other')),
  amount numeric(12,2) not null check (amount <> 0),
  description text not null check (length(trim(description)) > 0),
  bill_photo bytea check (octet_length(bill_photo) <= 2097152),
  bill_type text,
  reverses uuid unique references expenses,
  reason text,
  recorded_by text not null default app.uid(),
  created_at timestamptz not null default now(),
  check ((reverses is null) = (amount > 0)),
  check (reverses is null or length(trim(reason)) > 0)
);
create index on expenses (college_id, fy, hall_id);
create trigger append_only before update or delete on expenses for each row execute function app.money_is_append_only();

create function app.record_expense(h uuid, spent date, cat text, amt numeric, descr text, photo bytea, photo_type text) returns uuid
language plpgsql security definer set search_path = public as $$
declare c uuid; id_ uuid;
begin
  select college_id into c from halls where id = h;
  if c is null then raise exception 'No such hall'; end if;
  if not app.runs_hall(c, h) then raise exception 'Only the hall warden, the hall clerk or the admin can record this hall''s spending' using errcode = '42501'; end if;
  if amt is null or amt <= 0 or amt <> round(amt, 2) then raise exception 'Enter an amount in rupees and paise' using errcode = 'check_violation'; end if;
  if spent is null or spent > app.today() then raise exception 'The date spent cannot be in the future' using errcode = 'check_violation'; end if;
  if coalesce(trim(descr), '') = '' then raise exception 'Say what it was for' using errcode = 'check_violation'; end if;
  if photo is not null and photo_type not in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf') then
    raise exception 'The bill must be a photo or a PDF' using errcode = 'check_violation';
  end if;
  insert into expenses (college_id, hall_id, fy, spent_on, category, amount, description, bill_photo, bill_type)
  values (c, h, app.fy(c, spent), spent, cat, amt, trim(descr), photo, case when photo is not null then photo_type end)
  returning id into id_;
  return id_;
end $$;

create function app.reverse_expense(id_ uuid, why text) returns void
language plpgsql security definer set search_path = public as $$
declare e expenses;
begin
  select * into e from expenses where id = id_;
  if e.id is null or e.reverses is not null then raise exception 'No such expense'; end if;
  if not (app.has_role(e.college_id, array['admin', 'controlling_warden']) or app.has_hall_role(e.college_id, e.hall_id, array['hall_warden'])) then
    raise exception 'Only the hall warden can reverse an expense' using errcode = '42501';
  end if;
  if exists (select 1 from expenses where reverses = id_) then raise exception 'Already reversed' using errcode = 'check_violation'; end if;
  if coalesce(trim(why), '') = '' then raise exception 'Give a reason' using errcode = 'check_violation'; end if;
  insert into expenses (college_id, hall_id, fy, spent_on, category, amount, description, reverses, reason)
  values (e.college_id, e.hall_id, e.fy, app.today(), e.category, -e.amount, e.description, e.id, trim(why));
end $$;

-- Statement of accounts for one hall and financial year -----------------------------------

create function app.hall_statement(h uuid, fy_ text)
returns table (rent_amenity numeric, mess numeric, grant_share numeric, paid_to_mess numeric, salaries numeric, expenses numeric)
language plpgsql stable security definer set search_path = public as $$
declare c uuid; s date; e date;
begin
  select college_id into c from halls where id = h;
  if c is null then raise exception 'No such hall'; end if;
  if not (app.has_role(c, array['admin', 'controlling_warden']) or app.has_hall_role(c, h, array['hall_warden', 'hall_clerk'])) then
    raise exception 'Only this hall''s staff can see its accounts' using errcode = '42501';
  end if;
  s := app.fy_start(c, fy_); e := (s + interval '1 year')::date;
  return query
  with paid as (  -- money received from this hall's students in the year, net of reversals
    select l.component, l.mess_id, date_trunc('month', p.received_on)::date as m, -l.amount as amt
    from ledger l join payments p on p.id = l.payment_id
    where l.hall_id = h and p.received_on >= s and p.received_on < e
  )
  select
    coalesce((select sum(amt) from paid where component in ('rent', 'amenity')), 0),
    coalesce((select sum(amt) from paid where component = 'mess'), 0),
    coalesce((select g.amount from grant_shares g where g.college_id = c and g.fy = fy_ and g.hall_id = h), 0),
    coalesce((select sum(amt) from paid where component = 'mess' and exists (
      select 1 from payouts o where o.mess_id = paid.mess_id and o.month = paid.m and o.approved_at is not null)), 0),
    coalesce((select sum(pl.amount) from payroll_lines pl join payroll_runs r on r.id = pl.run_id
              where pl.hall_id = h and r.approved_at is not null and r.month >= s and r.month < e), 0),
    coalesce((select sum(x.amount) from expenses x where x.hall_id = h and x.fy = fy_), 0);
end $$;

-- Audit ---------------------------------------------------------------------------------------

create trigger audit after insert or update on staff for each row execute function app.audit();
create trigger audit after insert or update on payroll_runs for each row execute function app.audit();
create trigger audit after insert on grants for each row execute function app.audit();
create trigger audit after insert or update on grant_shares for each row execute function app.audit();
create trigger audit after insert on expenses for each row execute function app.audit();

-- Access ----------------------------------------------------------------------------------------

grant select, insert, update on staff to app_user;
grant select, insert, delete on staff_leave to app_user;
grant select on payroll_runs, payroll_lines, grants, grant_shares, expenses to app_user;
grant execute on all functions in schema app to app_user;

alter table staff enable row level security;
alter table staff_leave enable row level security;
alter table payroll_runs enable row level security;
alter table payroll_lines enable row level security;
alter table grants enable row level security;
alter table grant_shares enable row level security;
alter table expenses enable row level security;

create policy read on staff for select using (app.is_staff_of(college_id));
create policy write on staff for insert with check (app.runs_hall(college_id, hall_id) and exists (select 1 from halls x where x.id = hall_id and x.college_id = staff.college_id));
create policy edit on staff for update using (app.runs_hall(college_id, hall_id)) with check (app.runs_hall(college_id, hall_id));

create policy read on staff_leave for select using (app.is_staff_of(college_id));
create policy write on staff_leave for insert with check (exists (select 1 from staff s where s.id = staff_id and s.college_id = staff_leave.college_id and app.runs_hall(s.college_id, s.hall_id)));
create policy remove on staff_leave for delete using (exists (select 1 from staff s where s.id = staff_id and app.runs_hall(s.college_id, s.hall_id)));

create policy read on payroll_runs for select using (app.is_staff_of(college_id));
create policy read on payroll_lines for select using (app.is_staff_of(college_id));
create policy read on grants for select using (app.is_staff_of(college_id));
create policy read on grant_shares for select using (app.is_staff_of(college_id));
create policy read on expenses for select
  using (app.has_role(college_id, array['admin', 'controlling_warden']) or app.has_hall_role(college_id, hall_id, array['hall_warden', 'hall_clerk']));
