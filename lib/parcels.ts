import type { PoolClient as Db } from 'pg'
import { friendly } from './hall'

const call = async <T>(p: Promise<T>) => { try { return await p } catch (e) { throw friendly(e) } }

export type Parcel = { id: string; hall: string; student: string; room: string | null; carrier: string | null; note: string | null; arrived_at: Date; collected_at: Date | null }

/** Parcels waiting, at the desk that holds them even if the student has moved halls (the room shows only while they live there); then the last fortnight's handed over; RLS shows staff their halls and a student their own. */
export async function listParcels(db: Db, collegeId: string, hallId?: string) {
  const { rows } = await db.query(`
    select p.id, h.name as hall, coalesce(app.parcel_student(p.id), 'A resident') as student, r.number as room, p.carrier, p.note, p.arrived_at, p.collected_at
    from parcels p join halls h on h.id = p.hall_id
    left join allotments a on a.student_id = p.student_id and a.end_date is null and a.hall_id = p.hall_id left join rooms r on r.id = a.room_id
    where p.college_id = $1 and ($2::uuid is null or p.hall_id = $2) and (p.collected_at is null or p.collected_at > now() - interval '14 days')
    order by p.collected_at is not null, p.arrived_at desc limit 300`, [collegeId, hallId ?? null])
  return rows as Parcel[]
}

export const logParcel = async (db: Db, studentId: string, carrier: string, note: string) =>
  (await call(db.query(`select app.log_parcel($1, $2, $3) as id`, [studentId, carrier, note]))).rows[0].id as string
export const handOverParcel = (db: Db, id: string) => call(db.query(`select app.hand_over_parcel($1)`, [id]))
