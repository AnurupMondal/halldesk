-- Piece 1: colleges, halls, rooms, people, allotment, invites, audit log.
-- Every app table has row-level security; the app queries as app_user with
-- app.user_id set (lib/db.ts withUser), so these policies are the access rules.

do $$ begin create role app_user nologin; exception when duplicate_object then null; end $$;
grant app_user to current_user;

create schema if not exists app;
grant usage on schema public, app to app_user;

create function app.uid() returns text language sql stable
as $$ select nullif(current_setting('app.user_id', true), '') $$;

-- Tables ---------------------------------------------------------------

create table colleges (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  modules text[] not null default '{}',
  fy_start_month int not null default 4 check (fy_start_month between 1 and 12),
  setup_done boolean not null default false,
  created_at timestamptz not null default now()
);

create table halls (
  id uuid primary key default gen_random_uuid(),
  college_id uuid not null references colleges on delete cascade,
  name text not null check (length(trim(name)) > 0),
  rent_single numeric(10,2) not null default 0 check (rent_single >= 0),
  rent_twin numeric(10,2) not null default 0 check (rent_twin >= 0),
  amenity_charge numeric(10,2) not null default 0 check (amenity_charge >= 0),
  unique (college_id, name)
);

create table rooms (
  id uuid primary key default gen_random_uuid(),
  college_id uuid not null references colleges on delete cascade,
  hall_id uuid not null references halls on delete cascade,
  number text not null check (length(trim(number)) > 0),
  type text not null check (type in ('single', 'twin')),
  unique (hall_id, number)
);

create table memberships (
  id uuid primary key default gen_random_uuid(),
  college_id uuid not null references colleges on delete cascade,
  user_id text not null,
  role text not null check (role in ('admin', 'controlling_warden', 'hall_warden', 'hall_clerk', 'student')),
  hall_id uuid references halls on delete cascade,
  name text,
  email text,
  created_at timestamptz not null default now(),
  check ((role in ('hall_warden', 'hall_clerk')) = (hall_id is not null)),
  unique nulls not distinct (college_id, user_id, role, hall_id)
);
create index on memberships (user_id);

create table students (
  id uuid primary key default gen_random_uuid(),
  college_id uuid not null references colleges on delete cascade,
  user_id text,
  name text not null check (length(trim(name)) > 0),
  email text not null check (email like '%_@_%'),
  contact_number text,
  permanent_address text,
  parent_email text,
  admission_note_ref text,
  photo bytea check (octet_length(photo) <= 2097152),
  photo_type text,
  admitted_on date not null default current_date,
  created_at timestamptz not null default now()
);
create unique index on students (college_id, lower(email));

create table allotments (
  id uuid primary key default gen_random_uuid(),
  college_id uuid not null references colleges,
  student_id uuid not null references students,
  room_id uuid not null references rooms,
  hall_id uuid not null references halls,
  start_date date not null default current_date,
  end_date date check (end_date >= start_date),
  created_at timestamptz not null default now()
);
create unique index one_active_allotment on allotments (student_id) where end_date is null;
create index on allotments (room_id) where end_date is null;

create table invites (
  id uuid primary key default gen_random_uuid(),
  college_id uuid not null references colleges on delete cascade,
  email text not null check (email like '%_@_%'),
  role text not null check (role in ('admin', 'controlling_warden', 'hall_warden', 'hall_clerk', 'student')),
  hall_id uuid references halls on delete cascade,
  student_id uuid references students on delete cascade,
  token text not null unique default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  created_by text default app.uid(),
  accepted_at timestamptz,
  created_at timestamptz not null default now(),
  check ((role in ('hall_warden', 'hall_clerk')) = (hall_id is not null)),
  check ((role = 'student') = (student_id is not null))
);

create table audit_log (
  id bigint generated always as identity primary key,
  college_id uuid references colleges on delete cascade,
  actor text,
  via text not null,
  action text not null,
  entity text not null,
  entity_id text,
  details jsonb,
  at timestamptz not null default now()
);
create index on audit_log (college_id, id desc);

-- Role checks (security definer: they read memberships without recursing into its policy)

create function app.has_role(c uuid, roles text[]) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from memberships m
                 where m.college_id = c and m.user_id = app.uid() and m.role = any (roles))
$$;

create function app.has_hall_role(c uuid, h uuid, roles text[]) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from memberships m
                 where m.college_id = c and m.user_id = app.uid() and m.role = any (roles) and m.hall_id = h)
$$;

create function app.is_member(c uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from memberships m where m.college_id = c and m.user_id = app.uid())
$$;

