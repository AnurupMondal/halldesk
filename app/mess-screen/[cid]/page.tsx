import { notFound } from 'next/navigation'
import { AutoRefresh } from '@/components/auto-refresh'
import { asMe, loadCollege } from '@/lib/college'
import { dayName, DIETS, dietCounts, getMenu, getRules, headcount, servedMeals } from '@/lib/meals'
import { now as clock, today } from '@/lib/money'
import { pickMess } from '@/app/c/[cid]/mess/pick'

/** For a screen at the mess entrance: today's menu, which meal is on, and the numbers. Refreshes every minute. */
export default async function MessScreen({ params, searchParams }: PageProps<'/mess-screen/[cid]'>) {
  const { cid } = await params
  const sp = await searchParams
  if (!(await loadCollege(cid)).on('mess')) notFound()
  const { mess } = await pickMess(cid, sp.mess)
  if (!mess) notFound()
  const t = today()
  const { menu, rules, counts, diets } = await asMe(async (db) => ({
    menu: await getMenu(db, mess.id), rules: await getRules(db, cid),
    counts: await headcount(db, mess.id, t, 1), diets: await dietCounts(db, mess.id, t),
  }))
  const weekday = ((new Date(`${t}T00:00:00Z`).getUTCDay() + 6) % 7) + 1  // ISO: Monday 1
  const meals = servedMeals(rules)
  const now = new Date(clock() + 5.5 * 3600e3).toISOString().slice(11, 16)  // HH:MM in IST
  // The meal on now is the last one whose time has come; before breakfast, breakfast is next.
  const current = [...meals].reverse().find((m) => m.at <= now)?.meal ?? meals[0]?.meal

  return (
    <main className="min-h-dvh bg-[#0b0b12] px-10 py-8 text-white">
      <AutoRefresh seconds={60} />
      <header className="mb-8 flex items-baseline justify-between">
        <h1 className="text-4xl font-semibold tracking-tight">{mess.name}</h1>
        <p className="text-2xl text-white/60">{dayName(t)} · {now}</p>
      </header>
      <div className="grid gap-5 lg:grid-cols-4">
        {meals.map((m) => {
          const c = counts.find((x) => x.meal === m.meal)
          const on = m.meal === current
          return (
            <section key={m.meal} className={`rounded-3xl p-6 ${on ? 'bg-[#3d3df5]' : 'bg-white/[0.06]'}`}>
              <div className="flex items-baseline justify-between">
                <h2 className="text-2xl font-semibold">{m.name}</h2>
                <span className="text-lg text-white/70">{m.at}</span>
              </div>
              <p className="mt-4 min-h-24 text-2xl leading-snug">{menu.find((x) => x.weekday === weekday && x.meal === m.meal)?.items ?? <span className="text-white/40">Menu not set</span>}</p>
              {c && (
                <div className="mt-6 flex items-end justify-between border-t border-white/20 pt-4">
                  <div><div className="text-5xl font-semibold tabular-nums">{c.expected}</div><div className="text-sm uppercase tracking-wider text-white/60">expected</div></div>
                  <div className="text-right"><div className="text-3xl font-semibold tabular-nums">{c.scanned}</div><div className="text-sm uppercase tracking-wider text-white/60">served</div></div>
                </div>
              )}
              {on && (
                <p className="mt-3 text-lg text-white/80">
                  {diets.filter((d) => d.meal === m.meal && d.expected > 0).map((d) => `${DIETS[d.diet]} ${d.expected}`).join(' · ')}
                </p>
              )}
            </section>
          )
        })}
      </div>
    </main>
  )
}
