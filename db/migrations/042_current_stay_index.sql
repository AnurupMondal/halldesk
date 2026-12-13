-- Current residents by college and hall: notice audiences, occupancy, the morning report and the
-- month report all count them, and without this each count scans every allotment ever made.
create index allotments_current_by_hall on allotments (college_id, hall_id) where end_date is null;
