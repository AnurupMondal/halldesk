-- Mess catering tenders. The admin opens a tender for a mess, records each bid received (paper
-- or email), compares them, and awards one. A caterer can give the link to its shared HallDesk
-- scorecard from another college, so its record is one click away. The controlling warden reads.
create table tenders (
  id uuid primary key default gen_random_uuid(),
  college_id uuid not null references colleges on delete cascade,
  mess_id uuid not null references messes on delete cascade,
  title text not null check (length(trim(title)) between 1 and 120),
  details text check (details is null or length(details) <= 2000),
  closes_on date not null,
  status text not null default 'open' check (status in ('open', 'awarded', 'cancelled')),
  awarded_bid uuid,
  decided_by text, decided_at timestamptz,
  created_by text not null default app.uid(),
  created_at timestamptz not null default now()
);
create table bids (
  id uuid primary key default gen_random_uuid(),
  college_id uuid not null references colleges on delete cascade,
  tender_id uuid not null references tenders on delete cascade,
  caterer text not null check (length(trim(caterer)) between 1 and 120),
  contact text check (contact is null or length(contact) <= 120),
  rate_month numeric(10, 2) check (rate_month is null or rate_month >= 0),
  rate_plate numeric(8, 2) check (rate_plate is null or rate_plate >= 0),
  scorecard_url text check (scorecard_url is null or scorecard_url ~ '^https?://[^ ]+/scorecard/[0-9a-f]+$'),
  note text check (note is null or length(note) <= 1000),
  received_on date not null default app.today(),
  created_at timestamptz not null default now(),
  check (rate_month is not null or rate_plate is not null)
);
alter table tenders add constraint tenders_awarded_bid foreign key (awarded_bid) references bids;

alter table tenders enable row level security;
alter table bids enable row level security;
create policy read on tenders for select using (app.has_role(college_id, array['admin', 'controlling_warden']));
create policy read on bids for select using (app.has_role(college_id, array['admin', 'controlling_warden']));
grant select on tenders, bids to app_user;

create function app.open_tender(ms uuid, title_ text, details_ text, closes date) returns uuid
language plpgsql security definer set search_path = public as $$
declare c uuid; id_ uuid;
begin
  select college_id into c from messes where id = ms;
  if c is null or not app.has_role(c, array['admin']) then raise exception 'Only the college admin can run tenders' using errcode = '42501'; end if;
  if closes < app.today() then raise exception 'The closing date has passed' using errcode = 'check_violation'; end if;
  insert into tenders (college_id, mess_id, title, details, closes_on) values (c, ms, trim(title_), nullif(trim(details_), ''), closes) returning id into id_;
  return id_;
end $$;

create function app.record_bid(t uuid, caterer_ text, contact_ text, month_ numeric, plate_ numeric, url_ text, note_ text) returns uuid
language plpgsql security definer set search_path = public as $$
declare x tenders; id_ uuid;
begin
  select * into x from tenders where id = t for update;
  if x.id is null or not app.has_role(x.college_id, array['admin']) then raise exception 'Only the college admin can run tenders' using errcode = '42501'; end if;
  if x.status <> 'open' then raise exception 'This tender is closed' using errcode = 'check_violation'; end if;
  insert into bids (college_id, tender_id, caterer, contact, rate_month, rate_plate, scorecard_url, note)
  values (x.college_id, t, trim(caterer_), nullif(trim(contact_), ''), month_, plate_, nullif(trim(url_), ''), nullif(trim(note_), '')) returning id into id_;
  return id_;
end $$;

-- Award a bid, or cancel the tender when b is null.
create function app.decide_tender(t uuid, b uuid) returns void
language plpgsql security definer set search_path = public as $$
declare x tenders;
begin
  select * into x from tenders where id = t for update;
  if x.id is null or not app.has_role(x.college_id, array['admin']) then raise exception 'Only the college admin can run tenders' using errcode = '42501'; end if;
  if x.status <> 'open' then raise exception 'This tender is already decided' using errcode = 'check_violation'; end if;
  if b is not null and not exists (select 1 from bids where id = b and tender_id = t) then raise exception 'That bid is not for this tender' using errcode = 'check_violation'; end if;
  update tenders set status = case when b is null then 'cancelled' else 'awarded' end, awarded_bid = b, decided_by = app.uid(), decided_at = now() where id = t;
end $$;

create trigger audit after insert or update or delete on tenders for each row execute function app.audit();
create trigger audit after insert or update or delete on bids for each row execute function app.audit();

revoke execute on all functions in schema app from public;
grant execute on function app.open_tender(uuid, text, text, date), app.record_bid(uuid, text, text, numeric, numeric, text, text), app.decide_tender(uuid, uuid) to app_user;
