// The read-only page a student or the hall office shares with a parent (db/migrations/027_parent_view.sql).
import type { PoolClient } from 'pg'
import { friendly } from './hall'

type Db = PoolClient
const call = async <T>(p: Promise<T>) => { try { return await p } catch (e) { throw friendly(e) } }

export async function parentLink(db: Db, studentId: string) {
  const { rows } = await db.query(`select token, expires_at from parent_links where student_id = $1 and revoked_at is null and expires_at > now()`, [studentId])
  return rows[0] as { token: string; expires_at: Date } | undefined
}
export const makeParentLink = async (db: Db, studentId: string) => (await call(db.query(`select app.make_parent_link($1) as t`, [studentId]))).rows[0].t as string
export const revokeParentLink = (db: Db, studentId: string) => call(db.query(`select app.revoke_parent_link($1)`, [studentId]))

export type ParentView = {
  college: string; student: string; expires_at: string; due: number
  room: { hall: string; room: string; since: string } | null
  leaves: { from: string; to: string; status: string; out: string | null; in: string | null }[]
  absences: string[]
  late?: string[]
}
/** Runs as the system: the caller is an anonymous parent holding the token. */
export async function parentView(db: Db, token: string) {
  const { rows } = await db.query(`select app.parent_view($1) as v`, [token])
  return (rows[0]?.v ?? null) as ParentView | null
}
