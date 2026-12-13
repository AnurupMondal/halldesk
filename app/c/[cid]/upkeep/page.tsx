import { notFound } from 'next/navigation'
import { ActionForm, SelectField, TextField } from '@/components/form'
import { Empty, PageTitle, Panel } from '@/components/shell'
import { asMe, loadCollege } from '@/lib/college'
import { listHalls } from '@/lib/hall'
import { today } from '@/lib/money'
import { listUpkeep, recentUpkeep, type Upkeep } from '@/lib/upkeep'
import { addUpkeepAction, logUpkeepAction, removeUpkeepAction } from '../actions'

const day = (s: string) => new Date(`${s}T00:00:00+05:30`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })
const when = (t: Upkeep) => t.days_left == null ? 'Never recorded, due now' : t.days_left < 0 ? `${-t.days_left} days overdue` : t.days_left === 0 ? 'Due today' : `Due in ${t.days_left} days, ${day(t.due_on!)}`

/** Preventive upkeep: recurring jobs per hall, when each was last done, and what is due. */
export default async function UpkeepPage({ params }: PageProps<'/c/[cid]/upkeep'>) {
  const { cid } = await params
  const { has, hallIds } = await loadCollege(cid)
  if (!has('admin', 'controlling_warden', 'hall_warden', 'hall_clerk')) notFound()
  const { tasks, log, halls } = await asMe(async (db) => ({ tasks: await listUpkeep(db, cid), log: await recentUpkeep(db, cid), halls: await listHalls(db, cid) }))
  // Who keeps the list: the admin anywhere, a hall warden or clerk in their own hall.
  const mine = halls.filter((h) => has('admin') || (hallIds.includes(h.id) && has('hall_warden', 'hall_clerk')))
  const runs = (hallId: string) => mine.some((h) => h.id === hallId)

  return (
    <>
      <PageTitle label="Halls" light="Preventive" bold="upkeep">
        The jobs that keep a hall safe and working, and how often each is due: clean the water tanks, service the water coolers, check fire extinguishers, pest control. Overdue jobs show in Needs attention on the home page.
      </PageTitle>
      <div className="grid gap-6">
        <Panel title="Jobs, most overdue first">
          {tasks.length ? tasks.map((t) => (
            <div key={t.id} className="grid gap-3 border-t border-[var(--rule)] py-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
              <div className="min-w-0">
                <b>{t.name}</b> <span className="text-sm text-[var(--muted-ink)]">· {t.hall} · every {t.every_days} days{t.last_done ? ` · last done ${day(t.last_done)}` : ''}</span>
                <span className={`block text-sm ${t.days_left == null || t.days_left <= 0 ? 'font-medium text-[var(--danger)]' : 'text-[var(--muted-ink)]'}`}>{when(t)}</span>
              </div>
              {runs(t.hall_id) && (
                <div className="flex flex-wrap items-end gap-2">
                  <ActionForm action={logUpkeepAction.bind(null, cid, t.id)} submit="Mark done" className="flex flex-wrap items-end gap-2">
                    <TextField label="On" name="done_on" type="date" defaultValue={today()} max={today()} />
                    <TextField label="Note (optional)" name="note" maxLength={200} />
                  </ActionForm>
                  <ActionForm action={removeUpkeepAction.bind(null, cid, t.id)} submit="Remove" tone="plain" />
                </div>
              )}
            </div>
          )) : <Empty>No upkeep jobs yet.</Empty>}
        </Panel>
        {mine.length > 0 && (
          <Panel title="Add a job">
            <ActionForm action={addUpkeepAction.bind(null, cid)} submit="Add job" className="grid gap-3 md:grid-cols-2">
              <SelectField label="Hall" name="hall" options={mine.map((h) => ({ value: h.id, label: h.name }))} defaultValue={mine.length === 1 ? mine[0].id : undefined} placeholder="Choose a hall" />
              <TextField label="Job" name="name" required maxLength={80} placeholder="e.g. Clean the overhead water tank" />
              <TextField label="Every how many days" name="every_days" type="number" min={1} max={730} required defaultValue="90" />
              <TextField label="Last done (optional)" name="last_done" type="date" max={today()} />
            </ActionForm>
          </Panel>
        )}
        <Panel title="Recently done">
          {log.length ? log.map((l) => (
            <p key={l.id} className="border-t border-[var(--rule)] py-2 text-[15px]">{day(l.done_on)} · <b>{l.name}</b>, {l.hall}{l.by ? ` · ${l.by}` : ''}{l.note ? ` · ${l.note}` : ''}</p>
          )) : <Empty>Nothing recorded yet.</Empty>}
        </Panel>
      </div>
    </>
  )
}
