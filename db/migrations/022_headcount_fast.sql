-- Same answers as before, counted with one pass per table instead of four correlated scans of
-- the residents per day and meal: a year's shared scorecard for 300 residents took about 3 s.
-- expected = residents - away - skipped, since a skip is unique per student, day and meal and
-- only skips of residents who are not away are counted.
create or replace function app.headcount_of(ms uuid, from_ date, n integer)
returns table (day date, meal text, residents integer, away integer, skipped integer, expected integer, scanned integer)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  return query
  with days as (select (from_ + i)::date as d from generate_series(0, n - 1) i),
  meals as (select key as meal, value::time as t from messes x join colleges c on c.id = x.college_id, jsonb_each_text(c.meal_times) where x.id = ms),
  res as materialized (select d.d, r.student_id, app.is_away(r.student_id, d.d) as away from days d, lateral app.residents(ms, d.d) r),
  per_day as (select res.d, count(*)::int as residents, (count(*) filter (where res.away))::int as away from res group by res.d),
  sk as (select res.d, k.meal, count(*)::int as n from res join skips k on k.student_id = res.student_id and k.day = res.d
         where not res.away group by res.d, k.meal),
  sc as (select s.day, s.meal, count(*)::int as n from scans s where s.mess_id = ms and s.day >= from_ and s.day < from_ + n group by s.day, s.meal)
  select d.d, m.meal, coalesce(pd.residents, 0), coalesce(pd.away, 0), coalesce(sk.n, 0),
         coalesce(pd.residents, 0) - coalesce(pd.away, 0) - coalesce(sk.n, 0), coalesce(sc.n, 0)
  from days d cross join meals m
  left join per_day pd on pd.d = d.d
  left join sk on sk.d = d.d and sk.meal = m.meal
  left join sc on sc.day = d.d and sc.meal = m.meal
  order by d.d, m.t;
end $$;
