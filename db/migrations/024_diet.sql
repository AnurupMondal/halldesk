-- What each student eats, so the mess knows how many vegetarian, non-vegetarian, Jain and vegan
-- plates to make. Students set it themselves; the office can too.
alter table students add column diet text check (diet in ('veg', 'non_veg', 'jain', 'vegan'));

create function app.set_my_diet(c uuid, d text) returns void
language plpgsql security definer set search_path = public as $$
declare st uuid := app.my_student(c);
begin
  if st is null then raise exception 'Only a student of this college can choose a diet' using errcode = '42501'; end if;
  update students set diet = nullif(d, '') where id = st;
end $$;

-- Expected plates on day d per meal and diet: residents, less those away, less skips.
create function app.diet_counts(ms uuid, d date) returns table (meal text, diet text, expected int)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not app.can_see_mess(ms) then raise exception 'You cannot see this mess' using errcode = '42501'; end if;
  return query
  with meals as (select key as meal, value::time as t from messes x join colleges c on c.id = x.college_id, jsonb_each_text(c.meal_times) where x.id = ms),
  res as (select r.student_id, coalesce(s.diet, 'not_set') as diet from app.residents(ms, d) r join students s on s.id = r.student_id
          where not app.is_away(r.student_id, d))
  select m.meal, res.diet, count(*)::int
  from meals m cross join res
  where not exists (select 1 from skips k where k.student_id = res.student_id and k.day = d and k.meal = m.meal)
  group by m.meal, m.t, res.diet order by m.t, res.diet;
end $$;

grant execute on function app.set_my_diet(uuid, text), app.diet_counts(uuid, date) to app_user;
revoke execute on all functions in schema app from public;
