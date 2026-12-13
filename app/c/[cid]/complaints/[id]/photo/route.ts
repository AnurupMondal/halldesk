import { headers } from 'next/headers'
import { auth } from '@/lib/auth'
import { isUuid } from '@/lib/college'
import { withUser } from '@/lib/db'
import { complaintPhoto } from '@/lib/complaints'

// Row-level security decides who may see it; a staff complaint's photo stays with wardens.
export async function GET(_: Request, ctx: RouteContext<'/c/[cid]/complaints/[id]/photo'>) {
  const { id } = await ctx.params
  const session = await auth.api.getSession({ headers: await headers() })
  if (!session) return new Response('Sign in first', { status: 401 })
  if (!isUuid(id)) return new Response('Not found', { status: 404 })
  const row = await withUser(session.user.id, 'web', (db) => complaintPhoto(db, id))
  if (!row) return new Response('Not found', { status: 404 })
  return new Response(new Uint8Array(row.photo), { headers: { 'content-type': row.photo_type, 'cache-control': 'private, max-age=300', 'x-content-type-options': 'nosniff' } })
}
