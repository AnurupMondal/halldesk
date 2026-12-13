-- What a receipt cost, so the mess can see its grocery spend and cost per plate for a month.
alter table stock_moves add column amount numeric(12, 2) check (amount is null or (amount >= 0 and qty > 0));

drop function app.move_stock(uuid, numeric, text, date);
create function app.move_stock(item uuid, qty_ numeric, note_ text, on_ date, amount_ numeric default null) returns uuid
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
  if amount_ is not null and (qty_ < 0 or amount_ < 0) then raise exception 'Only a receipt has a bill amount' using errcode = 'check_violation'; end if;
  insert into stock_moves (college_id, item_id, qty, note, on_date, amount) values (x.college_id, item, qty_, nullif(trim(note_), ''), on_, round(amount_, 2)) returning id into id_;
  return id_;
end $$;

revoke execute on all functions in schema app from public;
grant execute on function app.move_stock(uuid, numeric, text, date, numeric) to app_user;
