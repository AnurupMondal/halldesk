-- Fixes from the third review.
-- Guest rooms: a student may cancel only before the stay starts (cancelling afterwards would wipe
-- out an unpaid fee, which is not in the ledger), and deciding locks the booking so a confirmation
-- cannot overwrite a cancellation made at the same moment, nor confirm dates already past.
-- Erasing: refused while the last month of the stay is unbilled or a confirmed guest room is
-- unpaid; guest and visitor names tied to the student are erased too.

create or replace function app.decide_guest_booking(b uuid, confirm boolean, note_ text) returns void
language plpgsql security definer set search_path = public as $$
declare q guest_bookings;
begin
  select * into q from guest_bookings where id = b;
  if q.id is null or not app.runs_hall(q.college_id, q.hall_id) then raise exception 'Only the hall office can decide guest rooms' using errcode = '42501'; end if;
  perform 1 from guest_rooms where id = q.guest_room_id for update;  -- one decision per room at a time
  select * into q from guest_bookings where id = b for update;
  if q.status <> 'requested' then raise exception 'This request has already been decided or withdrawn' using errcode = 'check_violation'; end if;
  if confirm and q.to_date <= app.today() then raise exception 'Those dates are past' using errcode = 'check_violation'; end if;
  if confirm and exists (select 1 from guest_bookings o where o.guest_room_id = q.guest_room_id and o.status = 'confirmed'
                         and o.from_date < q.to_date and q.from_date < o.to_date) then
    raise exception 'The room is already taken for some of those nights' using errcode = 'check_violation';
  end if;
  if not confirm and coalesce(trim(note_), '') = '' then raise exception 'Say why it is declined' using errcode = 'check_violation'; end if;
  update guest_bookings set status = case when confirm then 'confirmed' else 'declined' end, note = nullif(trim(note_), ''),
         decided_by = app.uid(), decided_at = now() where id = b and status = 'requested';
end $$;

create or replace function app.cancel_guest_booking(b uuid) returns void
language plpgsql security definer set search_path = public as $$
declare q guest_bookings;
begin
  select * into q from guest_bookings where id = b for update;
  if q.id is null or not (app.runs_hall(q.college_id, q.hall_id) or q.student_id = app.my_student(q.college_id)) then
    raise exception 'No such booking of yours' using errcode = '42501';
  end if;
  if q.status not in ('requested', 'confirmed') then raise exception 'This booking is already closed' using errcode = 'check_violation'; end if;
  if q.paid_on is not null then raise exception 'The fee has been paid: ask the hall office to refund it first' using errcode = 'check_violation'; end if;
  if q.status = 'confirmed' and q.from_date <= app.today() and not app.runs_hall(q.college_id, q.hall_id) then
    raise exception 'The stay has started: ask the hall office' using errcode = 'check_violation';
  end if;
  update guest_bookings set status = 'cancelled' where id = b;
end $$;

drop function app.redact(jsonb);
create function app.redact(d jsonb, extra text[]) returns jsonb language sql immutable as $$
  with k(keys) as (select array['email', 'contact_number', 'permanent_address', 'parent_email', 'admission_note_ref', 'photo_type', 'diet', 'guest_phone'] || extra)
  select case when d ? 'before'
    then jsonb_build_object('before', (d->'before') - keys, 'after', (d->'after') - keys, 'redacted', true)
    else (d - keys) || '{"redacted": true}' end
  from k
$$;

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
  update visitors set name = 'Erased', phone = null where student_id = s;
  perform set_config('app.redacting', 'yes', true);
  update audit_log set details = app.redact(details, case when entity in ('guest_bookings', 'visitors') then array['guest_name', 'relation', 'name', 'phone'] else '{}' end)
  where college_id = st.college_id and (
    (entity = 'students' and entity_id = s::text)
    or (entity in ('invites', 'guest_bookings', 'visitors') and s::text in (details->>'student_id', details->'before'->>'student_id', details->'after'->>'student_id'))
    or (entity = 'memberships' and st.user_id is not null and st.user_id in (details->>'user_id', details->'before'->>'user_id', details->'after'->>'user_id')
        and 'student' in (details->>'role', details->'before'->>'role')));
  perform set_config('app.redacting', '', true);
end $$;

revoke execute on function app.redact(jsonb, text[]) from public;
revoke execute on all functions in schema app from public;
