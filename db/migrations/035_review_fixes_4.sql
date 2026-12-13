-- Fixes from the fourth review.
-- Notices: the audience is current residents who have joined the app (others can never confirm),
-- and only their confirmations count (lib/life.ts uses the same rule).
-- Expected visitors: pending visits are cancelled when the student's stay ends (a move or
-- vacating), and arrival re-checks that the student still lives in that hall.
-- Erasing: the late-entry reason and the visitor's purpose are cleared and redacted too.
-- Applications: staff of the college cannot apply to it.

create or replace function app.notice_readers(n uuid)
returns table (student_id uuid, name text, hall text, room text, acked_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare x notices;
begin
  select * into x from notices where id = n;
  if x.id is null or not app.can_post_notice(x.college_id, x.hall_id) then raise exception 'Only whoever can post this notice can see who read it' using errcode = '42501'; end if;
  return query
    select s.id, s.name, h.name, r.number, k.acked_at
    from allotments a join students s on s.id = a.student_id join halls h on h.id = a.hall_id join rooms r on r.id = a.room_id
    left join notice_acks k on k.notice_id = n and k.student_id = s.id
    where a.end_date is null and a.college_id = x.college_id and (x.hall_id is null or a.hall_id = x.hall_id) and s.user_id is not null
    order by k.acked_at is not null, h.name, length(r.number), r.number, s.name;
end $$;

create or replace function app.arrive_expected_visit(e uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare x expected_visits; v uuid;
begin
  select * into x from expected_visits where id = e for update;
  if x.id is null or not app.runs_hall(x.college_id, x.hall_id) then raise exception 'Only the hall office can sign visitors in' using errcode = '42501'; end if;
  if x.cancelled_at is not null then raise exception 'The student cancelled this visit' using errcode = 'check_violation'; end if;
  if x.visit_id is not null then raise exception 'Already signed in' using errcode = 'check_violation'; end if;
  if x.on_date <> app.today() then raise exception 'This visitor is expected on another day' using errcode = 'check_violation'; end if;
  if not exists (select 1 from allotments where student_id = x.student_id and hall_id = x.hall_id and end_date is null) then
    raise exception 'The student no longer lives in this hall' using errcode = 'check_violation';
  end if;
  insert into visitors (college_id, hall_id, name, phone, student_id, purpose, recorded_by)
  values (x.college_id, x.hall_id, x.name, x.phone, x.student_id, coalesce(x.note, 'Expected visitor'), app.uid()) returning id into v;
  update expected_visits set visit_id = v where id = e;
  return v;
end $$;

create function app.cancel_expected_on_move() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update expected_visits set cancelled_at = now()
  where student_id = new.student_id and hall_id = new.hall_id and visit_id is null and cancelled_at is null;
  return null;
end $$;
create trigger cancel_expected_on_move after update of end_date on allotments
  for each row when (old.end_date is null and new.end_date is not null) execute function app.cancel_expected_on_move();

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
  if exists (select 1 from applications where college_id = c and user_id = app.uid() and status = 'pending') then
    raise exception 'You have already applied; the hall office will reply' using errcode = 'check_violation';
  end if;
  insert into applications (college_id, user_id, name, email, contact_number, parent_email, permanent_address, preference, note)
  values (c, app.uid(), trim(name_), lower(mail), nullif(trim(phone_), ''), lower(nullif(trim(parent_), '')), nullif(trim(address_), ''),
          nullif(trim(pref_), ''), nullif(trim(note_), '')) returning id into id_;
  return id_;
end $$;

create or replace function app.erase_student(s uuid) returns void
language plpgsql security definer set search_path = public as $$
declare st students;
begin
  select * into st from students where id = s for update;
  if st.id is null or not app.has_role(st.college_id, array['admin']) then raise exception 'Only the college admin can erase a student''s details' using errcode = '42501'; end if;
  if st.erased_at is not null then raise exception 'Already erased' using errcode = 'check_violation'; end if;
  if exists (select 1 from allotments where student_id = s and end_date is null) then
    raise exception 'Vacate their room first' using errcode = 'check_violation';
  end if;
  -- The last month of their stay must be billed, or the month-end run would charge someone already erased.
  if exists (select 1 from colleges where id = st.college_id and 'charges' = any(modules))
     and exists (select 1 from allotments a where a.student_id = s and a.end_date = (select max(end_date) from allotments where student_id = s)
                 and not exists (select 1 from bill_runs r where r.hall_id = a.hall_id and r.month = date_trunc('month', a.end_date)::date and r.reopened_at is null)) then
    raise exception 'Their last month in the hall is not billed yet: finalise that month''s bill first' using errcode = 'check_violation';
  end if;
  if exists (select 1 from guest_bookings where student_id = s and status = 'confirmed' and paid_on is null) then
    raise exception 'They have a confirmed guest room not paid for: settle or cancel it first' using errcode = 'check_violation';
  end if;
  if exists (select 1 from ledger where student_id = s group by month having sum(amount) > 0) then
    raise exception 'They still owe money, so their record is needed until it is paid' using errcode = 'check_violation';
  end if;
  delete from invites where student_id = s;
  if st.user_id is not null then
    delete from memberships where college_id = st.college_id and user_id = st.user_id and role = 'student';
    delete from updates where college_id = st.college_id and user_id = st.user_id;
  end if;
  update students set email = 'erased-' || id || '@invalid', contact_number = null, permanent_address = null, parent_email = null,
         admission_note_ref = null, photo = null, photo_type = null, diet = null, user_id = null, erased_at = now()
  where id = s;
  update guest_bookings set status = 'cancelled' where student_id = s and status = 'requested';
  update guest_bookings set guest_name = 'Erased', relation = 'Erased', guest_phone = null where student_id = s;
  update visitors set name = 'Erased', phone = null, purpose = null where student_id = s;
  update late_entries set reason = null where student_id = s and reason is not null;
  perform set_config('app.redacting', 'yes', true);
  update audit_log set details = app.redact(details, case when entity in ('guest_bookings', 'visitors') then array['guest_name', 'relation', 'name', 'phone', 'purpose'] when entity = 'late_entries' then array['reason'] else '{}' end)
  where college_id = st.college_id and (
    (entity = 'students' and entity_id = s::text)
    or (entity in ('invites', 'guest_bookings', 'visitors', 'late_entries') and s::text in (details->>'student_id', details->'before'->>'student_id', details->'after'->>'student_id'))
    or (entity = 'memberships' and st.user_id is not null and st.user_id in (details->>'user_id', details->'before'->>'user_id', details->'after'->>'user_id')
        and 'student' in (details->>'role', details->'before'->>'role')));
  perform set_config('app.redacting', '', true);
end $$;

revoke execute on all functions in schema app from public;
