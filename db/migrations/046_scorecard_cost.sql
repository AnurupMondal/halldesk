-- Shared scorecards also carry each month's priced grocery receipts, so colleges comparing
-- caterers can see the cost a plate (receipts / plates) next to ratings and complaints.
drop function app.shared_scorecard(text);
create function app.shared_scorecard(t text)
returns table (college text, mess text, month date, rated int, avg_stars numeric, expected int, scanned int,
               complaints int, closed int, median_hours numeric, grocery numeric)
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
  select c.name, x.name, mo.m, sc.rated, sc.stars, sc.expected, sc.scanned, cs.filed, cs.closed, cs.median_hours,
         (select sum(sm.amount) from stock_moves sm join stock_items si on si.id = sm.item_id
          where si.mess_id = s.mess_id and sm.on_date >= mo.m and sm.on_date < (mo.m + interval '1 month')::date)
  from months mo
  cross join colleges c join messes x on x.college_id = c.id
  cross join lateral (select sum(ratings)::int as rated, round(sum(avg_stars * ratings) / nullif(sum(ratings), 0), 2) as stars,
                             sum(expected)::int as expected, sum(scanned)::int as scanned from app.scorecard_of(s.mess_id, mo.m)) sc
  cross join lateral app.complaint_score_of(s.mess_id, mo.m) cs
  where x.id = s.mess_id and c.id = s.college_id and (sc.expected > 0 or sc.rated > 0 or cs.filed > 0)
  order by mo.m;
end $$;
revoke execute on all functions in schema app from public;
grant execute on function app.shared_scorecard(text) to app_user;
