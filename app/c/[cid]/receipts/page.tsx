import Link from 'next/link'
import { notFound } from 'next/navigation'
import { GlassButton } from '@/components/liquid-glass'
import { DownloadButton } from '@/components/download-button'
import { FilterSelect, num } from '@/components/filters'
import { PrintButton } from '@/components/print-button'
import { Empty, PageTitle, Panel, Stat } from '@/components/shell'
import { recentYears } from '@/lib/accounts'
import { asMe, loadCollege } from '@/lib/college'
import { listHalls } from '@/lib/hall'
import { receiptGaps, receiptRegister, rupees, today } from '@/lib/money'

const METHODS: Record<string, string> = { cash: 'Cash', cheque: 'Cheque', transfer: 'Transfer' }
const dayLabel = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { dateStyle: 'medium' })

export default async function Receipts({ params, searchParams }: PageProps<'/c/[cid]/receipts'>) {
  const { cid } = await params
  const sp = await searchParams
  const { college, on, isStaff, hallIds, has } = await loadCollege(cid)
  if (!on('charges') || !isStaff || !has('admin', 'controlling_warden', 'hall_warden', 'hall_clerk')) notFound()
  const years = recentYears(today(), college.fy_start_month)
  const fy = typeof sp.fy === 'string' && years.includes(sp.fy) ? sp.fy : years[0]

  const { halls, hallId, lines } = await asMe(async (db) => {
    const all = await listHalls(db, cid)
    const halls = hallIds.length ? all.filter((h) => hallIds.includes(h.id)) : all
    const hallId = typeof sp.hall === 'string' && halls.some((h) => h.id === sp.hall) ? sp.hall : halls[0]?.id
    return { halls, hallId, lines: hallId ? await receiptRegister(db, cid, hallId, fy) : [] }
  })
  if (!hallId) return <><PageTitle bold="Receipts" /><Empty>Add a hall in Settings first.</Empty></>

  const hall = halls.find((h) => h.id === hallId)!.name
  const live = lines.filter((l) => !l.reversed_reason)
  const total = live.reduce((t, l) => t + l.amount, 0)
  const byMethod = Object.keys(METHODS).map((m) => ({ m, sum: live.filter((l) => l.method === m).reduce((t, l) => t + l.amount, 0) }))
  const gaps = receiptGaps(lines)

  return (
    <>
      <div className="no-print">
        <PageTitle label={`${hall} · financial year ${fy}`} light="Receipt" bold="register">
          Every receipt the hall office issued, in number order. Reversed receipts stay on the register, struck through, with the reason.
        </PageTitle>
        <form className="mb-8 flex flex-wrap items-center gap-3">
          <FilterSelect name="hall" label="Hall" value={hallId} options={halls.map((h) => ({ value: h.id, label: h.name }))} />
          <FilterSelect name="fy" label="Financial year" value={fy} options={years.map((y) => ({ value: y, label: y }))} />
          <GlassButton type="submit" size="lg">Show</GlassButton>
          <PrintButton />
          <DownloadButton href={`/c/${cid}/receipts/csv?hall=${hallId}&fy=${fy}`}>Download CSV</DownloadButton>
        </form>
      </div>
      <p className="mono-label mb-2 hidden print:block">{college.name} · {hall} · receipt register {fy}</p>

      <div className="mb-6 grid grid-cols-2 gap-4 md:grid-cols-4">
        <Stat label="Collected" value={rupees(total)} note={`${live.length} receipts`} />
        {byMethod.map((b) => <Stat key={b.m} label={METHODS[b.m]} value={rupees(b.sum)} />)}
      </div>

      <Panel>
        <p className={`mb-4 text-sm ${gaps.length ? 'font-semibold text-[var(--danger)]' : 'text-[var(--muted-ink)]'}`}>
          {!lines.length ? 'No receipts yet this year.'
            : gaps.length ? `Missing receipt numbers: ${gaps.slice(0, 20).join(', ')}${gaps.length > 20 ? '…' : ''}. Every number should be present.`
            : `Numbers 1 to ${lines.length} all present, none missing.`}
        </p>
        {lines.length ? (
          <table className="w-full text-left text-[15px]">
            <thead><tr className="mono-label">
              <th className="pb-2 font-normal">No.</th><th className="pb-2 font-normal">Date</th><th className="pb-2 font-normal">Received from</th>
              <th className="pb-2 font-normal">Method</th><th className={`${num} pb-2 font-normal`}>Amount</th><th className="pb-2 pl-4 font-normal">Received by</th>
            </tr></thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.id} className={`border-t border-[var(--rule)] ${l.reversed_reason ? 'text-[var(--muted-ink)]' : ''}`}>
                  <td className="py-2.5"><Link href={`/c/${cid}/receipts/${l.id}`} className="hover:text-[var(--accent-ink)]">{l.receipt_no}</Link></td>
                  <td>{dayLabel(l.received_on)}</td>
                  <td>{l.payer ?? '—'}</td>
                  <td>{METHODS[l.method]}{l.reference ? ` ${l.reference}` : ''}</td>
                  <td className={`${num} ${l.reversed_reason ? 'line-through' : ''}`} title={l.reversed_reason ? `Reversed: ${l.reversed_reason}` : undefined}>{rupees(l.amount)}</td>
                  <td className="pl-4">{l.received_by ?? '—'}{l.via === 'agent' ? ' (agent)' : ''}{l.reversed_reason ? <span className="block text-xs">Reversed: {l.reversed_reason}</span> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <Empty>Receipts appear here as the hall office records payments.</Empty>}
      </Panel>
    </>
  )
}
