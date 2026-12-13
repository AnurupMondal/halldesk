-- Who is fixing a complaint (a named worker: "Ramesh, electrician"). Assigning writes an
-- action taken report, so the history shows it, and moves an open complaint to in progress.
alter table complaints add column assigned_to text check (assigned_to is null or length(assigned_to) <= 80);

create function app.assign_complaint(id_ uuid, who text) returns void
language plpgsql security definer set search_path = public as $$
declare x complaints;
begin
  select * into x from complaints where id = id_ for update;
  if x.id is null or not app.can_see_complaint(x) then raise exception 'No such complaint'; end if;
  if not app.can_answer_complaint(x) then raise exception 'Only the hall warden can assign a complaint' using errcode = '42501'; end if;
  if x.status = 'closed' then raise exception 'This complaint is closed' using errcode = 'check_violation'; end if;
  if coalesce(trim(who), '') = '' or length(trim(who)) > 80 then raise exception 'Give the worker''s name (up to 80 characters)' using errcode = 'check_violation'; end if;
  insert into atrs (complaint_id, college_id, body, status_after) values (x.id, x.college_id, 'Assigned to ' || trim(who), 'in_progress');
  update complaints set assigned_to = trim(who), status = 'in_progress' where id = x.id;
end $$;

revoke execute on all functions in schema app from public;
grant execute on function app.assign_complaint(uuid, text) to app_user;
