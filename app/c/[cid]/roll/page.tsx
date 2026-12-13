import Link from 'next/link'
import { notFound } from 'next/navigation'
import { GlassButton } from '@/components/liquid-glass'
import { Checkbox } from '@/components/liquid-glass/controls/Checkbox'
import { FilterSelect } from '@/components/filters'
import { ActionForm, SelectField, TextField } from '@/components/form'
import { Empty, PageTitle, Panel } from '@/components/shell'
import { asMe, loadCollege } from '@/lib/college'
import { listHalls } from '@/lib/hall'
import { absentees, addDays, dayName, listLateEntries, rollSheet } from '@/lib/meals'
import { today } from '@/lib/money'
import { deleteLateEntryAction, lateEntryAction, takeRollAction } from '../meal-actions'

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
  const { sheet, missing, residents, late } = await asMe(async (db) => {
    const sheet = await rollSheet(db, hallId, date)
    return {
      sheet, missing: await absentees(db, hallId),
      residents: date === t ? sheet.lines : (await rollSheet(db, hallId, t)).lines,
      late: (await listLateEntries(db, cid)).filter((l) => l.hall === halls.find((h) => h.id === hallId)?.name),
    }
  })
  const nowIst = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 16)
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

      <Panel title="Late entries · last 30 days" className="mt-6">
        <p className="mb-4 text-sm text-[var(--muted-ink)]">Record a resident coming in after the gate closes. They see it in their updates; three or more in 30 days is marked.</p>
        {residents.length > 0 && (
          <ActionForm action={lateEntryAction.bind(null, cid)} submit="Record late entry" className="mb-6 grid gap-3 sm:grid-cols-3">
            <SelectField label="Student" name="student" placeholder="Choose a resident" options={residents.map((l) => ({ value: l.student_id, label: `${l.name} · ${l.room}` }))} />
            <TextField label="Came in at" name="came_in_at" type="datetime-local" defaultValue={nowIst} required />
            <TextField label="Reason they gave" name="reason" maxLength={300} />
          </ActionForm>
        )}
        {late.length ? late.map((l) => (
          <div key={l.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--rule)] py-3 first:border-t-0">
            <span>
              <Link href={`/c/${cid}/students/${l.student_id}`} className="font-medium hover:text-[var(--accent-ink)]">{l.student}</Link>
              {l.room && <span className="text-sm text-[var(--muted-ink)]"> · {l.room}</span>}
              {l.times_30 >= 3 && <span className="mono-label ml-2 text-[var(--danger)]">{l.times_30} times in 30 days</span>}
              <span className="block text-xs text-[var(--muted-ink)]">{time(l.came_in_at)}{l.reason ? ` · ${l.reason}` : ''}{l.recorded_by ? ` · recorded by ${l.recorded_by}` : ''}</span>
            </span>
            {Date.now() - new Date(l.created_at).getTime() < 864e5 && <ActionForm action={deleteLateEntryAction.bind(null, cid, l.id)} submit="Remove" tone="plain" />}
          </div>
        )) : <Empty>Nobody has come in late.</Empty>}
      </Panel>
    </>
  )
}
