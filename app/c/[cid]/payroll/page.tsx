import Link from 'next/link'
import { notFound } from 'next/navigation'
import { GlassButton } from '@/components/liquid-glass'
import { MonthInput } from '@/components/filters'
import { ActionForm } from '@/components/form'
import { Empty, PageTitle, Panel } from '@/components/shell'
import { PayTable } from '@/components/pay-table'
import { listPayrolls, payrollPreview } from '@/lib/accounts'
import { asMe, loadCollege } from '@/lib/college'
import { monthName, monthStart, rupees, today } from '@/lib/money'
import { preparePayrollAction } from '../account-actions'

export default async function Payroll({ params, searchParams }: PageProps<'/c/[cid]/payroll'>) {
  const { cid } = await params
  const sp = await searchParams
  const { on, isStaff, has } = await loadCollege(cid)
  if (!on('payroll') || !isStaff) notFound()
  const [y, m] = today().split('-').map(Number)
  const lastMonth = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10)
  const asked = monthStart(typeof sp.month === 'string' ? sp.month : lastMonth)
  const month = asked > lastMonth ? lastMonth : asked
  const { runs, lines } = await asMe(async (db) => ({ runs: await listPayrolls(db, cid), lines: await payrollPreview(db, cid, month) }))
  const current = runs.find((r) => r.month === month && !r.discarded_at)
  const total = lines.reduce((t, l) => t + l.amount, 0)

  return (
    <>
      <PageTitle label="Staff and payroll" light="Monthly" bold="payroll">
        One consolidated payroll for all halls each month. A clerk prepares it and a warden approves it; then the salary cheques print.
      </PageTitle>
      <form className="mb-8 flex flex-wrap items-center gap-3">
        <MonthInput value={month} max={lastMonth} />
        <GlassButton type="submit" size="lg">Show</GlassButton>
        <Link href={`/c/${cid}/staff`} className="text-sm text-[var(--muted-ink)] underline">Staff and leave days</Link>
      </form>

      <div className="grid gap-6 lg:grid-cols-[3fr_2fr]">
        <Panel title={`${current ? 'Payroll' : 'Preview'} · ${monthName(month)}`}>
          {current ? (
            <p className="text-[15px]">Prepared: {rupees(current.total)}. <Link className="underline" href={`/c/${cid}/payroll/${current.id}`}>Open the payroll</Link></p>
          ) : lines.length ? <PayTable lines={lines} /> : <Empty>No staff were employed in {monthName(month)}.</Empty>}
        </Panel>
        <Panel title="Prepare">
          {current ? <Empty>Already prepared for {monthName(month)}.</Empty>
            : !lines.length ? <Empty>Nothing to prepare.</Empty>
            : has('admin', 'hall_clerk')
              ? <ActionForm action={preparePayrollAction.bind(null, cid, month)} submit={`Prepare payroll of ${rupees(total)}`} />
              : <Empty>A hall clerk or the admin prepares the payroll.</Empty>}
        </Panel>
      </div>

      <Panel title="All payrolls" className="mt-6">
        {runs.length ? runs.map((r) => (
          <Link key={r.id} href={`/c/${cid}/payroll/${r.id}`} className="flex flex-wrap items-baseline justify-between gap-3 border-t border-[var(--rule)] py-2.5 text-[15px] first:border-t-0 hover:bg-[var(--hover)]">
            <span>{monthName(r.month)}</span>
            <span className="mono-label">{r.discarded_at ? 'Discarded' : r.approved_at ? 'Approved' : 'Waiting for approval'}</span>
            <span className="tabular-nums">{rupees(r.total)}</span>
          </Link>
        )) : <Empty>None yet.</Empty>}
      </Panel>
    </>
  )
}
