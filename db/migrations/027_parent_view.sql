-- A read-only page for a parent: room, dues, recent leave and night absences, no contact
-- details. Parents have no account, so the link is the key: long, random, one live link per
-- student, gone after 30 days, withdrawable by the student or the hall office.
create table parent_links (
  id uuid primary key default gen_random_uuid(),
  college_id uuid not null references colleges,
  student_id uuid not null references students,
  token text not null unique default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  created_by text not null default app.uid(),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 days',
  revoked_at timestamptz
);
create unique index one_parent_link on parent_links (student_id) where revoked_at is null;
alter table parent_links enable row level security;
create policy read on parent_links for select using (
  app.can_manage_student(college_id, student_id) or exists (select 1 from students s where s.id = student_id and s.user_id = app.uid()));
grant select on parent_links to app_user;
create trigger audit after insert or update on parent_links for each row execute function app.audit();

create function app.may_share_with_parent(s uuid) returns uuid  -- the college, if the caller may
language plpgsql stable security definer set search_path = public as $$
declare st students;
begin
  select * into st from students where id = s;
  if st.id is null or st.erased_at is not null
     or not (st.user_id = app.uid() or (app.can_manage_student(st.college_id, s) and app.has_role(st.college_id, array['admin', 'controlling_warden', 'hall_warden', 'hall_clerk']))) then
    raise exception 'Only the student or the hall office can share this' using errcode = '42501';
  end if;
  return st.college_id;
end $$;

create function app.make_parent_link(s uuid) returns text
language plpgsql security definer set search_path = public as $$
declare c uuid := app.may_share_with_parent(s); t text;
begin
  update parent_links set revoked_at = now() where student_id = s and revoked_at is null;
  insert into parent_links (college_id, student_id) values (c, s) returning token into t;
  return t;
end $$;

create function app.revoke_parent_link(s uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform app.may_share_with_parent(s);
  update parent_links set revoked_at = now() where student_id = s and revoked_at is null;
end $$;

-- What the parent sees. Called by the server with no signed-in user, so it is not granted to app_user.
create function app.parent_view(t text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare l parent_links; st students;
begin
  select * into l from parent_links where token = t and revoked_at is null and expires_at > now();
  if l.id is null then return null; end if;
  select * into st from students where id = l.student_id and erased_at is null;
  if st.id is null then return null; end if;
  return jsonb_build_object(
    'college', (select name from colleges where id = st.college_id),
    'student', st.name,
    'expires_at', l.expires_at,
    'room', (select jsonb_build_object('hall', h.name, 'room', r.number, 'since', a.start_date) from allotments a join halls h on h.id = a.hall_id join rooms r on r.id = a.room_id
             where a.student_id = st.id and a.end_date is null),
    'due', (select coalesce(sum(b), 0) from (select greatest(sum(amount), 0) b from ledger where student_id = st.id group by month) x),
    'leaves', (select coalesce(jsonb_agg(jsonb_build_object('from', from_date, 'to', to_date, 'status', status, 'out', out_at, 'in', in_at) order by from_date desc), '[]')
               from leaves where student_id = st.id and to_date >= app.today() - 90 and status in ('approved', 'pending', 'awaiting_parent')),
    'absences', (select coalesce(jsonb_agg(r.on_date order by r.on_date desc), '[]') from roll_marks m join roll_calls r on r.id = m.roll_call_id
                 where m.student_id = st.id and m.status = 'absent' and r.on_date > app.today() - 30 and not app.on_leave_night(st.id, r.on_date)));
end $$;

revoke execute on function app.parent_view(text) from public, app_user;
grant execute on function app.may_share_with_parent(uuid), app.make_parent_link(uuid), app.revoke_parent_link(uuid) to app_user;
revoke execute on all functions in schema app from public;
