-- A student may correct their own phone number and address. Nothing else: the parent email
-- receives leave approval links, so a student who could change it could approve their own leave.
create function app.update_my_contact(c uuid, phone text, address text) returns void
language plpgsql security definer set search_path = public as $$
declare st uuid := app.my_student(c);
begin
  if st is null then raise exception 'Only a student of this college can change their contact details' using errcode = '42501'; end if;
  if phone is not null and phone !~ '^[0-9+() -]{6,20}$' then raise exception 'That phone number does not look right' using errcode = 'check_violation'; end if;
  if length(address) > 500 then raise exception 'The address is too long' using errcode = 'check_violation'; end if;
  update students set contact_number = nullif(trim(phone), ''), permanent_address = nullif(trim(address), '') where id = st;
end $$;
grant execute on function app.update_my_contact(uuid, text, text) to app_user;
revoke execute on all functions in schema app from public;
