import { listExpenses } from '@/lib/accounts'
import { asMe, isUuid, loadCollege } from '@/lib/college'
import { csvResponse } from '@/lib/csv'

// The year's expenses as a spreadsheet, reversals included. Row-level security decides which halls.
export async function GET(req: Request, ctx: RouteContext<'/c/[cid]/accounts/csv'>) {
  const { cid } = await ctx.params
  const fy = new URL(req.url).searchParams.get('fy') ?? ''
  if (!isUuid(cid) || !/^\d{4}(-\d{2})?$/.test(fy)) return new Response('Not found', { status: 404 })
  if (!(await loadCollege(cid)).on('grants')) return new Response('Not found', { status: 404 })
  const rows = await asMe((db) => listExpenses(db, cid, fy))
  return csvResponse(`expenses-${fy}.csv`, [
    ['Date', 'Hall', 'Category', 'Description', 'Amount', 'Recorded by', 'Bill attached', 'Reversal of', 'Reason', 'Reversed later'],
    ...rows.map((x) => [x.spent_on, x.hall, x.category, x.description, x.amount, x.by, x.has_bill ? 'yes' : 'no', x.reverses ? 'yes' : '', x.reason, x.reversed ? 'yes' : '']),
  ])
}
