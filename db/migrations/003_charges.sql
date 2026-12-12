-- Piece 2: messes, monthly bill runs, mess bills, payments with numbered receipts, payouts.
-- Money tables are read-only to app_user. Every write goes through a security definer
-- function below that checks the caller's role, so the rules live in one place.
-- The ledger only grows: a mistake is fixed by a reversing row with a reason.

-- Messes and mess managers -----------------------------------------------

create table messes (
  id uuid primary key default gen_random_uuid(),
  college_id uuid not null references colleges on delete cascade,
  name text not null check (length(trim(name)) > 0),
  monthly_rate numeric(10,2) not null default 0 check (monthly_rate >= 0),
  payee_name text,  -- printed on the payout cheque; the mess name when empty
  unique (college_id, name)
);
alter table halls add column mess_id uuid references messes on delete set null;

alter table colleges
  add column cheque_offset_x_mm int not null default 0,
  add column cheque_offset_y_mm int not null default 0;

alter table memberships add column mess_id uuid references messes on delete cascade;
alter table memberships drop constraint memberships_role_check,
  add constraint memberships_role_check check (role in ('admin', 'controlling_warden', 'hall_warden', 'hall_clerk', 'mess_manager', 'student')),
  add constraint memberships_mess_check check ((role = 'mess_manager') = (mess_id is not null)),
  drop constraint memberships_college_id_user_id_role_hall_id_key,
  add constraint memberships_unique unique nulls not distinct (college_id, user_id, role, hall_id, mess_id);

alter table invites add column mess_id uuid references messes on delete cascade;
alter table invites drop constraint invites_role_check,
  add constraint invites_role_check check (role in ('admin', 'controlling_warden', 'hall_warden', 'hall_clerk', 'mess_manager', 'student')),
  add constraint invites_mess_check check ((role = 'mess_manager') = (mess_id is not null));

create function app.has_mess_role(c uuid, ms uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from memberships m
                 where m.college_id = c and m.user_id = app.uid() and m.role = 'mess_manager' and m.mess_id = ms)
$$;

create function app.hall_mess(h uuid) returns uuid
language sql stable security definer set search_path = public as $$ select mess_id from halls where id = h $$;

-- College-wide staff, the mess's manager, or staff of a hall the mess serves.
create function app.can_see_mess(ms uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from messes x where x.id = ms and (
      app.has_role(x.college_id, array['admin', 'controlling_warden'])
      or app.has_mess_role(x.college_id, ms)
      or exists (select 1 from halls h where h.mess_id = ms
                 and app.has_hall_role(x.college_id, h.id, array['hall_warden', 'hall_clerk']))))
$$;

create function app.fy(c uuid, d date) returns text
language sql stable security definer set search_path = public as $$
  select case when s = 1 then y::text else y::text || '-' || lpad(((y + 1) % 100)::text, 2, '0') end
  from (select fy_start_month as s,
               case when extract(month from d)::int >= fy_start_month then extract(year from d)::int
                    else extract(year from d)::int - 1 end as y
        from colleges where id = c) t
$$;

create function app.check_month(m date) returns void language plpgsql as $$
begin
  if m is null or m <> date_trunc('month', m)::date then raise exception 'Pick a month' using errcode = 'check_violation'; end if;
  if m > date_trunc('month', current_date)::date then
    raise exception 'That month has not started yet' using errcode = 'check_violation';
  end if;
end $$;

-- Money tables -------------------------------------------------------------

create table bill_runs (
  id uuid primary key default gen_random_uuid(),
  college_id uuid not null references colleges,
  hall_id uuid not null references halls,
  month date not null,
  total numeric(12,2) not null default 0,
  finalised_by text not null default app.uid(),
  finalised_at timestamptz not null default now(),
  reopened_by text, reopened_at timestamptz, reopen_reason text
);
create unique index one_bill_run on bill_runs (hall_id, month) where reopened_at is null;

create table mess_bills (
  id uuid primary key default gen_random_uuid(),
  college_id uuid not null references colleges,
  mess_id uuid not null references messes,
  month date not null,
  total numeric(12,2) not null default 0,
  finalised_by text not null default app.uid(),
  finalised_at timestamptz not null default now(),
  reopened_by text, reopened_at timestamptz, reopen_reason text
);
create unique index one_mess_bill on mess_bills (mess_id, month) where reopened_at is null;

