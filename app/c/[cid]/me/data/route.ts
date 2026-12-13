import { asMe, isUuid } from '@/lib/college'
import { exportMyData } from '@/lib/hall'

// The signed-in student's own data as one JSON file (see exportMyData).
export async function GET(_: Request, ctx: RouteContext<'/c/[cid]/me/data'>) {
  const { cid } = await ctx.params
  if (!isUuid(cid)) return new Response('Not found', { status: 404 })
  const data = await asMe((db) => exportMyData(db, cid))
  if (!data) return new Response('Not found', { status: 404 })
  return new Response(JSON.stringify(data, null, 2), {
    headers: { 'content-type': 'application/json; charset=utf-8', 'content-disposition': 'attachment; filename="my-hall-data.json"', 'cache-control': 'no-store' },
  })
}
