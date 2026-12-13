import Link from 'next/link'
import { notFound } from 'next/navigation'
import { GlassButton } from '@/components/liquid-glass'
import { ActionForm, TextField } from '@/components/form'
import { PayTable } from '@/components/pay-table'
import { PrintButton } from '@/components/print-button'
import { Fact, PageTitle, Panel } from '@/components/shell'
import { getPayroll } from '@/lib/accounts'
import { asMe, isUuid, loadCollege } from '@/lib/college'
import { monthName, rupees } from '@/lib/money'
import { approvePayrollAction, discardPayrollAction } from '../../account-actions'

const day = (d: Date | null) => (d ? new Date(d).toLocaleDateString('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' }) : '')

export default async function PayrollRun({ params }: PageProps<'/c/[cid]/payroll/[id]'>) {
  const { cid, id } = await params
  if (!isUuid(id)) notFound()
  const { college, on, isStaff, has } = await loadCollege(cid)
  if (!on('payroll') || !isStaff) notFound()
  const run = await asMe((db) => getPayroll(db, id))
  if (!run || run.college_id !== cid) notFound()
  const open = !run.approved_at && !run.discarded_at

  return (
    <>
      <div className="no-print mb-6 flex items-center justify-between">
        <Link href={`/c/${cid}/payroll?month=${run.month.slice(0, 7)}`} className="text-sm text-[var(--muted-ink)]">← Payroll</Link>
        <PrintButton />
      </div>
      <p className="mono-label mb-2 hidden print:block">{college.name}</p>
      <PageTitle label={run.discarded_at ? 'Discarded' : run.approved_at ? 'Approved' : 'Waiting for approval'} light="Payroll," bold={monthName(run.month)} />

      <div className="grid gap-6 lg:grid-cols-[3fr_2fr] print:block">
        <Panel title="Consolidated list"><PayTable lines={run.lines} /></Panel>
        <Panel title="Sign-off">
          <Fact label="Total">{rupees(run.total)}</Fact>
          <Fact label="Prepared">{run.prepared_by ?? 'Hall office'} · {day(run.prepared_at)}</Fact>
          <Fact label="Approved">{run.approved_at ? `${run.approved_by} · ${day(run.approved_at)}` : run.discarded_at ? '—' : 'Waiting'}</Fact>
          {run.discarded_at && <Fact label="Discarded">{day(run.discarded_at)} · {run.discard_reason}</Fact>}
          <div className="no-print mt-4 grid gap-3">
            {open && has('controlling_warden', 'hall_warden') && (run.mine
              ? <p className="text-sm text-[var(--muted-ink)]">You prepared this, so another warden or the controlling warden must approve it.</p>
              : <ActionForm action={approvePayrollAction.bind(null, cid, run.id)} submit="Approve payroll" />)}
            {run.approved_at && <GlassButton asChild size="lg"><Link href={`/c/${cid}/payroll/${run.id}/cheques`}>Print salary cheques</Link></GlassButton>}
            {open && has('admin', 'controlling_warden', 'hall_clerk') && (
              <details className="mt-2"><summary className="cursor-pointer text-sm text-[var(--muted-ink)]">Found a mistake? Discard and prepare again</summary>
                <ActionForm action={discardPayrollAction.bind(null, cid, run.id)} submit="Discard payroll" tone="plain" className="mt-3 grid gap-3">
                  <TextField label="Reason" name="reason" required placeholder="e.g. Leave for 3 Nov missed" />
                </ActionForm>
              </details>
            )}
          </div>
          <p className="mt-10 hidden justify-between text-sm print:flex"><span>Prepared by</span><span>Approved by</span></p>
        </Panel>
      </div>
    </>
  )
}
