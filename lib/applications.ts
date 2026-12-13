// Applying for a hall seat online (db/migrations/034_applications.sql).
import type { PoolClient } from 'pg'
import { friendly } from './hall'

type Db = PoolClient
const call = async <T>(p: Promise<T>) => { try { return await p } catch (e) { throw friendly(e) } }

export type Application = {
  id: string; name: string; email: string; contact_number: string | null; parent_email: string | null; permanent_address: string | null
  preference: string | null; note: string | null; status: 'pending' | 'admitted' | 'declined' | 'withdrawn'; decision_note: string | null
  decided_by: string | null; student_id: string | null; created_at: Date
}

export async function applyToken(db: Db, collegeId: string) {
  return (await db.query(`select apply_token from colleges where id = $1`, [collegeId])).rows[0]?.apply_token as string | null | undefined
}
export const setApplications = async (db: Db, collegeId: string, open: boolean) =>
  (await call(db.query(`select app.set_applications($1, $2) as t`, [collegeId, open]))).rows[0].t as string | null

export async function applicationForm(db: Db, token: string) {
  const { rows } = await db.query(`select * from app.application_form($1)`, [token])
  return rows[0] as { college_id: string; college: string; already_student: boolean; application_id: string | null; status: Application['status'] | null; decision_note: string | null; blocked: 'staff' | 'record' | null } | undefined
}
export type ApplicationInput = { name: string; phone: string; parent_email: string; address: string; preference: string; note: string }
export const applyForHall = async (db: Db, token: string, a: ApplicationInput) =>
  (await call(db.query(`select app.apply_for_hall($1, $2, $3, $4, $5, $6, $7) as id`, [token, a.name, a.phone, a.parent_email, a.address, a.preference, a.note]))).rows[0].id as string
export const withdrawApplication = (db: Db, id: string) => call(db.query(`select app.withdraw_application($1)`, [id]))

/** Applications the caller can see: the admin, hall clerks and the controlling warden see all; pending first. */
export async function listApplications(db: Db, collegeId: string, opts: { pending?: boolean } = {}) {
  const { rows } = await db.query(`
    select a.id, a.name, a.email, a.contact_number, a.parent_email, a.permanent_address, a.preference, a.note, a.status, a.decision_note,
           app.person_name(a.college_id, a.decided_by) as decided_by, a.student_id, a.created_at
    from applications a where a.college_id = $1 and (not $2 or a.status = 'pending')
    order by a.status <> 'pending', a.created_at desc limit 200`, [collegeId, !!opts.pending])
  return rows as Application[]
}
export const decideApplication = async (db: Db, id: string, admit: boolean, note: string) =>
  (await call(db.query(`select app.decide_application($1, $2, $3) as s`, [id, admit, note]))).rows[0].s as string | null
