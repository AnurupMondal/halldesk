-- The leave rebate counts only days the student lived at this mess that month: someone who
-- joins on the 20th gets no rebate for leave earlier in the month. f and t are the first day
-- and the day after the last day of their stay in the month.
create function app.rebate_days(s uuid, m date, f date, t date) returns int
language sql stable security definer set search_path = public as $$
  select least(coalesce(sum(greatest(0, least(app.away_to(l), (m + interval '1 month')::date - 1, t - 1) - greatest(app.away_from(l), m, f) + 1))
                          filter (where l.id is not null), 0),
               coalesce(c.rebate_cap_days, 31))::int
  from colleges c left join leaves l
    on l.student_id = s and l.status = 'approved' and l.college_id = c.id
   and app.away_to(l) - app.away_from(l) + 1 >= c.rebate_min_days
   and app.away_from(l) < (m + interval '1 month')::date and app.away_to(l) >= m
  where c.id = (select college_id from students where id = s)
  group by c.rebate_cap_days
$$;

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
    select sp.student_id, (array_agg(sp.hall_id order by sp.start_date desc))[1] as hall_id, sum(sp.t - sp.f)::int as days, b.e - b.s as month_days, min(sp.f) as f0, max(sp.t) as t0,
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
              else greatest(0, round(x.monthly_rate * p.days / p.month_days - c.rebate_per_day * app.rebate_days(p.student_id, m, p.f0, p.t0), 0)) end
           + coalesce(e.amt, 0),
         case when (select per_meal from cfg) then 0 else app.rebate_days(p.student_id, m, p.f0, p.t0) end,
         coalesce(e.amt, 0)
  from per p left join ext e on e.student_id = p.student_id, messes x join colleges c on c.id = x.college_id
  where x.id = ms
  union all
  select g.student_id, g.hall_id, 0, g.amt, 0, g.amt from gone g where g.hall_id is not null
$$;

revoke execute on function app.rebate_days(uuid, date, date, date) from public, app_user;
