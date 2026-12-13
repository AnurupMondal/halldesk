-- Notices students must confirm they have read (a rule change, a fee circular). The audience is
-- the current residents of the notice's hall, or of the whole college for a college notice.
alter table notices add column needs_ack boolean not null default false;

create table notice_acks (
  notice_id uuid not null references notices on delete cascade,
  student_id uuid not null references students,
  acked_at timestamptz not null default now(),
  primary key (notice_id, student_id)
);
alter table notice_acks enable row level security;
create policy read on notice_acks for select using (
  exists (select 1 from students s where s.id = student_id and s.user_id = app.uid())
  or exists (select 1 from notices n where n.id = notice_id and app.can_post_notice(n.college_id, n.hall_id)));
grant select on notice_acks to app_user;

create function app.ack_notice(n uuid) returns void
language plpgsql security definer set search_path = public as $$
declare x notices; me uuid;
begin
  select * into x from notices where id = n;
  me := app.my_student(x.college_id);
  if x.id is null or me is null or not app.can_read_notice(x.college_id, x.hall_id) then raise exception 'No such notice for you' using errcode = '42501'; end if;
  if not x.needs_ack then raise exception 'This notice does not ask for confirmation' using errcode = 'check_violation'; end if;
  insert into notice_acks (notice_id, student_id) values (n, me) on conflict do nothing;
end $$;

-- Who in the audience has and has not read it: for those who may post the notice.
create function app.notice_readers(n uuid)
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
    where a.end_date is null and a.college_id = x.college_id and (x.hall_id is null or a.hall_id = x.hall_id)
    order by k.acked_at is not null, h.name, length(r.number), r.number, s.name;
end $$;

grant execute on function app.ack_notice(uuid), app.notice_readers(uuid) to app_user;
revoke execute on all functions in schema app from public;
