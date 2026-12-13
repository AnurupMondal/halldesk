import { notFound } from 'next/navigation'
import { GlassButton } from '@/components/liquid-glass'
import { MonthInput, num } from '@/components/filters'
import { PrintButton } from '@/components/print-button'
import { Empty, PageTitle, Panel, Stat } from '@/components/shell'
import { asMe, loadCollege } from '@/lib/college'
import { MEAL_NAMES, scorecard, scorecardShare } from '@/lib/meals'
import { ActionForm, CopyLink } from '@/components/form'
import { scorecardCostAction, shareScorecardAction, withdrawScorecardAction } from '../../meal-actions'
import { monthName, monthStart, today } from '@/lib/money'
import { MessTabs, pickMess } from '../pick'

const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '—')

export default async function Scorecard({ params, searchParams }: PageProps<'/c/[cid]/mess/scorecard'>) {
  const { cid } = await params
  const sp = await searchParams
  const { college, on, has, messIds } = await loadCollege(cid)
  if (!on('mess') || !on('scorecard')) notFound()
  const { mess } = await pickMess(cid, sp.mess)
  if (!mess) notFound()
  const thisMonth = monthStart(today())
  const asked = monthStart(typeof sp.month === 'string' ? sp.month : thisMonth)
  const month = asked > thisMonth ? thisMonth : asked
  const [s, share] = await asMe((db) => Promise.all([scorecard(db, mess.id, month), scorecardShare(db, mess.id)]))
  const caterer = has('mess_manager') && messIds.includes(mess.id)
  const origin = process.env.BETTER_AUTH_URL ?? 'http://localhost:3000'
  const c = s.complaints

  return (
    <>
      <div className="no-print">
        <PageTitle label={mess.name} light="Caterer" bold="scorecard">
          How the mess did in the month: what students rated the meals, how many of the meals cooked were eaten, and how quickly mess complaints were closed.
        </PageTitle>
        <MessTabs cid={cid} messId={mess.id} current="scorecard" />
        <form className="mb-8 flex flex-wrap items-center gap-3">
          <input type="hidden" name="mess" value={mess.id} />
          <MonthInput value={month} max={thisMonth} />
          <GlassButton type="submit" size="lg">Show</GlassButton>
          <PrintButton />
        </form>
      </div>
      <p className="mono-label mb-2 hidden print:block">{college.name} · {mess.name} · scorecard for {monthName(month)}</p>

      <div className="mb-6 grid grid-cols-2 gap-4 md:grid-cols-4">
        <Stat label="Average rating" value={s.stars ? `${s.stars.toFixed(1)} / 5` : '—'} note={`${s.rated} ratings`} />
        <Stat label="Meals eaten" value={pct(s.scanned, s.expected)} note={`${s.scanned} of ${s.expected} expected`} />
        <Stat label="Mess complaints" value={String(c.filed)} note={`${c.closed} closed, ${c.open} open`} />
        <Stat label="Time to close" value={c.median_hours == null ? '—' : c.median_hours < 48 ? `${c.median_hours} h` : `${Math.round(c.median_hours / 24)} days`} note="median" />
      </div>

      <Panel title={`By meal · ${monthName(month)}${month === thisMonth ? ' so far' : ''}`}>
        {s.meals.length ? (
          <table className="w-full text-left text-[15px]">
            <thead><tr className="mono-label"><th className="pb-2 font-normal">Meal</th><th className={`${num} pb-2 font-normal`}>Rating</th><th className={`${num} pb-2 font-normal`}>Ratings</th><th className={`${num} pb-2 font-normal`}>Expected</th><th className={`${num} pb-2 font-normal`}>Scanned</th><th className={`${num} pb-2 font-normal`}>Eaten</th></tr></thead>
            <tbody>
              {s.meals.map((m) => (
                <tr key={m.meal} className="border-t border-[var(--rule)]">
                  <td className="py-2.5">{MEAL_NAMES[m.meal]}</td>
                  <td className={num}>{m.avg_stars?.toFixed(1) ?? '—'}</td>
                  <td className={num}>{m.ratings}</td>
                  <td className={num}>{m.expected}</td>
                  <td className={num}>{m.scanned}</td>
                  <td className={num}>{pct(m.scanned, m.expected)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <Empty>No meals served in {monthName(month)}.</Empty>}
        <p className="mt-4 text-sm text-[var(--muted-ink)]">Expected counts residents not on leave who did not skip. Scans only count when the counter scans codes.</p>
      </Panel>

      {(caterer || share) && (
        <Panel title="Take your record with you" className="no-print mt-6 max-w-2xl">
          {share ? (
            <>
              <p className="mb-3 text-[15px]">Shared since {new Date(share.shared_at).toLocaleDateString('en-IN', { dateStyle: 'medium' })}. Anyone signed in to HallDesk with this link sees the last twelve months: ratings, meals eaten against expected, and mess complaints. No student names or comments.</p>
              <CopyLink url={`${origin}/scorecard/${share.token}`} />
              <p className="mt-3 text-sm text-[var(--muted-ink)]">{share.share_cost ? 'It also shows your grocery spend and cost a plate from priced store receipts.' : 'Grocery spend and cost a plate are not shown.'}</p>
              {caterer && (
                <div className="mt-4 flex flex-wrap gap-3">
                  <ActionForm action={scorecardCostAction.bind(null, cid, mess.id, !share.share_cost)} submit={share.share_cost ? 'Stop showing cost a plate' : 'Also show cost a plate'} tone="plain" />
                  <ActionForm action={withdrawScorecardAction.bind(null, cid, mess.id)} submit="Withdraw the link" tone="danger" />
                </div>
              )}
            </>
          ) : (
            <ActionForm action={shareScorecardAction.bind(null, cid, mess.id)} submit="Create a share link">
              <p className="text-[15px]">Bidding for a mess at another college? Share this mess&rsquo;s monthly scorecards with them by a link. You can withdraw it at any time.</p>
              <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="consent" className="mt-1" /> I agree to share {mess.name}&rsquo;s scorecards for the last twelve months with whoever I send the link to.</label>
            </ActionForm>
          )}
        </Panel>
      )}
    </>
  )
}
