import { notFound } from 'next/navigation'
import { GlassButton } from '@/components/liquid-glass'
import { FilterSelect, num } from '@/components/filters'
import { PrintButton } from '@/components/print-button'
import { Empty, PageTitle, Panel } from '@/components/shell'
import { asMe, loadCollege } from '@/lib/college'
import { today } from '@/lib/money'
import { LINES, monthActivity } from '@/lib/month'


/** A month's activity per hall, for the wardens' meeting: who came and went, complaints, leave, roll, gate. */
export default async function MonthReport({ params, searchParams }: PageProps<'/c/[cid]/reports/month'>) {
  const { cid } = await params
  const sp = await searchParams
  const { college, on, has, hallIds } = await loadCollege(cid)
  if (!on('reports') || !has('admin', 'controlling_warden', 'hall_warden', 'hall_clerk')) notFound()
  const now = today().slice(0, 7)
  const months = Array.from({ length: 12 }, (_, i) => {
    const d = new Date(`${now}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - i)
    return d.toISOString().slice(0, 7)
  })
  const month = typeof sp.month === 'string' && months.includes(sp.month) ? sp.month : months[0]
  const label = new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })
  const rows = await asMe(async (db) => {
    const visible = has('admin', 'controlling_warden') ? (await db.query(`select id from halls where college_id = $1`, [cid])).rows.map((r) => r.id) : hallIds
    return monthActivity(db, cid, `${month}-01`, visible)
  })
  // Complaints, leave and the gate live in modules that may be off; hide their lines then.
  const shown = LINES.filter(([k]) => (on('complaints') || !k.startsWith('complaints') && k !== 'close_days' && k !== 'still_open')
    && (on('leave') || !['leave_approved', 'nights_away', 'rolls', 'absent', 'late'].includes(k))
    && (on('hall_life') || !['visitors', 'guest_nights'].includes(k)))

  return (
    <>
      <div className="no-print">
        <PageTitle label="Reports" light="Month in" bold="the halls">
          What happened in each hall in a month, for the wardens’ meeting. Counts come live from the registers; a month still running shows the days so far.
        </PageTitle>
        <form className="mb-8 flex flex-wrap items-center gap-3">
          <FilterSelect name="month" label="Month" value={month} options={months.map((m) => ({ value: m, label: new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }) }))} />
          <GlassButton type="submit" size="lg">Show</GlassButton>
          <PrintButton />
        </form>
      </div>
      <p className="mono-label mb-2 hidden print:block">{college.name} · Month in the halls · {label}</p>
      <Panel title={label}>
        {rows.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[15px]">
              <thead><tr className="mono-label"><th className="pb-2 font-normal" />{rows.map((r) => <th key={r.id} className={`${num} pb-2 font-normal`}>{r.name}</th>)}</tr></thead>
              <tbody>
                {shown.map(([k, name]) => (
                  <tr key={k} className="border-t border-[var(--rule)]">
                    <td className="py-2.5">{name}</td>
                    {rows.map((r) => <td key={r.id} className={num}>{r[k] ?? '—'}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Empty>No halls to report on.</Empty>}
      </Panel>
    </>
  )
}
