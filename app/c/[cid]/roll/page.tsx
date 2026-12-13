import Link from 'next/link'
import { notFound } from 'next/navigation'
import { GlassButton } from '@/components/liquid-glass'
import { Checkbox } from '@/components/liquid-glass/controls/Checkbox'
import { FilterSelect } from '@/components/filters'
import { ActionForm } from '@/components/form'
import { Empty, PageTitle, Panel } from '@/components/shell'
import { asMe, loadCollege } from '@/lib/college'
import { listHalls } from '@/lib/hall'
import { absentees, addDays, dayName, rollSheet } from '@/lib/meals'
import { today } from '@/lib/money'
import { takeRollAction } from '../meal-actions'

const time = (d: Date) => new Date(d).toLocaleString('en-IN', { timeStyle: 'short', dateStyle: 'medium', timeZone: 'Asia/Kolkata' })

/** Night roll call: tick who is absent; everyone else in the hall is present, and approved leave is excused. */
export default async function RollCall({ params, searchParams }: PageProps<'/c/[cid]/roll'>) {
  const { cid } = await params
  const sp = await searchParams
  const { on, has, hallIds } = await loadCollege(cid)
  if (!on('leave')) notFound()
  const collegeWide = has('admin', 'controlling_warden')
  const halls = (await asMe((db) => listHalls(db, cid))).filter((h) => collegeWide || (hallIds.includes(h.id) && has('hall_warden', 'hall_clerk')))
  if (!halls.length) notFound()
  const t = today()
  const nights = Array.from({ length: 8 }, (_, i) => addDays(t, -i))
  const hallId = typeof sp.hall === 'string' && halls.some((h) => h.id === sp.hall) ? sp.hall : halls[0].id
  const date = typeof sp.date === 'string' && nights.includes(sp.date) ? sp.date : t
  const { sheet, missing } = await asMe(async (db) => ({ sheet: await rollSheet(db, hallId, date), missing: await absentees(db, hallId) }))
  const counts = { leave: sheet.lines.filter((l) => l.on_leave).length, absent: sheet.lines.filter((l) => l.status === 'absent').length }

  return (
    <>
      <PageTitle label={sheet.taken ? `Taken ${time(sheet.taken.taken_at)}${sheet.taken.taken_by ? ` by ${sheet.taken.taken_by}` : ''}` : 'Not taken yet'} light="Night" bold="roll call">
        Tick whoever is not in the hall. Everyone else is marked present; students on approved leave are excused. You can correct the last seven nights.
      </PageTitle>
      <form className="mb-8 flex flex-wrap items-center gap-3">
        {halls.length > 1 && <FilterSelect name="hall" label="Hall" value={hallId} options={halls.map((h) => ({ value: h.id, label: h.name }))} />}
        <FilterSelect name="date" label="Night" value={date} options={nights.map((n, i) => ({ value: n, label: i === 0 ? `Tonight, ${dayName(n)}` : dayName(n) }))} />
        <GlassButton type="submit" size="lg">Show</GlassButton>
      </form>

      <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <Panel title={`${sheet.lines.length} living here · ${counts.leave} on leave${sheet.taken ? ` · ${counts.absent} absent` : ''}`}>
          {sheet.lines.length ? (
            <ActionForm action={takeRollAction.bind(null, cid, hallId, date)} submit={sheet.taken ? 'Save corrections' : 'Save roll call'} className="grid gap-1">
              <ul className="grid sm:grid-cols-2">
                {sheet.lines.map((l) => (
                  <li key={l.student_id} className="flex items-center justify-between gap-3 border-t border-[var(--rule)] py-3 sm:odd:pr-4">
                    {l.on_leave
                      ? <><span><span className="font-medium">{l.name}</span> <span className="text-sm text-[var(--muted-ink)]">· {l.room}</span></span><span className="mono-label">on leave</span></>
                      : <Checkbox name={`absent_${l.student_id}`} checked={l.status === 'absent'} label={l.name} description={`Room ${l.room}`} color="#d23f31" />}
                  </li>
                ))}
              </ul>
            </ActionForm>
          ) : <Empty>Nobody was living in this hall that night.</Empty>}
        </Panel>

        <Panel title="Absent without leave · last 30 nights">
          {missing.length ? missing.map((m) => (
            <div key={m.student_id} className="flex items-baseline justify-between gap-3 border-t border-[var(--rule)] py-3 first:border-t-0">
              <Link href={`/c/${cid}/students/${m.student_id}`} className="font-medium hover:text-[var(--accent-ink)]">{m.name}</Link>
              <span className="text-sm text-[var(--muted-ink)]">{m.nights} {m.nights === 1 ? 'night' : 'nights'} · last {dayName(m.last)}</span>
            </div>
          )) : <Empty>Nobody has been absent without leave.</Empty>}
        </Panel>
      </div>
    </>
  )
}