create table payments (
  id uuid primary key default gen_random_uuid(),
  college_id uuid not null references colleges,
  hall_id uuid not null references halls,
  student_id uuid not null references students,
  amount numeric(12,2) not null check (amount > 0),
  method text not null check (method in ('cash', 'cheque', 'transfer')),
  reference text,
  received_on date not null default current_date,
  fy text not null,
  receipt_no int not null,
  received_by text not null default app.uid(),
  via text not null default coalesce(nullif(current_setting('app.via', true), ''), 'system'),
  created_at timestamptz not null default now(),
  check (method = 'cash' or coalesce(length(trim(reference)), 0) > 0),
  unique (hall_id, fy, receipt_no)
);

create table payment_reversals (
  payment_id uuid primary key references payments,
  college_id uuid not null references colleges,
  reason text not null check (length(trim(reason)) > 0),
  reversed_by text not null default app.uid(),
  reversed_at timestamptz not null default now()
);

create table receipt_counters (
  hall_id uuid not null references halls,
  fy text not null,
  last int not null,
  primary key (hall_id, fy)
);

-- One row per charge, payment share or reversal. Balance = sum(amount): charges are
-- positive, payment shares negative, a reversal is the negative of the row it reverses.
create table ledger (
  id bigint generated always as identity primary key,
  college_id uuid not null references colleges,
  hall_id uuid not null references halls,
  student_id uuid not null references students,
  month date not null check (month = date_trunc('month', month)::date),
  component text not null check (component in ('rent', 'amenity', 'mess')),
  mess_id uuid references messes,
  kind text not null check (kind in ('charge', 'payment', 'reversal')),
  amount numeric(12,2) not null check (amount <> 0),
  bill_run_id uuid references bill_runs,
  mess_bill_id uuid references mess_bills,
  payment_id uuid references payments,
  reverses bigint references ledger,
  reason text,
  created_by text default app.uid(),
  via text not null default coalesce(nullif(current_setting('app.via', true), ''), 'system'),
  created_at timestamptz not null default now(),
  check (num_nonnulls(bill_run_id, mess_bill_id, payment_id) = 1),
  check ((component = 'mess') = (mess_id is not null)),
  check ((kind = 'reversal') = (reverses is not null))
);
create index on ledger (student_id, month);
create index on ledger (payment_id) where payment_id is not null;
create index on ledger (mess_id, component) where mess_id is not null;

create table payouts (
  id uuid primary key default gen_random_uuid(),
  college_id uuid not null references colleges,
  mess_id uuid not null references messes,
  month date not null,
  amount numeric(12,2) not null check (amount >= 0),
  payee text not null,
  prepared_by text not null default app.uid(),
  prepared_at timestamptz not null default now(),
  approved_by text, approved_at timestamptz,
  cheque_no text, handed_over_on date, handed_over_by text,
  check (approved_by is distinct from prepared_by),  -- two people: whoever prepared cannot approve
  check (handed_over_on is null or approved_at is not null)
);
create unique index one_payout on payouts (mess_id, month);

-- Receipt numbers: per hall per financial year, no gaps. The counter row is locked by the
-- upsert and rolls back with a failed payment, so a number is never skipped or reused.
create function app.payment_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.fy := app.fy(new.college_id, new.received_on);
  insert into receipt_counters (hall_id, fy, last) values (new.hall_id, new.fy, 1)
    on conflict (hall_id, fy) do update set last = receipt_counters.last + 1
    returning last into new.receipt_no;
  return new;
end $$;
create trigger payment_before_insert before insert on payments
  for each row execute function app.payment_before_insert();

create function app.money_is_append_only() returns trigger language plpgsql as $$
begin
  raise exception 'Money records cannot be changed or deleted; record a reversal instead';
end $$;
create trigger append_only before update or delete on ledger for each row execute function app.money_is_append_only();
create trigger append_only before update or delete on payments for each row execute function app.money_is_append_only();
create trigger append_only before update or delete on payment_reversals for each row execute function app.money_is_append_only();
create trigger append_only_truncate before truncate on ledger for each statement execute function app.money_is_append_only();
create trigger append_only_truncate before truncate on payments for each statement execute function app.money_is_append_only();

-- Bill run: rent and amenity by the day ------------------------------------
-- An allotment covers [start_date, end_date): a move ends one room and starts the next on
-- the same day, so that day is billed once.

