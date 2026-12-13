import type { PoolClient } from 'pg'

export type Update = { id: string; title: string; body: string | null; link: string | null; created_at: Date; read_at: Date | null }

/** The caller's updates in a college, newest first. */
export async function listUpdates(db: PoolClient, collegeId: string) {
  const { rows } = await db.query(`select id, title, body, link, created_at, read_at from updates where college_id = $1 and user_id = app.uid() order by created_at desc limit 100`, [collegeId])
  return rows as Update[]
}
export async function unreadUpdates(db: PoolClient, collegeId: string) {
  return Number((await db.query(`select count(*) n from updates where college_id = $1 and user_id = app.uid() and read_at is null`, [collegeId])).rows[0].n)
}
export async function markUpdatesRead(db: PoolClient, collegeId: string) {
  await db.query(`update updates set read_at = now() where college_id = $1 and user_id = app.uid() and read_at is null`, [collegeId])
}
