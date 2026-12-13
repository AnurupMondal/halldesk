import { notFound } from 'next/navigation'
import QRCode from 'qrcode'
import { RateStars, SkipButton } from '@/components/meal-controls'
import { Empty, PageTitle, Panel } from '@/components/shell'
import { asMe, loadCollege } from '@/lib/college'
import { addDays, dayName, DIETS, getRules, listExtras, MEAL_NAMES, myDiet, myMeals, myScanCode, type MyDay } from '@/lib/meals'
import { monthName, now as clock, rupees, today } from '@/lib/money'
import { dietAction, rateAction, skipAction } from '../meal-actions'
import { ActionForm, SelectField } from '@/components/form'

export default async function Meals({ params }: PageProps<'/c/[cid]/meals'>) {
  const { cid } = await params
  const { has, on } = await loadCollege(cid)
  if (!on('mess') || !has('student')) notFound()
  const t = today()
  const { code, week, past, rules, extras, diet } = await asMe(async (db) => ({
    diet: await myDiet(db, cid),
    code: await myScanCode(db, cid),
    week: await myMeals(db, cid, t, 7),
    past: await myMeals(db, cid, addDays(t, -2), 2),
    rules: await getRules(db, cid),
    // Row-level security returns only this student's own extras.
    extras: await listExtras(db, cid, { month: `${t.slice(0, 7)}-01` }),
  }))
  const qr = code ? await QRCode.toString(code, { type: 'svg', margin: 4, color: { dark: '#0b0b12', light: '#ffffff' } }) : null
  const now = clock()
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
                      : m.scanned ? <span className="mono-label shrink-0 text-[var(--ok)]">Eaten</span>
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
          <Panel title="What you eat">
            <ActionForm action={dietAction.bind(null, cid)} submit="Save" tone="plain" className="grid gap-3">
              <SelectField label="Diet" name="diet" defaultValue={diet ?? ''} placeholder="Choose one"
                options={(['veg', 'non_veg', 'jain', 'vegan'] as const).map((k) => ({ value: k, label: DIETS[k] }))} />
            </ActionForm>
            <p className="mt-2 text-xs text-[var(--muted-ink)]">The mess counts plates of each kind from this.</p>
          </Panel>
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
