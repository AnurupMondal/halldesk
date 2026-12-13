import { notFound } from 'next/navigation'
import { num } from '@/components/filters'
import { Empty, PageTitle, Panel, Stat } from '@/components/shell'
import { asMe, loadCollege } from '@/lib/college'
import { dayName, dietCounts, DIETS, headcount, MEAL_NAMES, recentRatings } from '@/lib/meals'
import { today } from '@/lib/money'
import { MessTabs, pickMess } from '../pick'

export default async function Headcount({ params, searchParams }: PageProps<'/c/[cid]/mess/headcount'>) {
  const { cid } = await params
  const sp = await searchParams
  const { on } = await loadCollege(cid)
  if (!on('mess')) notFound()
  const { mess } = await pickMess(cid, sp.mess)
  if (!mess) notFound()
  const t = today()
  const { rows, ratings, diets } = await asMe(async (db) => ({ rows: await headcount(db, mess.id, t, 7), ratings: await recentRatings(db, mess.id), diets: await dietCounts(db, mess.id, t) }))
  const todays = rows.filter((r) => r.day === t)
  const days = Object.entries(Object.groupBy(rows, (r) => r.day))
  const meals = [...new Set(rows.map((r) => r.meal))]

  return (
    <>
      <PageTitle label={mess.name} light="Cook for" bold="the right number">
        Residents of {mess.halls.join(', ') || 'no hall yet'}, less those on approved leave, less meals skipped before the cutoff.
      </PageTitle>
      <MessTabs cid={cid} messId={mess.id} current="headcount" />
      <p className="no-print -mt-4 mb-6 text-sm"><a href={`/mess-screen/${cid}?mess=${mess.id}`} target="_blank" rel="noopener" className="text-[var(--accent-ink)]">Open the entrance screen</a> <span className="text-[var(--muted-ink)]">— today’s menu and numbers, full screen, for a TV at the mess. It refreshes every minute.</span></p>

      <div className="mb-6 grid grid-cols-2 gap-4 md:grid-cols-4">
        {todays.map((r) => <Stat key={r.meal} label={`${MEAL_NAMES[r.meal]} today`} value={String(r.expected)} note={`${r.scanned} scanned · ${r.skipped} skipped · ${r.away} away`} />)}
      </div>

      {diets.length > 0 && (
        <Panel title="Today’s plates by diet" className="mb-6">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[15px]">
              <thead><tr className="mono-label"><th className="pb-2 font-normal">Diet</th>{meals.map((m) => <th key={m} className={`pb-2 font-normal ${num}`}>{MEAL_NAMES[m]}</th>)}</tr></thead>
              <tbody>
                {(Object.keys(DIETS) as (keyof typeof DIETS)[]).filter((k) => diets.some((x) => x.diet === k)).map((k) => (
                  <tr key={k} className="border-t border-[var(--rule)]">
                    <td className="py-2.5 pr-3">{DIETS[k]}</td>
                    {meals.map((m) => <td key={m} className={`${num} font-medium`}>{diets.find((x) => x.diet === k && x.meal === m)?.expected ?? 0}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
        <Panel title="Next seven days">
          {rows.length ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[15px]">
                <thead><tr className="mono-label"><th className="pb-2 font-normal">Day</th>{meals.map((m) => <th key={m} className={`pb-2 font-normal ${num}`}>{MEAL_NAMES[m]}</th>)}</tr></thead>
                <tbody>
                  {days.map(([day, list]) => (
                    <tr key={day} className="border-t border-[var(--rule)]">
                      <td className="py-2.5 pr-3">{day === t ? 'Today' : dayName(day)}<div className="text-xs text-[var(--muted-ink)]">{list![0].residents} residents{list![0].away ? `, ${list![0].away} away` : ''}</div></td>
                      {list!.map((r) => <td key={r.meal} className={`${num} font-medium`} title={`${r.skipped} skipped`}>{r.expected}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <Empty>No hall eats at {mess.name} yet.</Empty>}
        </Panel>

        <Panel title="Ratings this week">
          {ratings.length ? ratings.map((r) => (
            <div key={`${r.day}-${r.meal}`} className="border-t border-[var(--rule)] py-2.5 first:border-t-0">
              <div className="flex items-baseline justify-between gap-3 text-[15px]">
                <span>{MEAL_NAMES[r.meal]} <span className="text-xs text-[var(--muted-ink)]">{dayName(r.day)}</span></span>
                <span className="tabular-nums"><span className="text-amber-500">★</span> {r.average} <span className="text-xs text-[var(--muted-ink)]">({r.ratings})</span></span>
              </div>
              {r.comments.slice(0, 2).map((c, i) => <p key={i} className="text-sm text-[var(--muted-ink)]">“{c}”</p>)}
            </div>
          )) : <Empty>No ratings yet.</Empty>}
        </Panel>
      </div>
    </>
  )
}
