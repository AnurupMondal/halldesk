import type { PoolClient as Db } from 'pg'
import { friendly } from './hall'

const call = async <T>(p: Promise<T>) => { try { return await p } catch (e) { throw friendly(e) } }

export type Facility = { id: string; hall_id: string; hall: string; name: string; opens: string; closes: string; slot_minutes: number }
export type Slot = { starts: string; taken: boolean; mine: boolean; booking_id: string | null }

export async function listFacilities(db: Db, collegeId: string) {
  const { rows } = await db.query(`
    select f.id, f.hall_id, h.name as hall, f.name, to_char(f.opens, 'HH24:MI') opens, to_char(f.closes, 'HH24:MI') closes, f.slot_minutes
    from facilities f join halls h on h.id = f.hall_id where f.college_id = $1 and f.active order by h.name, f.name`, [collegeId])
  return rows as Facility[]
}

export async function slots(db: Db, facilityId: string, day: string) {
  const { rows } = await db.query(`select to_char(starts, 'HH24:MI') starts, taken, mine, booking_id from app.facility_slots($1, $2)`, [facilityId, day])
  return rows as Slot[]
}

/** Bookings the viewer may see from today on: their own, or with names for the halls they run. */
export async function upcomingBookings(db: Db, collegeId: string) {
  const { rows } = await db.query(`
    select b.id, f.hall_id, f.name as facility, h.name as hall, b.on_date::text, to_char(b.starts, 'HH24:MI') starts, s.name as student
    from facility_bookings b join facilities f on f.id = b.facility_id join halls h on h.id = f.hall_id left join students s on s.id = b.student_id
    where b.college_id = $1 and b.cancelled_at is null and b.on_date >= app.today()
    order by b.on_date, b.starts, f.name limit 200`, [collegeId])
  return rows as { id: string; hall_id: string; facility: string; hall: string; on_date: string; starts: string; student: string | null }[]
}

export const addFacility = async (db: Db, hallId: string, name: string, opens: string, closes: string, slotMinutes: number) =>
  (await call(db.query(`select app.add_facility($1, $2, $3, $4, $5) as id`, [hallId, name, opens, closes, slotMinutes]))).rows[0].id as string
export const closeFacility = (db: Db, id: string) => call(db.query(`select app.close_facility($1)`, [id]))
export const bookFacility = async (db: Db, id: string, day: string, starts: string) =>
  (await call(db.query(`select app.book_facility($1, $2, $3) as id`, [id, day, starts]))).rows[0].id as string
export const cancelBooking = (db: Db, id: string) => call(db.query(`select app.cancel_facility_booking($1)`, [id]))
