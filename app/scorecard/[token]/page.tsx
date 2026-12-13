import { num } from '@/components/filters'
import { PrintButton } from '@/components/print-button'
import { Empty, PageTitle, Panel, Stat } from '@/components/shell'
import { TopBar } from '@/components/top-bar'
import { withUser } from '@/lib/db'
import { sharedScorecard } from '@/lib/meals'
import { monthName, rupees } from '@/lib/money'
import { requireUser } from '@/lib/session'

const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '—')
const hours = (h: number | null) => (h == null ? '—' : h < 48 ? `${h} h` : `${Math.round(h / 24)} days`)

/** A caterer's scorecards, shared by them with another college. Any signed-in account may read it. */
export default async function SharedScorecard({ params }: PageProps<'/scorecard/[token]'>) {
  const { token } = await params
  const user = await requireUser(`/scorecard/${token}`)
  const months = await withUser(user.id, 'web', (db) => sharedScorecard(db, token))
  const first = months[0]
  const rated = months.reduce((t, m) => t + m.rated, 0)
  const stars = rated ? months.reduce((t, m) => t + (m.avg_stars ?? 0) * m.rated, 0) / rated : null
  const expected = months.reduce((t, m) => t + m.expected, 0)
  const scanned = months.reduce((t, m) => t + m.scanned, 0)
  const filed = months.reduce((t, m) => t + m.complaints, 0)
  const closed = months.reduce((t, m) => t + m.closed, 0)
  // Cost a plate: priced grocery receipts over plates (scans, or expected if the mess does not scan). Only months with receipts count.
  const plateCost = (m: { grocery: number | null; scanned: number; expected: number }) => m.grocery != null && (m.scanned || m.expected) ? m.grocery / (m.scanned || m.expected) : null
  const costed = months.filter((m) => plateCost(m) != null)
  const avgCost = costed.length ? costed.reduce((t, m) => t + m.grocery!, 0) / costed.reduce((t, m) => t + (m.scanned || m.expected), 0) : null

  return (
    <>
      <TopBar user={user} />
      <main className="mx-auto w-full max-w-6xl px-6 py-12">
        {first ? (
          <>
            <PageTitle label={`${first.mess} · ${first.college}`} light="Caterer" bold="record">
              Shared by the mess manager. Monthly figures from HallDesk for the last twelve months: what students rated the meals, how many meals cooked were eaten, how mess complaints were handled, and the grocery cost a plate.
            </PageTitle>
            <div className="no-print mb-6"><PrintButton /></div>
            <div className="mb-6 grid grid-cols-2 gap-4 md:grid-cols-4">
              <Stat label="Average rating" value={stars ? `${stars.toFixed(1)} / 5` : '—'} note={`${rated} ratings`} />
              <Stat label="Meals eaten" value={pct(scanned, expected)} note={`${scanned} of ${expected} expected`} />
              <Stat label="Mess complaints" value={String(filed)} note={`${closed} closed`} />
              <Stat label="Grocery cost a plate" value={avgCost != null ? rupees(Math.round(avgCost * 100) / 100) : '—'} note={costed.length ? `${costed.length} months with priced receipts` : 'no priced receipts'} />
            </div>
            <Panel title="By month">
              <table className="w-full text-left text-[15px]">
                <thead><tr className="mono-label">
                  <th className="pb-2 font-normal">Month</th><th className={`${num} pb-2 font-normal`}>Rating</th><th className={`${num} pb-2 font-normal`}>Ratings</th>
                  <th className={`${num} pb-2 font-normal`}>Eaten</th><th className={`${num} pb-2 font-normal`}>Complaints</th><th className={`${num} pb-2 font-normal`}>Time to close</th><th className={`${num} pb-2 font-normal`}>Cost a plate</th>
                </tr></thead>
                <tbody>
                  {months.map((m) => (
                    <tr key={m.month} className="border-t border-[var(--rule)]">
                      <td className="py-2.5">{monthName(m.month)}</td>
                      <td className={num}>{m.avg_stars?.toFixed(1) ?? '—'}</td>
                      <td className={num}>{m.rated}</td>
                      <td className={num}>{pct(m.scanned, m.expected)}</td>
                      <td className={num}>{m.complaints}{m.complaints > m.closed ? ` (${m.complaints - m.closed} open)` : ''}</td>
                      <td className={num}>{hours(m.median_hours)}</td>
                      <td className={num}>{plateCost(m) != null ? rupees(Math.round(plateCost(m)! * 100) / 100) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-4 text-sm text-[var(--muted-ink)]">Meals eaten compares counter scans with the residents expected (not on leave, not skipped). Time to close is the median for complaints closed that month. Cost a plate is groceries received with a bill amount, divided by plates; months without priced receipts show a dash.</p>
            </Panel>
          </>
        ) : (
          <>
            <PageTitle label="Shared scorecard" light="Nothing" bold="to show" />
            <Empty>This link is not valid, has been withdrawn, or the mess has no full month on record yet.</Empty>
          </>
        )}
      </main>
    </>
  )
}
