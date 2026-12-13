import { asMe, isUuid, loadCollege } from '@/lib/college'
import { csvResponse } from '@/lib/csv'
import { receiptRegister } from '@/lib/money'

// The receipt register as a spreadsheet. Row-level security decides which halls the caller sees.
export async function GET(req: Request, ctx: RouteContext<'/c/[cid]/receipts/csv'>) {
  const { cid } = await ctx.params
  const q = new URL(req.url).searchParams
  const hall = q.get('hall') ?? '', fy = q.get('fy') ?? ''
  if (!isUuid(cid) || !isUuid(hall) || !/^\d{4}(-\d{2})?$/.test(fy)) return new Response('Not found', { status: 404 })
  if (!(await loadCollege(cid)).on('charges')) return new Response('Not found', { status: 404 })
  const lines = await asMe((db) => receiptRegister(db, cid, hall, fy))
  return csvResponse(`receipts-${fy}.csv`, [
    ['Receipt no', 'Date', 'Received from', 'Method', 'Reference', 'Amount', 'Received by', 'Entered via', 'Reversed', 'Reversal reason'],
    ...lines.map((l) => [l.receipt_no, l.received_on, l.payer, l.method, l.reference, l.amount, l.received_by, l.via, l.reversed_reason ? 'yes' : 'no', l.reversed_reason]),
  ])
}
