-- Blood group and an emergency contact, printed on the hall ID card and kept with the record.
-- Same visibility as the other contact details. Erasing a student clears them.
alter table students
  add column blood_group text check (blood_group is null or blood_group in ('A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-')),
  add column emergency_contact text check (emergency_contact is null or length(emergency_contact) <= 120);

create function app.forget_emergency_details() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update students set blood_group = null, emergency_contact = null where id = new.id;
  return null;
end $$;
create trigger forget_emergency_details after update of erased_at on students
  for each row when (new.erased_at is not null and old.erased_at is null) execute function app.forget_emergency_details();

revoke execute on all functions in schema app from public;
