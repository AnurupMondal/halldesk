import { notFound } from 'next/navigation'
import QRCode from 'qrcode'
import { RateStars, SkipButton } from '@/components/meal-controls'
import { Empty, PageTitle, Panel } from '@/components/shell'
import { asMe, loadCollege } from '@/lib/college'
import { addDays, dayName, getRules, listExtras, MEAL_NAMES, myMeals, myScanCode, type MyDay } from '@/lib/meals'
import { monthName, rupees, today } from '@/lib/money'
import { rateAction, skipAction } from '../meal-actions'

export default async function Meals({ params }: PageProps<'/c/[cid]/meals'>) {
  const { cid } = await params
  const { has, on } = await loadCollege(cid)
  if (!on('mess') || !has('student')) notFound()
  const t = today()
  const { code, week, past, rules, extras } = await asMe(async (db) => ({
    code: await myScanCode(db, cid),
    week: await myMeals(db, cid, t, 7),
    past: await myMeals(db, cid, addDays(t, -2), 2),
    rules: await getRules(db, cid),
    // Row-level security returns only this student's own extras.
    extras: await listExtras(db, cid, { month: `${t.slice(0, 7)}-01` }),
  }))
  const qr = code ? await QRCode.toString(code, { type: 'svg', margin: 1, color: { dark: '#0b0b12', light: '#ffffff' } }) : null
  const now = Date.now()
  const days = Object.entries(Object.groupBy(week, (m) => m.day))
  const servedAt = (m: MyDay) => Date.parse(`${m.day}T${rules.meal_times[m.meal]}:00+05:30`)
  const toRate = [...past, ...week.filter((m) => m.day === t)].filter((m) => servedAt(m) <= now && !m.away && !m.skipped).reverse()

  return (
    <>
      <PageTitle label="Mess" light="Your" bold="meals">
        Skip a meal up to {rules.skip_cutoff_hours} hours before it is served, so the mess cooks for the right number. {rules.mess_billing === 'per_meal' ? 'You pay for each meal you do not skip, and nothing for days on approved leave.' : 'Skipping does not change your mess bill; approved leave does.'}
      </PageTitle>

      <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
        <div className="grid content-start gap-6">
          {days.length ? days.map(([day, list]) => (
            <Panel key={day} title={day === t ? `Today · ${dayName(day)}` : dayName(day)}>
              {list!.map((m) => {
                const open = Date.parse(m.deadline) > now
                return (
                  <div key={m.meal} className="flex items-start justify-between gap-4 border-t border-[var(--rule)] py-3 first:border-t-0">
                    <div className="min-w-0">
                      <div className="font-medium">{MEAL_NAMES[m.meal]} <span className="mono-label ml-1">{rules.meal_times[m.meal]}</span></div>
                      <div className="text-sm text-[var(--muted-ink)]">{m.items ?? 'Menu not published yet'}</div>
                    </div>
                    {m.away ? <span className="mono-label shrink-0">On leave</span>
                      : m.scanned ? <span className="mono-label shrink-0 text-emerald-700">Eaten</span>
                      : open ? <SkipButton skipped={m.skipped} action={skipAction.bind(null, cid, m.day, m.meal)} />
                      : <span className="mono-label shrink-0">{m.skipped ? 'Skipped' : 'Cooking for you'}</span>}
                  </div>
                )
              })}
            </Panel>
          )) : <Empty>You do not eat at a mess yet. Once the hall office gives you a room in a hall with a mess, your meals show here.</Empty>}
        </div>

        <div className="grid content-start gap-6">
          {qr && (
            <Panel title="Show this at the counter">
              <div className="mx-auto w-full max-w-60 [&_svg]:h-auto [&_svg]:w-full" dangerouslySetInnerHTML={{ __html: qr }} />
              <p className="mt-3 text-center font-mono text-xl tracking-[0.3em]">{code}</p>
              <p className="mt-2 text-center text-xs text-[var(--muted-ink)]">One scan per meal. Keep this code to yourself.</p>
            </Panel>
          )}
          {toRate.length > 0 && (
            <Panel title="How was it?">
              {toRate.slice(0, 6).map((m) => (
                <div key={`${m.day}-${m.meal}`} className="flex items-center justify-between gap-3 border-t border-[var(--rule)] py-2.5 first:border-t-0">
                  <span className="text-sm">{MEAL_NAMES[m.meal]}<span className="block text-xs text-[var(--muted-ink)]">{m.day === t ? 'Today' : dayName(m.day)}</span></span>
                  <RateStars stars={m.stars} action={rateAction.bind(null, cid, m.day, m.meal)} />
                </div>
              ))}
            </Panel>
          )}
          {extras.length > 0 && (
            <Panel title={`Extras · ${rupees(extras.reduce((t, x) => t + x.amount, 0))}`}>
              {extras.map((x) => (
                <p key={x.id} className="flex justify-between gap-3 border-t border-[var(--rule)] py-2 text-sm first:border-t-0">
                  <span>{x.reverses ? `Taken off: ${x.item}` : x.item}<span className="block text-xs text-[var(--muted-ink)]">{dayName(x.day)}{x.bill_month.slice(0, 7) !== t.slice(0, 7) ? ` · on the ${monthName(x.bill_month)} bill` : ''}</span></span>
                  <span className="tabular-nums">{rupees(x.amount)}</span>
                </p>
              ))}
              <p className="mt-2 text-xs text-[var(--muted-ink)]">Added to your mess bill.</p>
            </Panel>
          )}
        </div>
      </div>
    </>
  )
}
