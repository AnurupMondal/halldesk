-- The mess store: items (rice, dal, oil) with a unit, and every receipt or issue as a signed
-- movement, so the balance is always the sum. The mess manager (or the admin) records; anyone
-- who can see the mess can read. Movements are never edited: a mistake is corrected by another.
create table stock_items (
  id uuid primary key default gen_random_uuid(),
  college_id uuid not null references colleges on delete cascade,
  mess_id uuid not null references messes on delete cascade,
  name text not null check (length(trim(name)) between 1 and 60),
  unit text not null check (unit in ('kg', 'litre', 'piece', 'packet', 'dozen')),
  low_at numeric(10, 2) check (low_at is null or low_at >= 0),
  created_at timestamptz not null default now(),
  unique (mess_id, name)
);
create table stock_moves (
  id uuid primary key default gen_random_uuid(),
  college_id uuid not null references colleges on delete cascade,
  item_id uuid not null references stock_items on delete cascade,
  qty numeric(10, 2) not null check (qty <> 0 and abs(qty) <= 100000),
  note text check (note is null or length(note) <= 200),
  on_date date not null default app.today(),
  created_by text not null default app.uid(),
  created_at timestamptz not null default now()
);
create index on stock_moves (item_id, on_date);

alter table stock_items enable row level security;
alter table stock_moves enable row level security;
create policy read on stock_items for select using (app.can_see_mess(mess_id));
create policy read on stock_moves for select using (app.can_see_mess((select mess_id from stock_items i where i.id = item_id)));
grant select on stock_items, stock_moves to app_user;

create function app.keeps_store(ms uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from messes x where x.id = ms and (app.has_role(x.college_id, array['admin']) or app.has_mess_role(x.college_id, ms)))
$$;

create function app.add_stock_item(ms uuid, name_ text, unit_ text, low_ numeric) returns uuid
language plpgsql security definer set search_path = public as $$
declare id_ uuid; c uuid;
begin
  select college_id into c from messes where id = ms;
  if c is null or not app.keeps_store(ms) then raise exception 'Only the mess manager can change the store' using errcode = '42501'; end if;
  insert into stock_items (college_id, mess_id, name, unit, low_at) values (c, ms, trim(name_), unit_, low_) returning id into id_;
  return id_;
end $$;

-- A receipt (positive) or an issue (negative). An issue may not take the balance below zero.
create function app.move_stock(item uuid, qty_ numeric, note_ text, on_ date) returns uuid
language plpgsql security definer set search_path = public as $$
declare x stock_items; bal numeric; id_ uuid;
begin
  select * into x from stock_items where id = item for update;
  if x.id is null or not app.keeps_store(x.mess_id) then raise exception 'Only the mess manager can change the store' using errcode = '42501'; end if;
  if on_ > app.today() or on_ < app.today() - 31 then raise exception 'Use a date in the last month' using errcode = 'check_violation'; end if;
  select coalesce(sum(qty), 0) into bal from stock_moves where item_id = item;
  if bal + qty_ < 0 then raise exception 'Only % % in the store', trim_scale(bal), x.unit using errcode = 'check_violation'; end if;
  insert into stock_moves (college_id, item_id, qty, note, on_date) values (x.college_id, item, qty_, nullif(trim(note_), ''), on_) returning id into id_;
  return id_;
end $$;

create trigger audit after insert or update or delete on stock_items for each row execute function app.audit();
create trigger audit after insert on stock_moves for each row execute function app.audit();
create trigger module_guard before insert on stock_items for each row execute function app.module_guard('mess');

revoke execute on all functions in schema app from public;
grant execute on function app.add_stock_item(uuid, text, text, numeric), app.move_stock(uuid, numeric, text, date) to app_user;
