-- Per-meal billing, chosen per college at setup instead of the monthly rate. It bills every
-- meal a resident did not skip and was not on leave for, scanned or not, because that meal
-- was cooked for them. Rates are per mess and per meal.

alter table colleges add column mess_billing text not null default 'monthly' check (mess_billing in ('monthly', 'per_meal'));
alter table messes add column meal_rates jsonb not null default '{}'
  check (jsonb_typeof(meal_rates) = 'object');

-- The charge for one student's meals at a mess over [from_, to_).
create function app.meal_charge(st uuid, ms uuid, from_ date, to_ date) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum((x.meal_rates ->> m.key)::numeric), 0)
  from messes x join colleges c on c.id = x.college_id,
       generate_series(from_, to_ - 1, interval '1 day') g(d),
       jsonb_each_text(c.meal_times) m
  where x.id = ms and x.meal_rates ? m.key and to_ > from_
    and not app.is_away(st, g.d::date)
    and not exists (select 1 from skips k where k.student_id = st and k.day = g.d::date and k.meal = m.key)
$$;

drop function app.mess_lines(uuid, date);
create function app.mess_lines(ms uuid, m date)
returns table (student_id uuid, hall_id uuid, days int, amount numeric, rebate_days int, extras numeric)
language sql stable as $$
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
  )
  select p.student_id, p.hall_id, p.days,
         case when (select per_meal from cfg) then round(p.meals_amt, 2)
              else greatest(0, round(x.monthly_rate * p.days / p.month_days - c.rebate_per_day * app.rebate_days(p.student_id, m), 0)) end
           + coalesce(e.amt, 0),
         case when (select per_meal from cfg) then 0 else app.rebate_days(p.student_id, m) end,
         coalesce(e.amt, 0)
  from per p left join ext e on e.student_id = p.student_id, messes x join colleges c on c.id = x.college_id
  where x.id = ms
$$;

grant execute on all functions in schema app to app_user;
