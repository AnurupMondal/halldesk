import type { PoolClient as Db } from 'pg'
import { friendly } from './hall'
import { addDays } from './meals'

export const SHIFTS = [['morning', 'Morning'], ['evening', 'Evening'], ['night', 'Night']] as const

/** Monday of the week a date (YYYY-MM-DD) falls in. */
export const weekOf = (d: string) => addDays(d, -((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7))

export async function weekShifts(db: Db, collegeId: string, week: string) {
  const { rows } = await db.query(`select staff_id, on_date::text, shift from duty_shifts where college_id = $1 and on_date between $2::date and $2::date + 6`, [collegeId, week])
  return rows as { staff_id: string; on_date: string; shift: string }[]
}

export async function setRoster(db: Db, week: string, rows: { staff: string; date: string; shift: string }[]) {
  try { return (await db.query(`select app.set_roster($1, $2) as n`, [week, JSON.stringify(rows)])).rows[0].n as number } catch (e) { throw friendly(e) }
}
