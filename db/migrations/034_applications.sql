-- Applying for a hall seat online. The admin switches applications on, which makes a link to
-- share; an applicant signs in (so the email is theirs), fills the form, and the hall office
-- admits or declines. Admitting creates the student record already linked to their account.
alter table colleges add column apply_token text unique;

create table applications (
  id uuid primary key default gen_random_uuid(),
  college_id uuid not null references colleges,
  user_id text not null,
  name text not null check (length(trim(name)) between 1 and 120),
  email text not null,
  contact_number text check (contact_number is null or contact_number ~ '^[0-9+() -]{6,20}$'),
  parent_email text check (parent_email is null or parent_email like '%_@_%'),
  permanent_address text check (permanent_address is null or length(permanent_address) <= 500),
  preference text check (preference is null or length(preference) <= 200),
  note text check (note is null or length(note) <= 1000),
  status text not null default 'pending' check (status in ('pending', 'admitted', 'declined', 'withdrawn')),
  decision_note text, decided_by text, decided_at timestamptz,
  student_id uuid references students,
  created_at timestamptz not null default now()
);
create unique index one_open_application on applications (college_id, user_id) where status = 'pending';
alter table applications enable row level security;
create policy read on applications for select using (
  user_id = app.uid() or app.has_role(college_id, array['admin', 'hall_clerk', 'controlling_warden']));
grant select on applications to app_user;
create trigger module_guard before insert on applications for each row execute function app.module_guard('admission');

create function app.set_applications(c uuid, open_ boolean) returns text
language plpgsql security definer set search_path = public as $$
declare t text;
begin
  if not app.has_role(c, array['admin']) then raise exception 'Only the college admin can open or close applications' using errcode = '42501'; end if;
  update colleges set apply_token = case when open_ then coalesce(apply_token, replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')) end
  where id = c returning apply_token into t;
  return t;
end $$;

-- What the applicant sees before applying: the college's name, and their own application if any.
create function app.application_form(t text)
returns table (college_id uuid, college text, already_student boolean, application_id uuid, status text, decision_note text)
language sql stable security definer set search_path = public as $$
  select c.id, c.name, exists (select 1 from students s where s.college_id = c.id and s.user_id = app.uid()),
         a.id, a.status, a.decision_note
  from colleges c left join lateral (select * from applications a where a.college_id = c.id and a.user_id = app.uid() order by a.created_at desc limit 1) a on true
  where c.apply_token = t and app.uid() is not null
$$;

create function app.apply_for_hall(t text, name_ text, phone_ text, parent_ text, address_ text, pref_ text, note_ text) returns uuid
language plpgsql security definer set search_path = public as $$
declare c uuid; mail text; id_ uuid;
begin
  select id into c from colleges where apply_token = t;
  if c is null then raise exception 'Applications are closed or this link is not valid' using errcode = 'check_violation'; end if;
  select email into mail from "user" where id = app.uid();
  if mail is null then raise exception 'Sign in to apply' using errcode = '42501'; end if;
  if exists (select 1 from students where college_id = c and (user_id = app.uid() or lower(email) = lower(mail))) then
    raise exception 'You already have a student record here' using errcode = 'check_violation';
  end if;
  if exists (select 1 from applications where college_id = c and user_id = app.uid() and status = 'pending') then
    raise exception 'You have already applied; the hall office will reply' using errcode = 'check_violation';
  end if;
  insert into applications (college_id, user_id, name, email, contact_number, parent_email, permanent_address, preference, note)
  values (c, app.uid(), trim(name_), lower(mail), nullif(trim(phone_), ''), lower(nullif(trim(parent_), '')), nullif(trim(address_), ''),
          nullif(trim(pref_), ''), nullif(trim(note_), '')) returning id into id_;
  return id_;
end $$;

create function app.withdraw_application(a uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update applications set status = 'withdrawn' where id = a and user_id = app.uid() and status = 'pending';
  if not found then raise exception 'No open application of yours' using errcode = 'check_violation'; end if;
end $$;

create function app.decide_application(a uuid, admit boolean, note_ text) returns uuid
language plpgsql security definer set search_path = public as $$
declare x applications; s uuid; uname text;
begin
  select * into x from applications where id = a for update;
  if x.id is null or not app.has_role(x.college_id, array['admin', 'hall_clerk']) then raise exception 'Only the admin or a hall clerk can admit students' using errcode = '42501'; end if;
  if x.status <> 'pending' then raise exception 'This application has already been decided or withdrawn' using errcode = 'check_violation'; end if;
  if not admit then
    if coalesce(trim(note_), '') = '' then raise exception 'Say why it is declined' using errcode = 'check_violation'; end if;
    update applications set status = 'declined', decision_note = trim(note_), decided_by = app.uid(), decided_at = now() where id = a;
    return null;
  end if;
  if exists (select 1 from students where college_id = x.college_id and (user_id = x.user_id or lower(email) = x.email)) then
    raise exception 'There is already a student record with this account or email' using errcode = 'check_violation';
  end if;
  insert into students (college_id, name, email, contact_number, parent_email, permanent_address, user_id)
  values (x.college_id, x.name, x.email, x.contact_number, x.parent_email, x.permanent_address, x.user_id) returning id into s;
  select name into uname from "user" where id = x.user_id;
  insert into memberships (college_id, user_id, role, name, email) values (x.college_id, x.user_id, 'student', coalesce(uname, x.name), x.email)
  on conflict do nothing;
  update applications set status = 'admitted', student_id = s, decision_note = nullif(trim(note_), ''), decided_by = app.uid(), decided_at = now() where id = a;
  return s;
end $$;

-- Not audited: an admission shows in the audit log as the new student record. Erasing a student
-- clears their application's personal details too.
create function app.forget_application() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update applications set email = 'erased-' || id || '@invalid', contact_number = null, parent_email = null, permanent_address = null,
         preference = null, note = null where student_id = new.id or (user_id = old.user_id and college_id = new.college_id);
  return null;
end $$;
create trigger forget_application after update of erased_at on students
  for each row when (new.erased_at is not null and old.erased_at is null) execute function app.forget_application();

grant execute on function app.set_applications(uuid, boolean), app.application_form(text), app.apply_for_hall(text, text, text, text, text, text, text),
  app.withdraw_application(uuid), app.decide_application(uuid, boolean, text) to app_user;
revoke execute on all functions in schema app from public;
