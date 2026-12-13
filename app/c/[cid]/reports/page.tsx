import { notFound } from 'next/navigation'
import { GlassButton } from '@/components/liquid-glass'
import { FilterSelect, num } from '@/components/filters'
import { PrintButton } from '@/components/print-button'
import { Empty, PageTitle, Panel } from '@/components/shell'
import { hallStatement, recentYears } from '@/lib/accounts'
import { asMe, loadCollege } from '@/lib/college'
import { listHalls } from '@/lib/hall'
import { rupees, today } from '@/lib/money'

type Row = Awaited<ReturnType<typeof hallStatement>>
const INCOME = [['rent_amenity', 'Rent and amenity received'], ['mess', 'Mess charges received'], ['grant_share', 'Share of grant']] as const
const SPENDING = [['paid_to_mess', 'Paid to the mess'], ['salaries', 'Staff salaries'], ['expenses', 'Expenses']] as const

export default async function Reports({ params, searchParams }: PageProps<'/c/[cid]/reports'>) {
  const { cid } = await params
  const sp = await searchParams
  const { college, on, has, hallIds } = await loadCollege(cid)
  if (!on('reports') || !has('admin', 'controlling_warden', 'hall_warden', 'hall_clerk')) notFound()
  const years = recentYears(today(), college.fy_start_month)
  const fy = typeof sp.fy === 'string' && years.includes(sp.fy) ? sp.fy : years[0]
  const collegeWide = has('admin', 'controlling_warden')
  const rows = await asMe(async (db) => {
    const halls = (await listHalls(db, cid)).filter((h) => collegeWide || hallIds.includes(h.id))
    return Promise.all(halls.map(async (h) => ({ hall: h.name, ...(await hallStatement(db, h.id, fy)) })))
  })
  const total = (k: keyof Row) => rows.reduce((t, r) => t + (r[k] as number), 0)
  const cols = collegeWide && rows.length > 1

  return (
    <>
      <div className="no-print">
        <PageTitle label="Reports" light="Statement of" bold="accounts">
          Money in and out of each hall for the financial year, live from the ledger. Payments count in the month received; money paid to the mess counts once its payout is approved; salaries once the payroll is approved.
        </PageTitle>
        <form className="mb-8 flex flex-wrap items-center gap-3">
          <FilterSelect name="fy" label="Financial year" value={fy} options={years.map((y) => ({ value: y, label: y }))} />
          <GlassButton type="submit" size="lg">Show</GlassButton>
          <PrintButton />
          <a href={`/c/${cid}/reports/month`} className="text-sm text-[var(--accent-ink)]">Month in the halls →</a>
        </form>
      </div>
      <p className="mono-label mb-2 hidden print:block">{college.name} · Statement of accounts · {fy}</p>
      <Panel title={`${cols ? 'Consolidated statement' : 'Statement'} · ${fy}`}>
        {rows.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[15px]">
              <thead><tr className="mono-label"><th className="pb-2 font-normal" />{rows.map((r) => <th key={r.hall} className={`${num} pb-2 font-normal`}>{r.hall}</th>)}{cols && <th className={`${num} pb-2 font-normal`}>All halls</th>}</tr></thead>
              <tbody>
                <Section title="Income" lines={INCOME} rows={rows} total={cols ? total : undefined} sum="income" />
                <Section title="Spending" lines={SPENDING} rows={rows} total={cols ? total : undefined} sum="spending" />
                <tr className="border-t-2 border-[var(--ink)] font-semibold">
                  <td className="py-2.5">Balance</td>
                  {rows.map((r) => <td key={r.hall} className={`${num} ${r.balance < 0 ? 'text-[var(--danger)]' : ''}`}>{rupees(r.balance)}</td>)}
                  {cols && <td className={num}>{rupees(total('balance'))}</td>}
                </tr>
                <tr>
                  <td className="pt-3 text-sm text-[var(--muted-ink)]">Expenses past the grant share</td>
                  {rows.map((r) => <td key={r.hall} className={`${num} pt-3 text-sm ${r.overspent ? 'font-semibold text-[var(--danger)]' : 'text-[var(--muted-ink)]'}`}>{r.overspent ? `Over by ${rupees(r.expenses - r.grant_share)}` : 'No'}</td>)}
                  {cols && <td />}
                </tr>
              </tbody>
            </table>
          </div>
        ) : <Empty>No halls to report on.</Empty>}
      </Panel>
    </>
  )
}

function Section({ title, lines, rows, total, sum }: { title: string; lines: readonly (readonly [keyof Row, string])[]; rows: (Row & { hall: string })[]; total?: (k: keyof Row) => number; sum: 'income' | 'spending' }) {
  return (
    <>
      <tr><td colSpan={rows.length + 2} className="mono-label pb-1 pt-4">{title}</td></tr>
      {lines.map(([k, label]) => (
        <tr key={k} className="border-t border-[var(--rule)]">
          <td className="py-2">{label}</td>
          {rows.map((r) => <td key={r.hall} className={num}>{rupees(r[k] as number)}</td>)}
          {total && <td className={num}>{rupees(total(k))}</td>}
        </tr>
      ))}
      <tr className="border-t border-[var(--ink)] font-medium">
        <td className="py-2 text-sm">Total {title.toLowerCase()}</td>
        {rows.map((r) => <td key={r.hall} className={num}>{rupees(r[sum])}</td>)}
        {total && <td className={num}>{rupees(total(sum))}</td>}
      </tr>
    </>
  )
}
