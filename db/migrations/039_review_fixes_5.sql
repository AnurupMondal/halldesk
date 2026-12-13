-- Fixes from the fifth review.
-- Applications: no deciding your own; re-check at admission that the applicant is not staff;
-- at most three applications a week per account; declining or withdrawing drops the contact
-- details; erasing a student clears the name, note and account link of their applications.
-- Expected visitors: only a stay that ends with no room left in that hall cancels them
-- (a move to another room in the same hall no longer does), checked at commit like withdraw_on_vacate.

create or replace function app.decide_application(a uuid, admit boolean, note_ text) returns uuid
language plpgsql security definer set search_path = public as $$
declare x applications; s uuid; uname text;
begin
  select * into x from applications where id = a for update;
  if x.id is null or not app.has_role(x.college_id, array['admin', 'hall_clerk']) then raise exception 'Only the admin or a hall clerk can admit students' using errcode = '42501'; end if;
  if x.status <> 'pending' then raise exception 'This application has already been decided or withdrawn' using errcode = 'check_violation'; end if;
  if x.user_id = app.uid() then raise exception 'You cannot decide your own application' using errcode = '42501'; end if;
  if not admit then
    if coalesce(trim(note_), '') = '' then raise exception 'Say why it is declined' using errcode = 'check_violation'; end if;
    -- Keep only what explains the decision; the contact details are not needed once declined.
    update applications set status = 'declined', decision_note = trim(note_), decided_by = app.uid(), decided_at = now(),
           contact_number = null, parent_email = null, permanent_address = null, note = null where id = a;
    return null;
  end if;
  if exists (select 1 from memberships where college_id = x.college_id and user_id = x.user_id and role <> 'student') then
    raise exception 'This applicant now works at the college' using errcode = 'check_violation';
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

create or replace function app.apply_for_hall(t text, name_ text, phone_ text, parent_ text, address_ text, pref_ text, note_ text) returns uuid
language plpgsql security definer set search_path = public as $$
declare c uuid; mail text; id_ uuid;
begin
  select id into c from colleges where apply_token = t;
  if c is null then raise exception 'Applications are closed or this link is not valid' using errcode = 'check_violation'; end if;
  select email into mail from "user" where id = app.uid();
  if mail is null then raise exception 'Sign in to apply' using errcode = '42501'; end if;
  if exists (select 1 from memberships where college_id = c and user_id = app.uid() and role <> 'student') then
    raise exception 'You already work at this college' using errcode = 'check_violation';
  end if;
  if exists (select 1 from students where college_id = c and (user_id = app.uid() or lower(email) = lower(mail))) then
    raise exception 'You already have a student record here' using errcode = 'check_violation';
  end if;
  if (select count(*) from applications where college_id = c and user_id = app.uid() and created_at > now() - interval '7 days') >= 3 then
    raise exception 'You have applied three times this week; ask the hall office' using errcode = 'check_violation';
  end if;
  if exists (select 1 from applications where college_id = c and user_id = app.uid() and status = 'pending') then
    raise exception 'You have already applied; the hall office will reply' using errcode = 'check_violation';
  end if;
  insert into applications (college_id, user_id, name, email, contact_number, parent_email, permanent_address, preference, note)
  values (c, app.uid(), trim(name_), lower(mail), nullif(trim(phone_), ''), lower(nullif(trim(parent_), '')), nullif(trim(address_), ''),
          nullif(trim(pref_), ''), nullif(trim(note_), '')) returning id into id_;
  return id_;
end $$;

create or replace function app.withdraw_application(a uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update applications set status = 'withdrawn', contact_number = null, parent_email = null, permanent_address = null, note = null
  where id = a and user_id = app.uid() and status = 'pending';
  if not found then raise exception 'No open application of yours' using errcode = 'check_violation'; end if;
end $$;

create or replace function app.forget_application() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update applications set name = 'Erased', email = 'erased-' || id || '@invalid', user_id = 'erased', contact_number = null, parent_email = null,
         permanent_address = null, preference = null, note = null, decision_note = null
  where student_id = new.id or (user_id = old.user_id and college_id = new.college_id);
  return null;
end $$;

drop trigger cancel_expected_on_move on allotments;
create or replace function app.cancel_expected_on_move() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.end_date is not null and not exists (select 1 from allotments where student_id = new.student_id and hall_id = new.hall_id and end_date is null) then
    update expected_visits set cancelled_at = now()
    where student_id = new.student_id and hall_id = new.hall_id and visit_id is null and cancelled_at is null;
  end if;
  return null;
end $$;
create constraint trigger cancel_expected_on_move after update of end_date on allotments
  deferrable initially deferred for each row execute function app.cancel_expected_on_move();

revoke execute on all functions in schema app from public;