create function app.bill_lines(h uuid, m date) returns table (student_id uuid, days int, rent numeric, amenity numeric)
language sql stable as $$
  with bounds as (select m as s, (m + interval '1 month')::date as e),
  span as (
    select a.student_id, r.type,
           least(coalesce(a.end_date, b.e), b.e) - greatest(a.start_date, b.s) as d
    from allotments a join rooms r on r.id = a.room_id, bounds b
    where a.hall_id = h and a.start_date < b.e and (a.end_date is null or a.end_date > b.s)
  )
  select sp.student_id, sum(sp.d)::int,
         round(sum(case sp.type when 'twin' then hl.rent_twin else hl.rent_single end * sp.d) / (b.e - b.s), 0),
         round(sum(hl.amenity_charge * sp.d) / (b.e - b.s), 0)
  from span sp, bounds b, halls hl
  where hl.id = h and sp.d > 0
  group by sp.student_id, b.e, b.s
$$;

create function app.finalise_bill_run(h uuid, m date) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  c uuid;
  run uuid;
begin
  select college_id into c from halls where id = h;
  if c is null then raise exception 'Hall not found'; end if;
  if not (app.has_role(c, array['admin']) or app.has_hall_role(c, h, array['hall_clerk'])) then
    raise exception 'Only the hall clerk or the college admin can run the bill' using errcode = '42501';
  end if;
  perform app.check_month(m);
  insert into bill_runs (college_id, hall_id, month) values (c, h, m) returning id into run;
  insert into ledger (college_id, hall_id, student_id, month, component, kind, amount, bill_run_id)
    select c, h, l.student_id, m, x.component, 'charge', x.amount, run
    from app.bill_lines(h, m) l
    cross join lateral (values ('rent', l.rent), ('amenity', l.amenity)) x(component, amount)
    where x.amount > 0;
  update bill_runs set total = (select coalesce(sum(amount), 0) from ledger where bill_run_id = run) where id = run;
  return run;
end $$;

create function app.reopen_bill_run(run uuid, why text) returns void
language plpgsql security definer set search_path = public as $$
declare b bill_runs;
begin
  select * into b from bill_runs where id = run for update;
  if not found then raise exception 'Bill run not found'; end if;
  if not app.has_role(b.college_id, array['controlling_warden']) then
    raise exception 'Only the controlling warden can reopen a bill run' using errcode = '42501';
  end if;
  if b.reopened_at is not null then raise exception 'This bill run is already reopened' using errcode = 'check_violation'; end if;
  if coalesce(trim(why), '') = '' then raise exception 'Give a reason for reopening' using errcode = 'check_violation'; end if;
  insert into ledger (college_id, hall_id, student_id, month, component, kind, amount, bill_run_id, reverses, reason)
    select college_id, hall_id, student_id, month, component, 'reversal', -amount, run, id, why
    from ledger where bill_run_id = run and kind = 'charge';
  update bill_runs set reopened_by = app.uid(), reopened_at = now(), reopen_reason = why where id = run;
end $$;

-- Mess bill: typed monthly by the mess manager --------------------------------
-- Defaults to the mess's monthly rate by the day; a changed figure needs a reason.

create function app.mess_lines(ms uuid, m date) returns table (student_id uuid, hall_id uuid, days int, amount numeric)
language sql stable as $$
  with bounds as (select m as s, (m + interval '1 month')::date as e),
  span as (
    select a.student_id, a.hall_id, a.start_date,
           least(coalesce(a.end_date, b.e), b.e) - greatest(a.start_date, b.s) as d
    from allotments a join halls h on h.id = a.hall_id, bounds b
    where h.mess_id = ms and a.start_date < b.e and (a.end_date is null or a.end_date > b.s)
  )
  select sp.student_id, (array_agg(sp.hall_id order by sp.start_date desc))[1], sum(sp.d)::int,
         round((select monthly_rate from messes where id = ms) * sum(sp.d) / (b.e - b.s), 0)
  from span sp, bounds b
  where sp.d > 0
  group by sp.student_id, b.e, b.s
$$;

