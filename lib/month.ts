import type { PoolClient as Db } from 'pg'

// One row per measure, one column per hall; each measure is counted inside the month [from, to).
export const LINES = [
  // A move to another room in the same hall is neither a move in nor a move out.
  ['moved_in', 'Students moved in'], ['moved_out', 'Students moved out'], ['residents', 'Living in at month end'],
  ['complaints_new', 'Complaints raised'], ['complaints_closed', 'Complaints closed'], ['close_days', 'Median days to close'],
  ['still_open', 'Complaints still open at month end'],
  ['leave_approved', 'Approved leave in the month'], ['nights_away', 'Days away on leave'],
  ['rolls', 'Roll calls taken'], ['absent', 'Absent at roll call (marks)'], ['late', 'Late entries'],
  ['visitors', 'Visitors signed in'], ['guest_nights', 'Guest room nights'],
] as const

const QUERY = `
  with m as (select $2::date f, ($2::date + interval '1 month')::date t)
  select h.id, h.name,
    (select count(*) from allotments a join rooms r on r.id = a.room_id, m where r.hall_id = h.id and a.start_date >= m.f and a.start_date < m.t
       and not exists (select 1 from allotments p where p.student_id = a.student_id and p.hall_id = a.hall_id and p.id <> a.id and p.end_date = a.start_date))::int moved_in,
    (select count(*) from allotments a join rooms r on r.id = a.room_id, m where r.hall_id = h.id and a.end_date >= m.f and a.end_date < m.t
       and not exists (select 1 from allotments n where n.student_id = a.student_id and n.hall_id = a.hall_id and n.id <> a.id and n.start_date = a.end_date))::int moved_out,
    (select count(*) from allotments a join rooms r on r.id = a.room_id, m where r.hall_id = h.id and a.start_date < m.t and (a.end_date is null or a.end_date >= m.t))::int residents,
    (select count(*) from complaints c, m where c.hall_id = h.id and c.created_at >= m.f and c.created_at < m.t)::int complaints_new,
    (select count(*) from complaints c, m where c.hall_id = h.id and c.closed_at >= m.f and c.closed_at < m.t)::int complaints_closed,
    (select round((percentile_cont(0.5) within group (order by extract(epoch from c.closed_at - c.created_at) / 86400))::numeric, 1)
       from complaints c, m where c.hall_id = h.id and c.closed_at >= m.f and c.closed_at < m.t)::float close_days,
    (select count(*) from complaints c, m where c.hall_id = h.id and c.created_at < m.t and (c.closed_at is null or c.closed_at >= m.t))::int still_open,
    (select count(*) from leaves l, m where l.hall_id = h.id and l.status = 'approved' and l.from_date < m.t and l.to_date >= m.f)::int leave_approved,
    (select coalesce(sum(least(l.to_date + 1, m.t) - greatest(l.from_date, m.f)), 0) from leaves l, m where l.hall_id = h.id and l.status = 'approved' and l.from_date < m.t and l.to_date >= m.f)::int nights_away,
    (select count(*) from roll_calls rc, m where rc.hall_id = h.id and rc.on_date >= m.f and rc.on_date < m.t)::int rolls,
    (select count(*) from roll_marks k join roll_calls rc on rc.id = k.roll_call_id, m where rc.hall_id = h.id and k.status = 'absent' and rc.on_date >= m.f and rc.on_date < m.t)::int absent,
    (select count(*) from late_entries e, m where e.hall_id = h.id and e.came_in_at >= m.f and e.came_in_at < m.t)::int late,
    (select count(*) from visitors v, m where v.hall_id = h.id and v.in_at >= m.f and v.in_at < m.t)::int visitors,
    (select coalesce(sum(least(g.to_date, m.t) - greatest(g.from_date, m.f)), 0) from guest_bookings g, m where g.hall_id = h.id and g.status = 'confirmed' and g.from_date < m.t and g.to_date > m.f)::int guest_nights
  from halls h where h.college_id = $1 and h.id = any($3::uuid[]) order by h.name`

export type MonthRow = { id: string; name: string } & Record<(typeof LINES)[number][0], number | null>

/** Activity per hall for the month starting on `first` (YYYY-MM-01), limited to the given halls; RLS limits it further. */
export async function monthActivity(db: Db, collegeId: string, first: string, hallIds: string[]) {
  return (await db.query(QUERY, [collegeId, first, hallIds])).rows as MonthRow[]
}
