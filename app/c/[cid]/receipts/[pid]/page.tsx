import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ActionForm, TextField } from '@/components/form'
import { num } from '@/components/filters'
import { PrintButton } from '@/components/print-button'
import { asMe, isUuid, loadCollege } from '@/lib/college'
import { getReceipt, monthName, rupees } from '@/lib/money'
import { rupeesInWords } from '@/lib/words'
import { reversePaymentAction } from '../../money-actions'

const COMPONENT: Record<string, string> = { rent: 'Room rent', amenity: 'Amenity charge', mess: 'Mess charge' }
const METHOD: Record<string, string> = { cash: 'Cash', cheque: 'Cheque', transfer: 'Bank transfer' }

export default async function Receipt({ params }: PageProps<'/c/[cid]/receipts/[pid]'>) {
  const { cid, pid } = await params
  if (!isUuid(pid)) notFound()
  const { has, on, isStaff } = await loadCollege(cid)
  if (!on('charges')) notFound()
  const r = await asMe((db) => getReceipt(db, cid, pid))
  if (!r) notFound()
  const canReverse = !r.reversed_at && has('admin', 'controlling_warden', 'hall_warden')

  return (
    <>
      <article className="paper mx-auto max-w-[148mm] bg-white p-10 text-[15px] leading-relaxed shadow-sm print:p-0 print:shadow-none">
        <div className="no-print mb-6 flex justify-between"><Link href={isStaff ? `/c/${cid}/students/${r.student_id}` : `/c/${cid}`} className="text-sm text-[var(--muted-ink)]">← {isStaff ? r.student : 'Back'}</Link><PrintButton /></div>
        <header className="mb-6 flex items-end justify-between border-b border-black pb-3">
          <div>
            <div className="text-xl font-semibold tracking-tight">{r.college}</div>
            <div className="mono-label">{r.hall} · Hall office</div>
          </div>
          <div className="text-right">
            <div className="mono-label">Receipt</div>
            <div className="text-lg font-semibold tabular-nums">No. {r.receipt_no}/{r.fy}</div>
          </div>
        </header>
        {r.reversed_at && (
          <p className="mb-4 rounded-xl border border-[var(--danger)] px-3 py-2 text-sm text-[var(--danger)]">
            Reversed on {new Date(r.reversed_at).toLocaleDateString('en-IN', { dateStyle: 'medium' })}: {r.reversed_reason}
          </p>
        )}
        <p className="mb-4">
          Received from <b>{r.student}</b>{r.admission_note_ref ? ` (admission ${r.admission_note_ref})` : ''} the sum of <b>{rupees(r.amount)}</b>,
          {' '}{rupeesInWords(r.amount).toLowerCase()}, by {METHOD[r.method].toLowerCase()}{r.reference ? ` no. ${r.reference}` : ''},
          {' '}on {new Date(r.received_on).toLocaleDateString('en-IN', { dateStyle: 'long' })}.
        </p>
        <table className="mb-8 w-full">
          <thead><tr className="mono-label"><th className="pb-1 text-left font-normal">Towards</th><th className={`pb-1 font-normal ${num}`}>Amount</th></tr></thead>
          <tbody>
            {r.lines.map((l) => (
              <tr key={`${l.month}${l.component}`} className="border-t">
                <td className="py-1.5">{COMPONENT[l.component]}, {monthName(l.month)}</td><td className={num}>{rupees(l.amount)}</td>
              </tr>
            ))}
            <tr className="border-t border-black font-semibold"><td className="py-1.5">Total</td><td className={num}>{rupees(r.amount)}</td></tr>
          </tbody>
        </table>
        <div className="flex justify-between text-sm">
          <span className="text-[var(--muted-ink)]">Recorded by {r.received_by ?? 'the hall office'}</span>
          <span className="pt-8">Signature of the hall clerk</span>
        </div>
      </article>

      {canReverse && (
        <div className="no-print mx-auto mt-8 max-w-[148mm]">
          <details className="rounded-2xl border border-[var(--rule)] bg-[var(--field)] p-4">
            <summary className="cursor-pointer text-sm font-medium">Reverse this payment</summary>
            <p className="my-3 text-sm text-[var(--muted-ink)]">For a bounced cheque or a mistake. The receipt number stays used and the dues return to the student’s account. This is logged.</p>
            <ActionForm action={reversePaymentAction.bind(null, cid, pid)} submit="Reverse payment" tone="danger">
              <TextField label="Reason" name="reason" required placeholder="e.g. Cheque returned unpaid" />
            </ActionForm>
          </details>
        </div>
      )}
    </>
  )
}
