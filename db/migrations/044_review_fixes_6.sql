-- Fixes from the sixth review.
-- Erasing a student now also redacts blood group and emergency contact from the audit log.
-- An erased student's pending application is withdrawn (two of them used to collide on the
-- one-pending-per-account index and stop the second erase).
-- Store quantities are rounded to two places before the zero check, and item names are unique
-- in a mess regardless of case.

create or replace function app.redact(d jsonb, extra text[]) returns jsonb language sql immutable as $$
  with k(keys) as (select array['email', 'contact_number', 'permanent_address', 'parent_email', 'admission_note_ref', 'photo_type', 'diet', 'guest_phone',
                                'blood_group', 'emergency_contact'] || extra)
  select case when d ? 'before'
    then jsonb_build_object('before', (d->'before') - keys, 'after', (d->'after') - keys, 'redacted', true)
    else (d - keys) || '{"redacted": true}' end
  from k
$$;

create or replace function app.forget_application() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update applications set status = case when status = 'pending' then 'withdrawn' else status end, name = 'Erased', email = 'erased-' || id || '@invalid', user_id = 'erased', contact_number = null, parent_email = null,
         permanent_address = null, preference = null, note = null, decision_note = null
  where student_id = new.id or (user_id = old.user_id and college_id = new.college_id);
  return null;
end $$;

-- A receipt (positive) or an issue (negative). An issue may not take the balance below zero.
create or replace function app.move_stock(item uuid, qty_ numeric, note_ text, on_ date) returns uuid
language plpgsql security definer set search_path = public as $$
declare x stock_items; bal numeric; id_ uuid;
begin
  qty_ := round(qty_, 2);
  if qty_ = 0 then raise exception 'Give a quantity of at least 0.01' using errcode = 'check_violation'; end if;
  select * into x from stock_items where id = item for update;
  if x.id is null or not app.keeps_store(x.mess_id) then raise exception 'Only the mess manager can change the store' using errcode = '42501'; end if;
  if on_ > app.today() or on_ < app.today() - 31 then raise exception 'Use a date in the last month' using errcode = 'check_violation'; end if;
  select coalesce(sum(qty), 0) into bal from stock_moves where item_id = item;
  if bal + qty_ < 0 then raise exception 'Only % % in the store', trim_scale(bal), x.unit using errcode = 'check_violation'; end if;
  insert into stock_moves (college_id, item_id, qty, note, on_date) values (x.college_id, item, qty_, nullif(trim(note_), ''), on_) returning id into id_;
  return id_;
end $$;

create unique index stock_items_name_ci on stock_items (mess_id, lower(name));

revoke execute on all functions in schema app from public;
