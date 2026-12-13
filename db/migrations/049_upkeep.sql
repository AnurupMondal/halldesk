-- Preventive upkeep per hall: recurring jobs (clean the water tank every 90 days, check fire
-- extinguishers every 180) with when each was last done. Due jobs show in Needs attention.
-- The hall's warden or clerk, or the admin, keeps the list; the controlling warden reads it.
create table upkeep_tasks (
  id uuid primary key default gen_random_uuid(),
  college_id uuid not null,
  hall_id uuid not null,
  name text not null check (length(trim(name)) between 1 and 80),
  every_days int not null check (every_days between 1 and 730),
  last_done date,
  created_at timestamptz not null default now(),
  foreign key (hall_id, college_id) references halls (id, college_id) on delete cascade,
  unique (hall_id, name)
);
create table upkeep_log (
  id uuid primary key default gen_random_uuid(),
  college_id uuid not null references colleges on delete cascade,
  task_id uuid not null references upkeep_tasks on delete cascade,
  done_on date not null,
  note text check (note is null or length(note) <= 200),
  done_by text not null default app.uid(),
  created_at timestamptz not null default now()
);

alter table upkeep_tasks enable row level security;
alter table upkeep_log enable row level security;
create policy read on upkeep_tasks for select using (app.runs_hall(college_id, hall_id) or app.has_role(college_id, array['controlling_warden']));
create policy read on upkeep_log for select using (exists (select 1 from upkeep_tasks t where t.id = task_id));
grant select on upkeep_tasks, upkeep_log to app_user;

create function app.add_upkeep(h uuid, name_ text, every_ int, last_ date) returns uuid
language plpgsql security definer set search_path = public as $$
declare c uuid; id_ uuid;
begin
  select college_id into c from halls where id = h;
  if c is null or not app.runs_hall(c, h) then raise exception 'Only this hall''s warden or clerk can plan its upkeep' using errcode = '42501'; end if;
  if last_ > app.today() then raise exception 'The last time it was done cannot be in the future' using errcode = 'check_violation'; end if;
  insert into upkeep_tasks (college_id, hall_id, name, every_days, last_done) values (c, h, trim(name_), every_, last_) returning id into id_;
  return id_;
end $$;

create function app.log_upkeep(t uuid, on_ date, note_ text) returns void
language plpgsql security definer set search_path = public as $$
declare x upkeep_tasks;
begin
  select * into x from upkeep_tasks where id = t for update;
  if x.id is null or not app.runs_hall(x.college_id, x.hall_id) then raise exception 'Only this hall''s warden or clerk can record upkeep' using errcode = '42501'; end if;
  if on_ > app.today() or on_ < app.today() - 60 then raise exception 'Use a date in the last two months' using errcode = 'check_violation'; end if;
  insert into upkeep_log (college_id, task_id, done_on, note) values (x.college_id, t, on_, nullif(trim(note_), ''));
  update upkeep_tasks set last_done = greatest(coalesce(last_done, on_), on_) where id = t;
end $$;

create function app.remove_upkeep(t uuid) returns void
language plpgsql security definer set search_path = public as $$
declare x upkeep_tasks;
begin
  select * into x from upkeep_tasks where id = t;
  if x.id is null or not app.runs_hall(x.college_id, x.hall_id) then raise exception 'Only this hall''s warden or clerk can plan its upkeep' using errcode = '42501'; end if;
  delete from upkeep_tasks where id = t;
end $$;

create trigger audit after insert or update or delete on upkeep_tasks for each row execute function app.audit();
create trigger audit after insert on upkeep_log for each row execute function app.audit();

revoke execute on all functions in schema app from public;
grant execute on function app.add_upkeep(uuid, text, int, date), app.log_upkeep(uuid, date, text), app.remove_upkeep(uuid) to app_user;
