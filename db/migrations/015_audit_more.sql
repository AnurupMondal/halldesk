-- Meal skips and lost-and-found posts can be made by an agent; log them like other writes.
create trigger audit after insert or delete on skips for each row execute function app.audit();
create trigger audit after insert or update on lost_found for each row execute function app.audit();
