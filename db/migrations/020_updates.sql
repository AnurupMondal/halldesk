-- Updates: short in-app messages to a student when something of theirs changes (there is no
-- email or SMS provider). Written by triggers only; each person reads and clears their own.
create table updates (
  id uuid primary key default gen_random_uuid(),
  college_id uuid not null references colleges,
  user_id text not null,
  title text not null,
  body text,
  link text,  -- a path inside the college, such as /leave
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index on updates (user_id, college_id, created_at desc);
alter table updates enable row level security;
create policy mine on updates for select using (user_id = app.uid());
create policy mark_read on updates for update using (user_id = app.uid()) with check (user_id = app.uid());
grant select on updates to app_user;
grant update (read_at) on updates to app_user;

-- To the student's own account, if they have one yet.
create function app.tell_student(s uuid, title_ text, body_ text, link_ text) returns void
language sql security definer set search_path = public as $$
  insert into updates (college_id, user_id, title, body, link)
  select college_id, user_id, title_, body_, link_ from students where id = s and user_id is not null
$$;

create function app.updates_on_leave() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status is distinct from old.status and new.status in ('approved', 'rejected') then
    perform app.tell_student(new.student_id,
      case when new.status = 'approved' then 'Leave approved' else 'Leave not approved' end,
      to_char(new.from_date, 'DD Mon') || ' to ' || to_char(new.to_date, 'DD Mon') || coalesce(': ' || new.decision_note, ''), '/leave');
  end if;
  return null;
end $$;
create trigger updates after update on leaves for each row execute function app.updates_on_leave();

create function app.updates_on_atr() returns trigger
language plpgsql security definer set search_path = public as $$
declare c complaints;
begin
  select * into c from complaints where id = new.complaint_id;
  perform app.tell_student(c.student_id,
    case new.status_after when 'closed' then 'Complaint closed' else 'Update on your complaint' end,
    c.title || ': ' || left(new.body, 200), '/complaints/' || c.id);
  return null;
end $$;
create trigger updates after insert on atrs for each row execute function app.updates_on_atr();

create function app.updates_on_room_request() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status is distinct from old.status and new.status in ('approved', 'declined') then
    perform app.tell_student(new.student_id,
      case when new.status = 'approved' then 'Room change approved' else 'Room change declined' end,
      new.wants || coalesce(': ' || new.note, ''), '');
  end if;
  return null;
end $$;
create trigger updates after update on room_requests for each row execute function app.updates_on_room_request();

create function app.updates_on_payment() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform app.tell_student(new.student_id, 'Payment received',
    '₹' || to_char(new.amount, 'FM99,99,99,990.00') || ', receipt ' || new.receipt_no || '/' || new.fy, '/receipts/' || new.id);
  return null;
end $$;
create trigger updates after insert on payments for each row execute function app.updates_on_payment();

revoke execute on function app.tell_student(uuid, text, text, text), app.updates_on_leave(), app.updates_on_atr(),
  app.updates_on_room_request(), app.updates_on_payment() from public, app_user;
revoke execute on all functions in schema app from public;
