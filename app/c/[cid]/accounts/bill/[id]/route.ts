import { headers } from 'next/headers'
import { auth } from '@/lib/auth'
import { expenseBill } from '@/lib/accounts'
import { isUuid } from '@/lib/college'
import { withUser } from '@/lib/db'

// Row-level security decides who may see it: this hall's office, the controlling warden and the admin.
export async function GET(_: Request, ctx: RouteContext<'/c/[cid]/accounts/bill/[id]'>) {
  const { id } = await ctx.params
  const session = await auth.api.getSession({ headers: await headers() })
  if (!session) return new Response('Sign in first', { status: 401 })
  if (!isUuid(id)) return new Response('Not found', { status: 404 })
  const row = await withUser(session.user.id, 'web', (db) => expenseBill(db, id))
  if (!row) return new Response('Not found', { status: 404 })
  return new Response(new Uint8Array(row.bill_photo), { headers: { 'content-type': row.bill_type, 'cache-control': 'private, max-age=300', 'x-content-type-options': 'nosniff' } })
}
