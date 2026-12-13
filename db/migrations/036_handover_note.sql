-- The room's condition when a student leaves (damage, missing items, keys returned), written by
-- the hall office at vacating, so a later dispute has a record. Shown in the room history.
alter table allotments add column out_note text check (out_note is null or length(out_note) <= 500);
