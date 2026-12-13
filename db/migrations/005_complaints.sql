-- Piece 4: complaints and Action Taken Reports (ATRs).
-- Students file; wardens answer with ATRs that move the status. Complaints about staff
-- behaviour are seen only by wardens, never by the mess manager or the clerk.

create table complaints (
  id uuid primary key default gen_random_uuid(),
  college_id uuid not null references colleges,
  student_id uuid not null references students,
  hall_id uuid not null references halls,
  mess_id uuid references messes,  -- the hall's mess when filed, for mess complaints
  category text not null check (category in ('repair', 'mess', 'staff', 'other')),
  title text not null check (length(trim(title)) between 1 and 120),
  details text,
  photo bytea check (octet_length(photo) <= 2097152),
  photo_type text,
  status text not null default 'open' check (status in ('open', 'in_progress', 'closed')),
  created_at timestamptz not null default now(),
  closed_at timestamptz,
  check ((category = 'mess') = (mess_id is not null))
);
create index on complaints (college_id, status, created_at desc);

create table atrs (
  id uuid primary key default gen_random_uuid(),
  complaint_id uuid not null references complaints,
  college_id uuid not null references colleges,
  body text not null check (length(trim(body)) > 0),
  status_after text not null check (status_after in ('open', 'in_progress', 'closed')),
  created_by text not null default app.uid(),
  created_at timestamptz not null default now()
);
create index on atrs (complaint_id, created_at);

create trigger append_only before update or delete on atrs for each row execute function app.money_is_append_only();

-- Who may read a complaint, used by the policies and the functions.
create function app.can_see_complaint(x complaints) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from students s where s.id = x.student_id and s.user_id = app.uid())
      or app.has_role(x.college_id, array['controlling_warden'])
      or app.has_hall_role(x.college_id, x.hall_id, array['hall_warden'])
      or (x.category <> 'staff' and (app.has_role(x.college_id, array['admin'])
                                     or app.has_hall_role(x.college_id, x.hall_id, array['hall_clerk'])))
      or (x.category = 'mess' and app.has_mess_role(x.college_id, x.mess_id))
$$;

-- Who may answer it: the hall's warden, the controlling warden, the admin (not for staff
-- complaints), and the mess manager for complaints about their mess.
create function app.can_answer_complaint(x complaints) returns boolean
language sql stable security definer set search_path = public as $$
  select app.has_role(x.college_id, array['controlling_warden'])
      or app.has_hall_role(x.college_id, x.hall_id, array['hall_warden'])
      or (x.category <> 'staff' and app.has_role(x.college_id, array['admin']))
      or (x.category = 'mess' and app.has_mess_role(x.college_id, x.mess_id))
$$;

create function app.file_complaint(c uuid, cat text, title_ text, details_ text, photo_ bytea, photo_type_ text) returns uuid
language plpgsql security definer set search_path = public as $$
declare st uuid; h uuid; ms uuid; id_ uuid;
begin
  select id into st from students where college_id = c and user_id = app.uid();
  if st is null then raise exception 'Only a student of this college can file a complaint here' using errcode = '42501'; end if;
  h := app.student_hall(st);
  if h is null then raise exception 'You need a room before you can file a complaint' using errcode = 'check_violation'; end if;
  if cat not in ('repair', 'mess', 'staff', 'other') then raise exception 'Choose what the complaint is about' using errcode = 'check_violation'; end if;
  if coalesce(trim(title_), '') = '' then raise exception 'Say in a few words what is wrong' using errcode = 'check_violation'; end if;
  if cat = 'mess' then
    ms := app.hall_mess(h);
    if ms is null then raise exception 'Your hall has no mess on record' using errcode = 'check_violation'; end if;
  end if;
  if photo_ is not null and photo_type_ not in ('image/jpeg', 'image/png', 'image/webp') then
    raise exception 'The photo must be a JPEG, PNG or WebP image' using errcode = 'check_violation';
  end if;
  insert into complaints (college_id, student_id, hall_id, mess_id, category, title, details, photo, photo_type)
  values (c, st, h, ms, cat, trim(title_), nullif(trim(details_), ''), photo_, case when photo_ is not null then photo_type_ end)
  returning id into id_;
  return id_;
end $$;

create function app.post_atr(id_ uuid, body_ text, status_ text) returns uuid
language plpgsql security definer set search_path = public as $$
declare x complaints; a uuid;
begin
  select * into x from complaints where id = id_ for update;
  if x.id is null or not app.can_see_complaint(x) then raise exception 'No such complaint'; end if;
  if not app.can_answer_complaint(x) then raise exception 'Only the hall warden can post an action taken report' using errcode = '42501'; end if;
  if coalesce(trim(body_), '') = '' then raise exception 'Say what was done' using errcode = 'check_violation'; end if;
  if status_ not in ('open', 'in_progress', 'closed') then raise exception 'Choose the status after this report' using errcode = 'check_violation'; end if;
  insert into atrs (complaint_id, college_id, body, status_after) values (x.id, x.college_id, trim(body_), status_) returning id into a;
  update complaints set status = status_, closed_at = case when status_ = 'closed' then now() end where id = x.id;
  return a;
end $$;

-- No audit trigger: the audit log is readable by the admin, who must not see staff
-- complaints. Complaints and ATRs already record who wrote them and when, and ATRs only grow.

grant select on complaints, atrs to app_user;
grant execute on all functions in schema app to app_user;

alter table complaints enable row level security;
alter table atrs enable row level security;

create policy read on complaints for select using (app.can_see_complaint(complaints));
create policy read on atrs for select using (exists (select 1 from complaints x where x.id = complaint_id));
