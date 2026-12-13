import type { PoolClient as Db } from 'pg'
import { friendly } from './hall'

const call = async <T>(p: Promise<T>) => { try { return await p } catch (e) { throw friendly(e) } }

export type Upkeep = { id: string; hall_id: string; hall: string; name: string; every_days: number; last_done: string | null; due_on: string | null; days_left: number | null }

/** Upkeep jobs the viewer can see, most overdue first; a job never done is due now. */
export async function listUpkeep(db: Db, collegeId: string) {
  const { rows } = await db.query(`
    select t.id, t.hall_id, h.name as hall, t.name, t.every_days, t.last_done::text,
           (t.last_done + t.every_days)::text as due_on, (t.last_done + t.every_days) - app.today() as days_left
    from upkeep_tasks t join halls h on h.id = t.hall_id where t.college_id = $1
    order by coalesce((t.last_done + t.every_days) - app.today(), -100000), h.name, t.name`, [collegeId])
  return rows as Upkeep[]
}

export async function recentUpkeep(db: Db, collegeId: string, limit = 30) {
  const { rows } = await db.query(`
    select l.id, t.name, h.name as hall, l.done_on::text, l.note, app.person_name(l.college_id, l.done_by) as by
    from upkeep_log l join upkeep_tasks t on t.id = l.task_id join halls h on h.id = t.hall_id
    where l.college_id = $1 order by l.done_on desc, l.created_at desc limit $2`, [collegeId, limit])
  return rows as { id: string; name: string; hall: string; done_on: string; note: string | null; by: string | null }[]
}

export const addUpkeep = async (db: Db, hallId: string, name: string, everyDays: number, lastDone: string | null) =>
  (await call(db.query(`select app.add_upkeep($1, $2, $3, $4) as id`, [hallId, name, everyDays, lastDone]))).rows[0].id as string
export const logUpkeep = (db: Db, taskId: string, on: string, note: string) => call(db.query(`select app.log_upkeep($1, $2, $3)`, [taskId, on, note]))
export const removeUpkeep = (db: Db, taskId: string) => call(db.query(`select app.remove_upkeep($1)`, [taskId]))