create function app.student_hall(s uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select hall_id from allotments where student_id = s and end_date is null
$$;

-- College-wide staff, or the hall staff of the student's current hall, or any
-- hall staff while the student has no room yet (so a clerk can allot them).
create function app.can_manage_student(c uuid, s uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select app.has_role(c, array['admin', 'controlling_warden'])
      or case when app.student_hall(s) is null
              then app.has_role(c, array['hall_warden', 'hall_clerk'])
              else app.has_hall_role(c, app.student_hall(s), array['hall_warden', 'hall_clerk']) end
$$;

-- Triggers -------------------------------------------------------------

create function app.allotment_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  r rooms;
  taken int;
begin
  select * into r from rooms where id = new.room_id for update;  -- serialises allotments to one room
  if not found then raise exception 'Room not found'; end if;
  if (select college_id from students where id = new.student_id) is distinct from r.college_id then
    raise exception 'Student and room belong to different colleges';
  end if;
  new.college_id := r.college_id;
  new.hall_id := r.hall_id;
  select count(*) into taken from allotments where room_id = r.id and end_date is null;
  if taken >= (case r.type when 'twin' then 2 else 1 end) then
    raise exception 'Room % is full', r.number using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger allotment_before_insert before insert on allotments
  for each row execute function app.allotment_before_insert();

create function app.allotment_before_update() returns trigger language plpgsql as $$
begin
  if (new.student_id, new.room_id, new.hall_id, new.college_id, new.start_date)
     is distinct from (old.student_id, old.room_id, old.hall_id, old.college_id, old.start_date) then
    raise exception 'An allotment can only be ended; allot a new room instead';
  end if;
  return new;
end $$;
create trigger allotment_before_update before update on allotments
  for each row execute function app.allotment_before_update();

create function app.audit() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  row_ jsonb;
  details jsonb;
begin
  if tg_op = 'DELETE' then row_ := to_jsonb(old); else row_ := to_jsonb(new); end if;
  details := case when tg_op = 'UPDATE'
                  then jsonb_build_object('before', to_jsonb(old) - 'photo' - 'token', 'after', row_ - 'photo' - 'token')
                  else row_ - 'photo' - 'token' end;
  insert into audit_log (college_id, actor, via, action, entity, entity_id, details)
  values (case when tg_table_name = 'colleges' then (row_->>'id')::uuid else (row_->>'college_id')::uuid end,
          app.uid(), coalesce(nullif(current_setting('app.via', true), ''), 'system'),
          lower(tg_op), tg_table_name, row_->>'id', details);
  return null;
end $$;

create trigger audit after insert or update or delete on colleges for each row execute function app.audit();
create trigger audit after insert or update or delete on halls for each row execute function app.audit();
create trigger audit after insert or update or delete on rooms for each row execute function app.audit();
create trigger audit after insert or update or delete on memberships for each row execute function app.audit();
create trigger audit after insert or update or delete on students for each row execute function app.audit();
create trigger audit after insert or update or delete on allotments for each row execute function app.audit();
create trigger audit after insert or update or delete on invites for each row execute function app.audit();

create function app.audit_is_append_only() returns trigger language plpgsql as $$
begin
  raise exception 'The audit log cannot be changed';
end $$;
create trigger append_only before update or delete on audit_log
  for each row execute function app.audit_is_append_only();
create trigger append_only_truncate before truncate on audit_log
  for each statement execute function app.audit_is_append_only();

-- Access ---------------------------------------------------------------

grant select, insert, update, delete on colleges, halls, rooms, memberships, students, allotments, invites to app_user;
grant select on audit_log to app_user;
grant execute on all functions in schema app to app_user;

alter table colleges enable row level security;
alter table halls enable row level security;
alter table rooms enable row level security;
alter table memberships enable row level security;
alter table students enable row level security;
alter table allotments enable row level security;
alter table invites enable row level security;
alter table audit_log enable row level security;

create policy read on colleges for select using (app.is_member(id));
create policy admin_update on colleges for update using (app.has_role(id, array['admin']));

create policy read on halls for select using (app.is_member(college_id));
create policy admin_write on halls for all using (app.has_role(college_id, array['admin']))
  with check (app.has_role(college_id, array['admin']));

create policy read on rooms for select using (app.is_member(college_id));
create policy admin_write on rooms for all using (app.has_role(college_id, array['admin']))
  with check (app.has_role(college_id, array['admin'])
              and exists (select 1 from halls h where h.id = hall_id and h.college_id = rooms.college_id));

create policy read on memberships for select
  using (user_id = app.uid() or app.has_role(college_id, array['admin', 'controlling_warden']));
create policy admin_write on memberships for all using (app.has_role(college_id, array['admin']))
  with check (app.has_role(college_id, array['admin']));

create policy read on students for select
  using (user_id = app.uid() or app.can_manage_student(college_id, id));
create policy staff_insert on students for insert
  with check (app.has_role(college_id, array['admin', 'hall_clerk']));
create policy staff_update on students for update
  using (app.can_manage_student(college_id, id) and app.has_role(college_id, array['admin', 'hall_clerk']));

create policy read on allotments for select
  using (app.has_role(college_id, array['admin', 'controlling_warden'])
         or app.has_hall_role(college_id, hall_id, array['hall_warden', 'hall_clerk'])
         or exists (select 1 from students s where s.id = student_id and s.user_id = app.uid()));
create policy staff_write on allotments for insert
  with check (app.has_role(college_id, array['admin'])
              or (app.has_hall_role(college_id, hall_id, array['hall_clerk'])
                  and app.can_manage_student(college_id, student_id)));
create policy staff_end on allotments for update
  using (app.has_role(college_id, array['admin'])
         or app.has_hall_role(college_id, hall_id, array['hall_clerk']));

create policy read on invites for select
  using (app.has_role(college_id, array['admin']) or (role = 'student' and app.has_role(college_id, array['hall_clerk'])));
create policy write on invites for insert
  with check (app.has_role(college_id, array['admin']) or (role = 'student' and app.has_role(college_id, array['hall_clerk'])));
create policy admin_delete on invites for delete using (app.has_role(college_id, array['admin']));

create policy read on audit_log for select using (app.has_role(college_id, array['admin', 'controlling_warden']));
