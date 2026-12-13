-- The rebate is worked out stay by stay and then capped, so leave falling between two stays at
-- the same mess in one month (moved out on the 4th, back on the 20th) earns nothing for the gap.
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
    select sp.student_id, (array_agg(sp.hall_id order by sp.start_date desc))[1] as hall_id, sum(sp.t - sp.f)::int as days, b.e - b.s as month_days, least(sum(app.rebate_days(sp.student_id, m, sp.f, sp.t)),
           (select coalesce(c.rebate_cap_days, 31) from messes x join colleges c on c.id = x.college_id where x.id = ms))::int as rb,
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
              else greatest(0, round(x.monthly_rate * p.days / p.month_days - c.rebate_per_day * p.rb, 0)) end
           + coalesce(e.amt, 0),
         case when (select per_meal from cfg) then 0 else p.rb end,
         coalesce(e.amt, 0)
  from per p left join ext e on e.student_id = p.student_id, messes x join colleges c on c.id = x.college_id
  where x.id = ms
  union all
  select g.student_id, g.hall_id, 0, g.amt, 0, g.amt from gone g where g.hall_id is not null
$$;


create or replace function app.shared_scorecard(t text)
returns table (college text, mess text, month date, rated int, avg_stars numeric, expected int, scanned int,
               complaints int, closed int, median_hours numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare s scorecard_shares;
begin
  if app.uid() is null then raise exception 'Sign in to see a shared scorecard' using errcode = '42501'; end if;
  -- The link lives only while its sharer still runs this mess and the module is on.
  select sh.* into s from scorecard_shares sh join colleges c on c.id = sh.college_id
  where sh.token = t and sh.withdrawn_at is null and 'scorecard' = any(c.modules)
    and exists (select 1 from memberships m where m.college_id = sh.college_id and m.user_id = sh.shared_by
                and m.role = 'mess_manager' and m.mess_id = sh.mess_id);
  if s.id is null then return; end if;
  return query
  with months as (select (date_trunc('month', app.today()) - make_interval(months => i))::date as m from generate_series(1, 12) i)
  select c.name, x.name, mo.m, sc.rated, sc.stars, sc.expected, sc.scanned, cs.filed, cs.closed, cs.median_hours
  from months mo
  cross join colleges c join messes x on x.college_id = c.id
  cross join lateral (select sum(ratings)::int as rated, round(sum(avg_stars * ratings) / nullif(sum(ratings), 0), 2) as stars,
                             sum(expected)::int as expected, sum(scanned)::int as scanned from app.scorecard_of(s.mess_id, mo.m)) sc
  cross join lateral app.complaint_score_of(s.mess_id, mo.m) cs
  where x.id = s.mess_id and c.id = s.college_id and (sc.expected > 0 or sc.rated > 0 or cs.filed > 0)
  order by mo.m;
end $$;
