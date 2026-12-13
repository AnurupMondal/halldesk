-- Hall life: notices and events, lost and found, the visitor log, and elections for the
-- hall council and the mess committee with a secret ballot.

-- The signed-in person's student record in a college, if any.
create function app.my_student(c uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select id from students where college_id = c and user_id = app.uid()
$$;

-- Notices and events ---------------------------------------------------------------------
-- hall_id null means the whole college. An event is a notice with a time and a place.

create table notices (
  id uuid primary key default gen_random_uuid(),
  college_id uuid not null references colleges,
  hall_id uuid references halls,
  title text not null check (length(trim(title)) between 1 and 120),
  body text,
  event_at timestamptz,
  place text,
  pinned boolean not null default false,
  expires_on date,
  posted_by text not null default app.uid(),
  created_at timestamptz not null default now()
);
create index on notices (college_id, created_at desc);

-- College-wide: the admin or the controlling warden. One hall: also that hall's warden and clerk.
create function app.can_post_notice(c uuid, h uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select app.has_role(c, array['admin', 'controlling_warden'])
      or (h is not null and app.has_hall_role(c, h, array['hall_warden', 'hall_clerk']))
$$;

-- Everyone in the college reads college-wide notices; a hall's notices go to its residents and staff.
create function app.can_read_notice(c uuid, h uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select app.is_member(c) and (h is null
      or app.has_role(c, array['admin', 'controlling_warden'])
      or app.has_hall_role(c, h, array['hall_warden', 'hall_clerk'])
      or app.student_hall(app.my_student(c)) = h)
$$;

-- Lost and found ---------------------------------------------------------------------------

create table lost_found (
  id uuid primary key default gen_random_uuid(),
  college_id uuid not null references colleges,
  kind text not null check (kind in ('lost', 'found')),
  title text not null check (length(trim(title)) between 1 and 120),
  details text,
  place text,
  photo bytea check (octet_length(photo) <= 2097152),
  photo_type text,
  resolved_at timestamptz,
  posted_by text not null default app.uid(),
  created_at timestamptz not null default now()
);
create index on lost_found (college_id, resolved_at, created_at desc);

-- Visitor log -------------------------------------------------------------------------------

create table visitors (
  id uuid primary key default gen_random_uuid(),
  college_id uuid not null references colleges,
  hall_id uuid not null references halls,
  name text not null check (length(trim(name)) > 0),
  phone text,
  student_id uuid references students,  -- whom they came to see, if a resident
  purpose text,
  in_at timestamptz not null default now(),
  out_at timestamptz check (out_at >= in_at),
  recorded_by text not null default app.uid()
);
create index on visitors (hall_id, in_at desc);

-- Elections ----------------------------------------------------------------------------------
-- Scope: one hall's residents (hall council), the residents of halls a mess serves (mess
-- committee), or every student of the college when both are empty.

create table elections (
  id uuid primary key default gen_random_uuid(),
  college_id uuid not null references colleges,
  hall_id uuid references halls,
  mess_id uuid references messes,
  title text not null check (length(trim(title)) between 1 and 120),
  opens_at timestamptz not null,
  closes_at timestamptz not null check (closes_at > opens_at),
  created_by text not null default app.uid(),
  created_at timestamptz not null default now(),
  check (hall_id is null or mess_id is null)
);

create table candidates (
  id uuid primary key default gen_random_uuid(),
  election_id uuid not null references elections,
  college_id uuid not null references colleges,
  post text not null check (length(trim(post)) between 1 and 60),
  student_id uuid not null references students,
  name text not null,  -- copied in: voters cannot read other students' records
  statement text,
  unique (election_id, post, student_id)
);

-- The ballot box: nobody can read it; only the counted results come out, after closing.
create table votes (
  election_id uuid not null references elections,
  post text not null,
  voter_id uuid not null references students,
  candidate_id uuid not null references candidates,
  primary key (election_id, post, voter_id)
);

create function app.may_vote(e elections, st uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(st is not null and exists (select 1 from students s where s.id = st and s.college_id = e.college_id) and (
    (e.hall_id is null and e.mess_id is null)
    or app.student_hall(st) = e.hall_id
    or (e.mess_id is not null and app.hall_mess(app.student_hall(st)) = e.mess_id)), false)
$$;

-- Wardens run elections for their hall; the admin or controlling warden for a mess or the college.
create function app.can_run_election(c uuid, h uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select app.has_role(c, array['admin', 'controlling_warden']) or (h is not null and app.has_hall_role(c, h, array['hall_warden']))
$$;

create function app.create_election(c uuid, h uuid, ms uuid, title_ text, opens timestamptz, closes timestamptz) returns uuid
language plpgsql security definer set search_path = public as $$
declare id_ uuid;
begin
  if not app.can_run_election(c, h) then raise exception 'Only the hall warden, the controlling warden or the admin can hold an election' using errcode = '42501'; end if;
  if h is not null and not exists (select 1 from halls where id = h and college_id = c) then raise exception 'No such hall'; end if;
  if ms is not null and not exists (select 1 from messes where id = ms and college_id = c) then raise exception 'No such mess'; end if;
  if coalesce(trim(title_), '') = '' then raise exception 'Give the election a title' using errcode = 'check_violation'; end if;
  if opens is null or closes is null or closes <= opens then raise exception 'Voting must close after it opens' using errcode = 'check_violation'; end if;
  insert into elections (college_id, hall_id, mess_id, title, opens_at, closes_at) values (c, h, ms, trim(title_), opens, closes) returning id into id_;
  return id_;
end $$;

create function app.add_candidate(e_ uuid, post_ text, st uuid, statement_ text) returns uuid
language plpgsql security definer set search_path = public as $$
declare e elections; id_ uuid;
begin
  select * into e from elections where id = e_;
  if e.id is null then raise exception 'No such election'; end if;
  if not app.can_run_election(e.college_id, e.hall_id) then raise exception 'Only whoever runs the election can add candidates' using errcode = '42501'; end if;
  if now() >= e.opens_at then raise exception 'Voting has started; candidates are fixed' using errcode = 'check_violation'; end if;
  if not app.may_vote(e, st) then raise exception 'A candidate must be one of the voters' using errcode = 'check_violation'; end if;
  if coalesce(trim(post_), '') = '' then raise exception 'Name the post' using errcode = 'check_violation'; end if;
  insert into candidates (election_id, college_id, post, student_id, name, statement)
  values (e.id, e.college_id, trim(post_), st, (select name from students where id = st), nullif(trim(statement_), ''))
  returning id into id_;
  return id_;
end $$;

create function app.cast_vote(cand uuid) returns void
language plpgsql security definer set search_path = public as $$
declare k candidates; e elections; me uuid;
begin
  select * into k from candidates where id = cand;
  if k.id is null then raise exception 'No such candidate'; end if;
  select * into e from elections where id = k.election_id;
  me := app.my_student(e.college_id);
  if not app.may_vote(e, me) then raise exception 'You are not a voter in this election' using errcode = '42501'; end if;
  if now() < e.opens_at then raise exception 'Voting has not opened yet' using errcode = 'check_violation'; end if;
  if now() >= e.closes_at then raise exception 'Voting has closed' using errcode = 'check_violation'; end if;
  insert into votes (election_id, post, voter_id, candidate_id) values (e.id, k.post, me, k.id);
exception when unique_violation then
  raise exception 'You have already voted for %', k.post using errcode = 'check_violation';
end $$;

-- Posts the signed-in student has voted for, never whom for.
create function app.my_votes(e_ uuid) returns setof text
language sql stable security definer set search_path = public as $$
  select v.post from votes v join elections e on e.id = v.election_id
  where v.election_id = e_ and v.voter_id = app.my_student(e.college_id)
$$;

-- Counted results, only once voting has closed. Turnout is shown while voting is open.
create function app.election_results(e_ uuid) returns table (candidate_id uuid, post text, votes int)
language plpgsql stable security definer set search_path = public as $$
declare e elections;
begin
  select * into e from elections where id = e_;
  if e.id is null or not app.is_member(e.college_id) then raise exception 'No such election'; end if;
  if now() < e.closes_at then raise exception 'Results come out when voting closes' using errcode = 'check_violation'; end if;
  return query select k.id, k.post, (select count(*)::int from votes v where v.candidate_id = k.id) from candidates k where k.election_id = e.id;
end $$;

create function app.turnout(e_ uuid) returns table (voters int, voted int)
language sql stable security definer set search_path = public as $$
  select (select count(*)::int from students s where s.college_id = e.college_id and app.may_vote(e, s.id)),
         (select count(distinct voter_id)::int from votes v where v.election_id = e.id)
  from elections e where e.id = e_ and app.is_member(e.college_id)
$$;

-- Access ---------------------------------------------------------------------------------------

grant select, insert, update, delete on notices to app_user;
grant select, insert, update (resolved_at) on lost_found to app_user;
grant select, insert, update (out_at) on visitors to app_user;
grant select on elections, candidates to app_user;
revoke all on votes from app_user;
grant execute on all functions in schema app to app_user;

alter table notices enable row level security;
alter table lost_found enable row level security;
alter table visitors enable row level security;
alter table elections enable row level security;
alter table candidates enable row level security;
alter table votes enable row level security;

create policy read on notices for select using (app.can_read_notice(college_id, hall_id));
create policy post on notices for insert with check (app.can_post_notice(college_id, hall_id) and posted_by = app.uid()
  and (hall_id is null or exists (select 1 from halls h where h.id = hall_id and h.college_id = notices.college_id)));
create policy edit on notices for update using (app.can_post_notice(college_id, hall_id)) with check (app.can_post_notice(college_id, hall_id));
create policy remove on notices for delete using (app.can_post_notice(college_id, hall_id));

create policy read on lost_found for select using (app.is_member(college_id));
create policy post on lost_found for insert with check (app.is_member(college_id) and posted_by = app.uid() and resolved_at is null);
-- The poster, or hall staff, marks it returned.
create policy resolve on lost_found for update
  using (posted_by = app.uid() or app.has_role(college_id, array['admin', 'controlling_warden', 'hall_warden', 'hall_clerk']));

create policy read on visitors for select using (
  app.has_role(college_id, array['admin', 'controlling_warden']) or app.has_hall_role(college_id, hall_id, array['hall_warden', 'hall_clerk'])
  or student_id = app.my_student(college_id));
create policy log on visitors for insert with check (
  (app.has_role(college_id, array['admin']) or app.has_hall_role(college_id, hall_id, array['hall_warden', 'hall_clerk']))
  and recorded_by = app.uid() and exists (select 1 from halls h where h.id = hall_id and h.college_id = visitors.college_id)
  and (student_id is null or exists (select 1 from students s where s.id = student_id and s.college_id = visitors.college_id)));
create policy sign_out on visitors for update
  using (app.has_role(college_id, array['admin']) or app.has_hall_role(college_id, hall_id, array['hall_warden', 'hall_clerk']))
  with check (app.has_role(college_id, array['admin']) or app.has_hall_role(college_id, hall_id, array['hall_warden', 'hall_clerk']));

create policy read on elections for select using (app.is_member(college_id));
create policy read on candidates for select using (app.is_member(college_id));

create trigger audit after insert or update or delete on notices for each row execute function app.audit();
create trigger audit after insert on elections for each row execute function app.audit();
create trigger audit after insert on candidates for each row execute function app.audit();
