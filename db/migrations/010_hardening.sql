-- Fixes from a security review of pieces 3 to 7.

-- 1. A student with no leave got a full month's rebate: the left join gives one all-null
--    leave row, and away_to/away_from of it are not null. Count real leave rows only.
create or replace function app.rebate_days(s uuid, m date) returns int
language sql stable security definer set search_path = public as $$
  select least(coalesce(sum(greatest(0, least(app.away_to(l), (m + interval '1 month')::date - 1) - greatest(app.away_from(l), m) + 1))
                          filter (where l.id is not null), 0),
               coalesce(c.rebate_cap_days, 31))::int
  from colleges c left join leaves l
    on l.student_id = s and l.status = 'approved' and l.college_id = c.id
   and app.away_to(l) - app.away_from(l) + 1 >= c.rebate_min_days
   and app.away_from(l) < (m + interval '1 month')::date and app.away_to(l) >= m
  where c.id = (select college_id from students where id = s)
  group by c.rebate_cap_days
$$;

-- 2. Hall staff may edit a student's record, but never which account it belongs to or its
--    college: changing user_id let a clerk act as the student (read their complaints, vote).
--    Invite acceptance links the account as the owner, not as app_user.
create function app.student_identity_fixed() returns trigger
language plpgsql as $$
begin
  if current_user = 'app_user' and (new.user_id is distinct from old.user_id or new.college_id <> old.college_id) then
    raise exception 'A student''s account and college cannot be changed here' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger identity_fixed before update on students for each row execute function app.student_identity_fixed();

-- 3. Helpers that take any student or mess id and answer without a role check. Callers that
--    need them are security definer functions, which run as the owner; app_user gets a
--    checked entry point instead, or a policy-safe wrapper.

-- The mess bill lines, checked: whoever can see the mess. The unchecked body stays private.
alter function app.mess_lines(uuid, date) rename to mess_lines_raw;

-- Students with extras on this bill but no longer resident get a line too, under the hall
-- they last lived in at this mess, so rolled-over extras are not lost.
create or replace function app.mess_lines_raw(ms uuid, m date)
returns table (student_id uuid, hall_id uuid, days int, amount numeric, rebate_days int, extras numeric)
language sql stable security definer set search_path = public as $$
  with bounds as (select m as s, (m + interval '1 month')::date as e),
  cfg as (select c.mess_billing = 'per_meal' as per_meal from messes x join colleges c on c.id = x.college_id where x.id = ms),
  span as (
    select a.student_id, a.hall_id, a.start_date, greatest(a.start_date, b.s) as f, least(coalesce(a.end_date, b.e), b.e) as t
    from allotments a join halls h on h.id = a.hall_id, bounds b
    where h.mess_id = ms and a.start_date < b.e and (a.end_date is null or a.end_date > b.s)
  ),
  per as (
    select sp.student_id, (array_agg(sp.hall_id order by sp.start_date desc))[1] as hall_id, sum(sp.t - sp.f)::int as days, b.e - b.s as month_days,
           sum(case when (select per_meal from cfg) then app.meal_charge(sp.student_id, ms, sp.f, sp.t) else 0 end) as meals_amt
    from span sp, bounds b where sp.t > sp.f group by sp.student_id, b.e, b.s
  ),
  ext as (
    select x.student_id, sum(x.amount) as amt from mess_extras x, bounds b
    where x.mess_id = ms and x.bill_month = b.s group by x.student_id
  ),
  gone as (  -- extras only: the hall of the student's last allotment at this mess
    select e.student_id, (select a.hall_id from allotments a join halls h on h.id = a.hall_id
                          where a.student_id = e.student_id and h.mess_id = ms order by a.start_date desc limit 1) as hall_id, e.amt
    from ext e where not exists (select 1 from per p where p.student_id = e.student_id)
  )
  select p.student_id, p.hall_id, p.days,
         case when (select per_meal from cfg) then round(p.meals_amt, 2)
              else greatest(0, round(x.monthly_rate * p.days / p.month_days - c.rebate_per_day * app.rebate_days(p.student_id, m), 0)) end
           + coalesce(e.amt, 0),
         case when (select per_meal from cfg) then 0 else app.rebate_days(p.student_id, m) end,
         coalesce(e.amt, 0)
  from per p left join ext e on e.student_id = p.student_id, messes x join colleges c on c.id = x.college_id
  where x.id = ms
  union all
  select g.student_id, g.hall_id, 0, g.amt, 0, g.amt from gone g where g.hall_id is not null
$$;

