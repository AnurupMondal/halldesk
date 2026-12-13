import type { PoolClient as Db } from 'pg'

export type Todo = { label: string; count: number; note: string; href: string }

/**
 * What is waiting on the hall office today, counted under the caller's own access, so a hall
 * warden sees their hall and staff complaints stay with wardens. Only switched-on modules.
 */
export async function todo(db: Db, collegeId: string, on: (key: string) => boolean): Promise<Todo[]> {
  const n = async (sql: string) => Number((await db.query(sql, [collegeId])).rows[0].n)
  const items: Todo[] = []
  const add = (count: number, label: string, note: string, path: string) => {
    if (count > 0) items.push({ label, count, note, href: `/c/${collegeId}${path}` })
  }
  add(await n(`select count(*) n from stock_items i where college_id = $1 and low_at is not null and app.has_role(i.college_id, array['admin', 'mess_manager'])
    and (select coalesce(sum(qty), 0) from stock_moves m where m.item_id = i.id) <= low_at`), 'Store items running low', 'at or below their low mark', '/mess/stock')
  if (on('hall_life')) add(await n(`select count(*) n from parcels p where college_id = $1 and app.runs_hall(p.college_id, p.hall_id)
    and p.collected_at is null and p.arrived_at < now() - interval '3 days'`), 'Parcels not collected', 'waiting at the desk over three days', '/life/parcels')
  add(await n(`select count(*) n from upkeep_tasks t where college_id = $1 and app.runs_hall(t.college_id, t.hall_id)
    and (t.last_done is null or t.last_done + t.every_days <= app.today())`), 'Upkeep due', 'hall jobs due or overdue', '/upkeep')
  add(await n(`select count(*) n from applications a where college_id = $1 and status = 'pending' and app.has_role(a.college_id, array['admin', 'hall_clerk'])`), 'Applications to decide', 'new students asking for a seat', '/students')
  add(await n(`select count(*) n from room_requests q where college_id = $1 and status = 'pending' and (app.has_role(q.college_id, array['admin', 'controlling_warden']) or app.has_hall_role(q.college_id, q.hall_id, array['hall_warden']))`), 'Room changes to decide', 'students asking to move', '/students')
  add(await n(`select count(*) n from room_requests where college_id = $1 and status = 'approved'`), 'Room moves to make', 'approved, waiting for a new room', '/students')
  if (on('leave')) {
    add(await n(`select count(*) n from halls h where h.college_id = $1 and app.can_take_roll(h.college_id, h.id)
                 and exists (select 1 from allotments a where a.hall_id = h.id and a.end_date is null)
                 and not exists (select 1 from roll_calls r where r.hall_id = h.id and r.on_date = app.today())`), 'Roll call to take', 'halls not checked tonight', '/roll')
    add(await n(`select count(*) n from leaves where college_id = $1 and status = 'pending'`), 'Leave to decide', 'waiting for a warden', '/leave')
    add(await n(`select count(*) n from leaves where college_id = $1 and status = 'approved' and out_at is not null and in_at is null and to_date < app.today()`),
      'Late back from leave', 'past their return date and not marked in', '/leave')
    add(await n(`select count(*) n from leaves where college_id = $1 and status = 'approved' and out_at is not null and in_at is null and to_date >= app.today()`),
      'Away on leave', 'marked out, due back later', '/leave')
  }
  if (on('complaints')) {
    add(await n(`select count(*) n from complaints where college_id = $1 and status = 'open'`), 'New complaints', 'no action taken yet', '/complaints?status=open')
    add(await n(`select count(*) n from complaints where college_id = $1 and status = 'in_progress'`), 'Complaints in progress', 'action taken, not closed', '/complaints?status=in_progress')
    add(await n(`select count(*) n from complaints where college_id = $1 and status <> 'closed' and created_at < now() - interval '7 days'`), 'Complaints over a week old', 'still not closed', '/complaints?status=active')
  }
  if (on('payroll')) {
    add(await n(`select count(*) n from payroll_runs where college_id = $1 and approved_at is null and discarded_at is null`),
      'Payroll to approve', 'by someone other than who prepared it', '/payroll')
  }
  if (on('payouts')) {
    add(await n(`select count(*) n from payouts where college_id = $1 and approved_at is null`), 'Payouts to approve', 'mess manager cheques', '/payouts')
    add(await n(`select count(*) n from payouts where college_id = $1 and approved_at is not null and handed_over_on is null`), 'Cheques to hand over', 'approved, not yet signed for', '/payouts')
  }
  if (on('hall_life')) {
    add(await n(`select count(*) n from guest_bookings b where college_id = $1 and status = 'requested' and app.runs_hall(b.college_id, b.hall_id)`), 'Guest rooms to confirm', 'requests from students', '/life/guests')
    add(await n(`select count(*) n from visitors where college_id = $1 and out_at is null and (in_at at time zone 'Asia/Kolkata')::date = app.today()`),
      'Visitors in', 'signed in today, not yet out', '/life/visitors')
  }
  return items
}
