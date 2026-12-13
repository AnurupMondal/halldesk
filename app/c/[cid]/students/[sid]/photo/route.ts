import { headers } from 'next/headers'
import { auth } from '@/lib/auth'
import { withUser } from '@/lib/db'

export async function GET(_: Request, ctx: RouteContext<'/c/[cid]/students/[sid]/photo'>) {
  const { cid, sid } = await ctx.params
  const session = await auth.api.getSession({ headers: await headers() })
  if (!session) return new Response('Sign in first', { status: 401 })
  const row = await withUser(session.user.id, 'web', async (db) =>
    (await db.query(`select photo, photo_type from students where id = $1 and college_id = $2 and (app.can_manage_student(college_id, id) or user_id = app.uid())`, [sid, cid]).catch(() => ({ rows: [] }))).rows[0])
  if (!row?.photo) return new Response('Not found', { status: 404 })
  return new Response(new Uint8Array(row.photo), { headers: { 'content-type': row.photo_type, 'cache-control': 'private, max-age=300' } })
}
