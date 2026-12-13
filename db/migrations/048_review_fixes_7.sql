-- Fixes from the seventh review.
-- Shared scorecards show grocery spend only when the mess manager opts in (links made before
-- cost a plate existed did not agree to it). The apply form flags any student record with the
-- applicant's email, linked or not, matching what apply_for_hall refuses.
alter table scorecard_shares add column share_cost boolean not null default false;

create function app.set_scorecard_cost(ms uuid, on_ boolean) returns void
language plpgsql security definer set search_path = public as $$
declare c uuid;
begin
  select college_id into c from messes where id = ms;
  if c is null or not app.has_mess_role(c, ms) then raise exception 'Only the mess manager can change what the scorecard shares' using errcode = '42501'; end if;
  update scorecard_shares set share_cost = on_ where mess_id = ms and withdrawn_at is null;
  if not found then raise exception 'Share the scorecard first' using errcode = 'check_violation'; end if;
end $$;

create or replace function app.shared_scorecard(t text)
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
         case when s.share_cost then (select sum(sm.amount) from stock_moves sm join stock_items si on si.id = sm.item_id
          where si.mess_id = s.mess_id and sm.on_date >= mo.m and sm.on_date < (mo.m + interval '1 month')::date) end
  from months mo
  cross join colleges c join messes x on x.college_id = c.id
  cross join lateral (select sum(ratings)::int as rated, round(sum(avg_stars * ratings) / nullif(sum(ratings), 0), 2) as stars,
                             sum(expected)::int as expected, sum(scanned)::int as scanned from app.scorecard_of(s.mess_id, mo.m)) sc
  cross join lateral app.complaint_score_of(s.mess_id, mo.m) cs
  where x.id = s.mess_id and c.id = s.college_id and (sc.expected > 0 or sc.rated > 0 or cs.filed > 0)
  order by mo.m;
end $$;

create or replace function app.application_form(t text)
returns table (college_id uuid, college text, already_student boolean, application_id uuid, status text, decision_note text, blocked text)
-- plpgsql, not sql: the body names Better Auth's "user" table, which may not exist yet when migrations run.
language plpgsql stable security definer set search_path = public as $$
begin
  return query
  select c.id, c.name, exists (select 1 from students s where s.college_id = c.id and s.user_id = app.uid()),
         a.id, a.status, a.decision_note,
         case when exists (select 1 from memberships m where m.college_id = c.id and m.user_id = app.uid() and m.role <> 'student') then 'staff'
              when exists (select 1 from students s join "user" u on lower(u.email) = lower(s.email)
                           where s.college_id = c.id and u.id = app.uid()) then 'record' end
  from colleges c left join lateral (select * from applications a where a.college_id = c.id and a.user_id = app.uid() order by a.created_at desc limit 1) a on true
  where c.apply_token = t and app.uid() is not null;
end $$;

revoke execute on all functions in schema app from public;
grant execute on function app.set_scorecard_cost(uuid, boolean) to app_user;
