-- Erasing a former student's personal details once they have left and owe nothing (India's
-- DPDP Act: keep personal data only while its purpose lasts). The name stays, because receipts,
-- the ledger and audit records must be kept for the accounts; contact details, address, parent
-- email, admission reference, photo and diet go, and their account is unlinked.
alter table students add column erased_at timestamptz;

-- The audit log stays append-only, with one exception: while erase_student runs it may strip
-- that student's personal fields from earlier entries (only the details column changes).
-- app_user cannot write to the audit log at all, so only owner-run functions get here.
create or replace function app.audit_is_append_only() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' and current_setting('app.redacting', true) = 'yes'
     and (new.id, new.college_id, new.actor, new.via, new.action, new.entity, new.entity_id, new.at)
         is not distinct from (old.id, old.college_id, old.actor, old.via, old.action, old.entity, old.entity_id, old.at) then
    return new;
  end if;
  raise exception 'The audit log cannot be changed';
end $$;

create function app.redact(d jsonb) returns jsonb language sql immutable as $$
  select case when d ? 'before'
    then jsonb_build_object('before', (d->'before') - array['email', 'contact_number', 'permanent_address', 'parent_email', 'admission_note_ref', 'photo_type', 'diet', 'guest_phone'],
                            'after', (d->'after') - array['email', 'contact_number', 'permanent_address', 'parent_email', 'admission_note_ref', 'photo_type', 'diet', 'guest_phone'], 'redacted', true)
    else (d - array['email', 'contact_number', 'permanent_address', 'parent_email', 'admission_note_ref', 'photo_type', 'diet', 'guest_phone']) || '{"redacted": true}' end
$$;

create function app.erase_student(s uuid) returns void
language plpgsql security definer set search_path = public as $$
declare st students;
begin
  select * into st from students where id = s for update;
  if st.id is null or not app.has_role(st.college_id, array['admin']) then raise exception 'Only the college admin can erase a student''s details' using errcode = '42501'; end if;
  if st.erased_at is not null then raise exception 'Already erased' using errcode = 'check_violation'; end if;
  if exists (select 1 from allotments where student_id = s and end_date is null) then
    raise exception 'Vacate their room first' using errcode = 'check_violation';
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
  update guest_bookings set guest_phone = null where student_id = s;
  perform set_config('app.redacting', 'yes', true);
  update audit_log set details = app.redact(details)
  where college_id = st.college_id and (
    (entity = 'students' and entity_id = s::text)
    or (entity in ('invites', 'guest_bookings') and s::text in (details->>'student_id', details->'before'->>'student_id', details->'after'->>'student_id'))
    or (entity = 'memberships' and st.user_id is not null and st.user_id in (details->>'user_id', details->'before'->>'user_id', details->'after'->>'user_id')
        and 'student' in (details->>'role', details->'before'->>'role')));
  perform set_config('app.redacting', '', true);
end $$;
revoke execute on function app.redact(jsonb) from public;
grant execute on function app.erase_student(uuid) to app_user;
revoke execute on all functions in schema app from public;