create function app.mess_lines(ms uuid, m date)
returns table (student_id uuid, hall_id uuid, days int, amount numeric, rebate_days int, extras numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  if not app.can_see_mess(ms) then raise exception 'You cannot see this mess' using errcode = '42501'; end if;
  return query select * from app.mess_lines_raw(ms, m);
end $$;

-- Mess managers see the residents of the halls their mess serves (replaces a policy that
-- needed app.student_hall to be public).
create function app.mess_sees_student(c uuid, s uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select app.has_mess_role(c, app.hall_mess(app.student_hall(s)))
$$;
drop policy mess_read on students;
create policy mess_read on students for select using (app.mess_sees_student(college_id, id));
drop policy read on skips;
create policy read on skips for select
  using (exists (select 1 from students s where s.id = student_id and s.user_id = app.uid())
         or app.can_manage_student(college_id, student_id)
         or app.mess_sees_student(college_id, student_id));

-- Am I away on leave that day (the student's own meals page).
create function app.am_i_away(c uuid, d date) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(app.is_away(app.my_student(c), d), false)
$$;

-- Can I vote in this election.
create function app.can_i_vote(e_ uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select app.may_vote(e, app.my_student(e.college_id)) from elections e where e.id = e_ and app.is_member(e.college_id)
$$;

-- 4. Updates may change only what the screens change, so nobody can move a staff member or a
--    notice to another college's hall, or rewrite who posted a notice.
revoke update on staff from app_user;
grant update (job, daily_pay, left_on) on staff to app_user;
revoke update on notices from app_user;
grant update (title, body, event_at, place, pinned, expires_on) on notices to app_user;

-- Candidates are shown by name; their student ids stay private.
revoke select on candidates from app_user;
grant select (id, election_id, college_id, post, name, statement) on candidates to app_user;

-- 5. A grant correction may not leave less received than already shared out, and share
--    changes for one year are serialised so two at once cannot both pass the check.
create or replace function app.record_grant(c uuid, amt numeric, received date, note_ text) returns uuid
language plpgsql security definer set search_path = public as $$
declare id_ uuid; fy_ text; got numeric; given numeric;
begin
  if not app.has_role(c, array['controlling_warden']) then raise exception 'Only the controlling warden records the grant' using errcode = '42501'; end if;
  if amt is null or amt = 0 then raise exception 'Enter the amount received' using errcode = 'check_violation'; end if;
  if amt < 0 and coalesce(trim(note_), '') = '' then raise exception 'A correction needs a note' using errcode = 'check_violation'; end if;
  if received is null or received > app.today() then raise exception 'The date received cannot be in the future' using errcode = 'check_violation'; end if;
  fy_ := app.fy(c, received);
  perform pg_advisory_xact_lock(hashtext('grant:' || c || ':' || fy_));
  select coalesce(sum(amount), 0) into got from grants where college_id = c and fy = fy_;
  select coalesce(sum(amount), 0) into given from grant_shares where college_id = c and fy = fy_;
  if got + amt < given then
    raise exception 'That would leave ₹% received but ₹% already shared among halls; lower the shares first', got + amt, given using errcode = 'check_violation';
  end if;
  insert into grants (college_id, fy, amount, received_on, note) values (c, fy_, amt, received, nullif(trim(note_), '')) returning id into id_;
  return id_;
end $$;

create or replace function app.set_share(c uuid, fy_ text, h uuid, amt numeric) returns void
language plpgsql security definer set search_path = public as $$
declare got numeric; given numeric;
begin
  if not app.has_role(c, array['controlling_warden']) then raise exception 'Only the controlling warden distributes the grant' using errcode = '42501'; end if;
  if not exists (select 1 from halls where id = h and college_id = c) then raise exception 'No such hall'; end if;
  if amt is null or amt < 0 then raise exception 'A share is zero or more' using errcode = 'check_violation'; end if;
  perform pg_advisory_xact_lock(hashtext('grant:' || c || ':' || fy_));
  select coalesce(sum(amount), 0) into got from grants where college_id = c and fy = fy_;
  select coalesce(sum(amount), 0) into given from grant_shares where college_id = c and fy = fy_ and hall_id <> h;
  if given + amt > got then
    raise exception 'Shares would add up to ₹% but only ₹% of grant is recorded for %', given + amt, got, fy_ using errcode = 'check_violation';
  end if;
  insert into grant_shares (college_id, fy, hall_id, amount) values (c, fy_, h, amt)
  on conflict (college_id, fy, hall_id) do update set amount = excluded.amount, set_by = app.uid(), set_at = now();
end $$;

-- 7. A photo must say what kind of image it is (null slipped past `not in`; coalesce, because
--    a check constraint also passes when it comes out null).
alter table complaints add constraint photo_typed check (photo is null or coalesce(photo_type, '') in ('image/jpeg', 'image/png', 'image/webp'));
alter table expenses add constraint bill_typed check (bill_photo is null or coalesce(bill_type, '') in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf'));
alter table lost_found add constraint photo_typed check (photo is null or coalesce(photo_type, '') in ('image/jpeg', 'image/png', 'image/webp'));

-- Grants last, after every blanket grant above and before: take back the unchecked helpers.
grant execute on all functions in schema app to app_user;
revoke execute on function app.residents(uuid, date), app.student_hall(uuid), app.is_away(uuid, date), app.rebate_days(uuid, date),
  app.meal_charge(uuid, uuid, date, date), app.mess_lines_raw(uuid, date), app.may_vote(elections, uuid) from app_user;
revoke execute on all functions in schema app from public;
