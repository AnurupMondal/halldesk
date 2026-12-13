-- Caterer scorecards that follow the caterer: a mess manager can share their mess's monthly
-- scorecards by a link, with their consent, and withdraw it at any time. Another college
-- signed in on the platform can then read the figures (no student names or comments).

-- The scorecard sums without the access check, for the shared view. Not callable by app
-- users; the checked versions below keep their names and signatures.
create function app.headcount_of(ms uuid, from_ date, n integer)
 RETURNS TABLE(day date, meal text, residents integer, away integer, skipped integer, expected integer, scanned integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return query
  with days as (select (from_ + i)::date as d from generate_series(0, n - 1) i),
  meals as (select key as meal, value::time as t from messes x join colleges c on c.id = x.college_id, jsonb_each_text(c.meal_times) where x.id = ms),
  res as (select d.d, r.student_id, app.is_away(r.student_id, d.d) as away from days d, lateral app.residents(ms, d.d) r)
  select d.d, m.meal,
         (select count(*) from res where res.d = d.d)::int,
         (select count(*) from res where res.d = d.d and res.away)::int,
         (select count(*) from res join skips k on k.student_id = res.student_id and k.day = d.d and k.meal = m.meal where res.d = d.d and not res.away)::int,
         (select count(*) from res where res.d = d.d and not res.away
            and not exists (select 1 from skips k where k.student_id = res.student_id and k.day = d.d and k.meal = m.meal))::int,
         (select count(*) from scans s where s.mess_id = ms and s.day = d.d and s.meal = m.meal)::int
  from days d, meals m
  order by d.d, m.t;
end $function$
;

create function app.scorecard_of(ms uuid, m date)
 RETURNS TABLE(meal text, ratings integer, avg_stars numeric, expected integer, scanned integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare n int;
begin
  n := least((m + interval '1 month')::date, app.today() + 1) - m;
  if n <= 0 then return; end if;
  return query
  select h.meal, (select count(*)::int from meal_ratings r where r.mess_id = ms and r.meal = h.meal and r.day >= m and r.day < m + n),
         (select round(avg(r.stars), 2) from meal_ratings r where r.mess_id = ms and r.meal = h.meal and r.day >= m and r.day < m + n),
         sum(h.expected)::int, sum(h.scanned)::int
  from app.headcount_of(ms, m, n) h
  group by h.meal
  order by array_position(array['breakfast', 'lunch', 'snacks', 'dinner'], h.meal);
end $function$
;

create function app.complaint_score_of(ms uuid, m date)
 RETURNS TABLE(filed integer, closed integer, open integer, median_hours numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return query
  select count(*)::int, count(*) filter (where x.status = 'closed')::int, count(*) filter (where x.status <> 'closed')::int,
         round((percentile_cont(0.5) within group (order by extract(epoch from x.closed_at - x.created_at) / 3600)
                filter (where x.status = 'closed'))::numeric, 1)
  from complaints x
  where x.mess_id = ms and x.category = 'mess' and x.created_at >= m and x.created_at < (m + interval '1 month');
end $function$
;


create or replace function app.headcount(ms uuid, from_ date, n int)
returns table (day date, meal text, residents int, away int, skipped int, expected int, scanned int)
language plpgsql stable security definer set search_path = public as $$
begin
  if not app.can_see_mess(ms) then raise exception 'You cannot see this mess' using errcode = '42501'; end if;
  return query select * from app.headcount_of(ms, from_, n);
end $$;
create or replace function app.scorecard(ms uuid, m date)
returns table (meal text, ratings int, avg_stars numeric, expected int, scanned int)
language plpgsql stable security definer set search_path = public as $$
begin
  if not app.can_see_mess(ms) then raise exception 'You cannot see this mess' using errcode = '42501'; end if;
  return query select * from app.scorecard_of(ms, m);
end $$;
create or replace function app.complaint_score(ms uuid, m date)
returns table (filed int, closed int, open int, median_hours numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  if not app.can_see_mess(ms) then raise exception 'You cannot see this mess' using errcode = '42501'; end if;
  return query select * from app.complaint_score_of(ms, m);
end $$;

create table scorecard_shares (
  id uuid primary key default gen_random_uuid(),
  token text not null unique default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  college_id uuid not null references colleges,
  mess_id uuid not null references messes,
  shared_by text not null default app.uid(),
  shared_at timestamptz not null default now(),
  withdrawn_at timestamptz
);
create unique index one_share on scorecard_shares (mess_id) where withdrawn_at is null;
alter table scorecard_shares enable row level security;
create policy read on scorecard_shares for select using (app.can_see_mess(mess_id));
grant select on scorecard_shares to app_user;
create trigger audit after insert or update on scorecard_shares for each row execute function app.audit();

-- Only the caterer (the mess manager) consents; the admin cannot share on their behalf.
create function app.share_scorecard(ms uuid) returns text
language plpgsql security definer set search_path = public as $$
declare c uuid; t text;
begin
  select college_id into c from messes where id = ms;
  if c is null or not app.has_mess_role(c, ms) then raise exception 'Only the mess manager can share the scorecard' using errcode = '42501'; end if;
  select token into t from scorecard_shares where mess_id = ms and withdrawn_at is null;
  if t is not null then return t; end if;
  insert into scorecard_shares (college_id, mess_id) values (c, ms) returning token into t;
  return t;
end $$;

create function app.withdraw_scorecard(ms uuid) returns void
language plpgsql security definer set search_path = public as $$
declare c uuid;
begin
  select college_id into c from messes where id = ms;
  if c is null or not app.has_mess_role(c, ms) then raise exception 'Only the mess manager can withdraw the scorecard' using errcode = '42501'; end if;
  update scorecard_shares set withdrawn_at = now() where mess_id = ms and withdrawn_at is null;
end $$;

-- The last twelve full months for a shared link, oldest first. Months before the mess
-- served anyone come out empty and are left out.
create function app.shared_scorecard(t text)
returns table (college text, mess text, month date, rated int, avg_stars numeric, expected int, scanned int,
               complaints int, closed int, median_hours numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare s scorecard_shares;
begin
  if app.uid() is null then raise exception 'Sign in to see a shared scorecard' using errcode = '42501'; end if;
  select * into s from scorecard_shares where token = t and withdrawn_at is null;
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

-- No blanket grant here: that would hand back the helpers 010 took away.
revoke execute on function app.headcount_of(uuid, date, int), app.scorecard_of(uuid, date), app.complaint_score_of(uuid, date) from public, app_user;
grant execute on function app.share_scorecard(uuid), app.withdraw_scorecard(uuid), app.shared_scorecard(text) to app_user;
-- New functions are executable by PUBLIC by default; app users hold their own grants.
revoke execute on all functions in schema app from public;