-- lines: [{"student_id": "...", "amount": 3100, "reason": "..."}]; students left out get the default.
create function app.finalise_mess_bill(ms uuid, m date, lines jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  c uuid;
  bill uuid;
  n int;
begin
  select college_id into c from messes where id = ms;
  if c is null then raise exception 'Mess not found'; end if;
  if not (app.has_role(c, array['admin']) or app.has_mess_role(c, ms)) then
    raise exception 'Only the mess manager or the college admin can finalise the mess bill' using errcode = '42501';
  end if;
  perform app.check_month(m);
  create temp table given on commit drop as
    select (e->>'student_id')::uuid as student_id, (e->>'amount')::numeric as amount, nullif(trim(e->>'reason'), '') as reason
    from jsonb_array_elements(coalesce(lines, '[]')) e;
  create temp table dflt on commit drop as select * from app.mess_lines(ms, m);
  select count(*) into n from given g where not exists (select 1 from dflt d where d.student_id = g.student_id);
  if n > 0 then raise exception 'Some students did not eat at this mess that month' using errcode = 'check_violation'; end if;
  select count(*) into n from given g where g.amount is null or g.amount < 0;
  if n > 0 then raise exception 'Amounts must be zero or more' using errcode = 'check_violation'; end if;
  select count(*) into n from given g join dflt d using (student_id) where g.amount <> d.amount and g.reason is null;
  if n > 0 then raise exception 'Give a reason for each changed figure' using errcode = 'check_violation'; end if;

  insert into mess_bills (college_id, mess_id, month) values (c, ms, m) returning id into bill;
  insert into ledger (college_id, hall_id, student_id, month, component, mess_id, kind, amount, mess_bill_id, reason)
    select c, d.hall_id, d.student_id, m, 'mess', ms, 'charge', coalesce(g.amount, d.amount), bill, g.reason
    from dflt d left join given g using (student_id)
    where coalesce(g.amount, d.amount) > 0;
  update mess_bills set total = (select coalesce(sum(amount), 0) from ledger where mess_bill_id = bill) where id = bill;
  drop table given, dflt;
  return bill;
end $$;

create function app.reopen_mess_bill(bill uuid, why text) returns void
language plpgsql security definer set search_path = public as $$
declare b mess_bills;
begin
  select * into b from mess_bills where id = bill for update;
  if not found then raise exception 'Mess bill not found'; end if;
  if not app.has_role(b.college_id, array['controlling_warden']) then
    raise exception 'Only the controlling warden can reopen a mess bill' using errcode = '42501';
  end if;
  if b.reopened_at is not null then raise exception 'This mess bill is already reopened' using errcode = 'check_violation'; end if;
  if coalesce(trim(why), '') = '' then raise exception 'Give a reason for reopening' using errcode = 'check_violation'; end if;
  insert into ledger (college_id, hall_id, student_id, month, component, mess_id, kind, amount, mess_bill_id, reverses, reason)
    select college_id, hall_id, student_id, month, component, mess_id, 'reversal', -amount, bill, id, why
    from ledger where mess_bill_id = bill and kind = 'charge';
  update mess_bills set reopened_by = app.uid(), reopened_at = now(), reopen_reason = why where id = bill;
end $$;

-- Payments ------------------------------------------------------------------
-- Clears the oldest month first; within a month that can't be cleared in full, the
-- payment is split across rent, amenity and mess in proportion to what is owed on each.

create function app.record_payment(s uuid, amt numeric, meth text, ref text, received date) returns payments
language plpgsql security definer set search_path = public as $$
declare
  c uuid;
  h uuid;
  p payments;
  due numeric;
  left_ numeric;
  mo record;
  line record;
  share numeric;
  given numeric;
  n int;
  i int;
begin
  select college_id into c from students where id = s for update;  -- one payment per student at a time
  if c is null then raise exception 'Student not found'; end if;
  select hall_id into h from allotments where student_id = s order by (end_date is null) desc, start_date desc limit 1;
  if h is null then raise exception 'This student has never had a room, so there are no dues' using errcode = 'check_violation'; end if;
  if not (app.has_role(c, array['admin']) or app.has_hall_role(c, h, array['hall_clerk'])) then
    raise exception 'Only the hall clerk or the college admin can record payments' using errcode = '42501';
  end if;
  if amt is null or amt <= 0 or amt <> round(amt, 2) then raise exception 'Enter an amount in rupees and paise' using errcode = 'check_violation'; end if;
  if received is null or received > current_date then raise exception 'The date received cannot be in the future' using errcode = 'check_violation'; end if;
  if meth <> 'cash' and coalesce(trim(ref), '') = '' then
    raise exception 'Enter the cheque number or transfer reference' using errcode = 'check_violation';
  end if;

  create temp table owed on commit drop as
    select month, component, hall_id, mess_id, sum(amount) as bal
    from ledger where student_id = s
    group by month, component, hall_id, mess_id having sum(amount) > 0;
  select coalesce(sum(bal), 0) into due from owed;
  if amt > due then
    raise exception 'Only ₹% is due. Advance payments are not supported yet', due using errcode = 'check_violation';
  end if;

  insert into payments (college_id, hall_id, student_id, amount, method, reference, received_on)
    values (c, h, s, amt, meth, nullif(trim(ref), ''), received) returning * into p;

  left_ := amt;
  for mo in select month, sum(bal) as total from owed group by month order by month loop
    exit when left_ <= 0;
    select count(*) into n from owed where month = mo.month;
    i := 0;
    given := 0;
    for line in select * from owed where month = mo.month order by component loop
      i := i + 1;
      if left_ >= mo.total then share := line.bal;
      elsif i = n then share := left_ - given;  -- the last share takes the rounding remainder
      else share := round(left_ * line.bal / mo.total, 2);
      end if;
      given := given + share;
      if share > 0 then
        insert into ledger (college_id, hall_id, student_id, month, component, mess_id, kind, amount, payment_id)
          values (c, line.hall_id, s, mo.month, line.component, line.mess_id, 'payment', -share, p.id);
      end if;
    end loop;
    left_ := left_ - given;
  end loop;
  drop table owed;
  return p;
end $$;

create function app.reverse_payment(pid uuid, why text) returns void
language plpgsql security definer set search_path = public as $$
declare p payments;
begin
  select * into p from payments where id = pid;
  if not found then raise exception 'Payment not found'; end if;
  if not (app.has_role(p.college_id, array['admin', 'controlling_warden'])
          or app.has_hall_role(p.college_id, p.hall_id, array['hall_warden'])) then
    raise exception 'Only the hall warden, the controlling warden or the admin can reverse a payment' using errcode = '42501';
  end if;
  if coalesce(trim(why), '') = '' then raise exception 'Give a reason for the reversal' using errcode = 'check_violation'; end if;
  insert into payment_reversals (payment_id, college_id, reason) values (pid, p.college_id, why);
  insert into ledger (college_id, hall_id, student_id, month, component, mess_id, kind, amount, payment_id, reverses, reason)
    select college_id, hall_id, student_id, month, component, mess_id, 'reversal', -amount, pid, id, why
    from ledger where payment_id = pid and kind = 'payment';
end $$;

-- Mess manager payouts ---------------------------------------------------------
-- Money actually received in the month towards this mess's charges, by hall and student.

create function app.mess_collections(ms uuid, m date) returns table (hall_id uuid, student_id uuid, amount numeric)
language sql stable security definer set search_path = public as $$
  select l.hall_id, l.student_id, -sum(l.amount)
  from ledger l join payments p on p.id = l.payment_id
  where app.can_see_mess(ms) and l.component = 'mess' and l.mess_id = ms
    and p.received_on >= m and p.received_on < (m + interval '1 month')::date
  group by l.hall_id, l.student_id
  having sum(l.amount) <> 0
$$;

create function app.prepare_payout(ms uuid, m date) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  x messes;
  id_ uuid;
begin
  select * into x from messes where id = ms;
  if not found then raise exception 'Mess not found'; end if;
  if not (app.has_role(x.college_id, array['admin'])
          or exists (select 1 from halls h where h.mess_id = ms and app.has_hall_role(x.college_id, h.id, array['hall_clerk']))) then
    raise exception 'Only a clerk of a hall this mess serves, or the admin, can prepare the payout' using errcode = '42501';
  end if;
  if m is null or m <> date_trunc('month', m)::date or m >= date_trunc('month', current_date)::date then
    raise exception 'Payouts are for a month that has ended' using errcode = 'check_violation';
  end if;
  insert into payouts (college_id, mess_id, month, amount, payee)
    values (x.college_id, ms, m, (select coalesce(sum(amount), 0) from app.mess_collections(ms, m)), coalesce(nullif(trim(x.payee_name), ''), x.name))
    returning id into id_;
  return id_;
end $$;

create function app.approve_payout(pid uuid) returns void
language plpgsql security definer set search_path = public as $$
declare p payouts;
begin
  select * into p from payouts where id = pid for update;
  if not found then raise exception 'Payout not found'; end if;
  if not (app.has_role(p.college_id, array['controlling_warden'])
          or exists (select 1 from halls h where h.mess_id = p.mess_id and app.has_hall_role(p.college_id, h.id, array['hall_warden']))) then
    raise exception 'Only a warden of a hall this mess serves, or the controlling warden, can approve' using errcode = '42501';
  end if;
  if p.approved_at is not null then raise exception 'Already approved' using errcode = 'check_violation'; end if;
  if p.prepared_by = app.uid() then
    raise exception 'You prepared this payout, so someone else must approve it' using errcode = 'check_violation';
  end if;
  update payouts set approved_by = app.uid(), approved_at = now() where id = pid;
end $$;

create function app.hand_over_payout(pid uuid, cheque text, on_ date) returns void
language plpgsql security definer set search_path = public as $$
declare p payouts;
begin
  select * into p from payouts where id = pid for update;
  if not found then raise exception 'Payout not found'; end if;
  if not (app.has_role(p.college_id, array['admin'])
          or exists (select 1 from halls h where h.mess_id = p.mess_id and app.has_hall_role(p.college_id, h.id, array['hall_clerk']))) then
    raise exception 'Only a clerk of a hall this mess serves, or the admin, can mark the cheque handed over' using errcode = '42501';
  end if;
  if p.approved_at is null then raise exception 'Approve the payout first' using errcode = 'check_violation'; end if;
  if p.handed_over_on is not null then raise exception 'Already handed over' using errcode = 'check_violation'; end if;
  if coalesce(trim(cheque), '') = '' then raise exception 'Enter the cheque number' using errcode = 'check_violation'; end if;
  if on_ is null or on_ > current_date then raise exception 'The hand-over date cannot be in the future' using errcode = 'check_violation'; end if;
  update payouts set cheque_no = trim(cheque), handed_over_on = on_, handed_over_by = app.uid() where id = pid;
end $$;

-- Audit ------------------------------------------------------------------------

create trigger audit after insert or update or delete on messes for each row execute function app.audit();
create trigger audit after insert or update on bill_runs for each row execute function app.audit();
create trigger audit after insert or update on mess_bills for each row execute function app.audit();
create trigger audit after insert on payments for each row execute function app.audit();
create trigger audit after insert on payment_reversals for each row execute function app.audit();
create trigger audit after insert or update on payouts for each row execute function app.audit();

-- Access -----------------------------------------------------------------------

grant select, insert, update, delete on messes to app_user;
grant select on bill_runs, mess_bills, payments, payment_reversals, ledger, payouts to app_user;
grant execute on all functions in schema app to app_user;

alter table messes enable row level security;
alter table bill_runs enable row level security;
alter table mess_bills enable row level security;
alter table payments enable row level security;
alter table payment_reversals enable row level security;
alter table receipt_counters enable row level security;
alter table ledger enable row level security;
alter table payouts enable row level security;

create policy read on messes for select using (app.is_member(college_id));
create policy admin_write on messes for all using (app.has_role(college_id, array['admin']))
  with check (app.has_role(college_id, array['admin']));

create policy read on bill_runs for select
  using (app.has_role(college_id, array['admin', 'controlling_warden'])
         or app.has_hall_role(college_id, hall_id, array['hall_warden', 'hall_clerk']));
create policy read on mess_bills for select using (app.can_see_mess(mess_id));
create policy read on payouts for select using (app.can_see_mess(mess_id));

create policy read on payments for select
  using (app.has_role(college_id, array['admin', 'controlling_warden'])
         or app.has_hall_role(college_id, hall_id, array['hall_warden', 'hall_clerk'])
         or exists (select 1 from students s where s.id = student_id and s.user_id = app.uid()));
create policy read on payment_reversals for select
  using (exists (select 1 from payments p where p.id = payment_id));

create policy read on ledger for select
  using (app.has_role(college_id, array['admin', 'controlling_warden'])
         or app.has_hall_role(college_id, hall_id, array['hall_warden', 'hall_clerk'])
         or (mess_id is not null and app.has_mess_role(college_id, mess_id))
         or exists (select 1 from students s where s.id = student_id and s.user_id = app.uid()));

-- Mess managers see the residents of the halls their mess serves.
create policy mess_read on students for select
  using (app.has_mess_role(college_id, app.hall_mess(app.student_hall(id))));
create policy mess_read on allotments for select
  using (app.has_mess_role(college_id, app.hall_mess(hall_id)));
