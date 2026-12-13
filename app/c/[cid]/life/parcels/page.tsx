import { notFound } from 'next/navigation'
import { ActionForm, SelectField, TextField } from '@/components/form'
import { Empty, PageTitle, Panel } from '@/components/shell'
import { asMe, loadCollege } from '@/lib/college'
import { listHalls, listStudents } from '@/lib/hall'
import { listParcels, type Parcel } from '@/lib/parcels'
import { handOverParcelAction, logParcelAction } from '../../life-actions'
import { LifeTabs } from '../tabs'

const when = (d: Date) => new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })
const what = (p: Parcel) => [p.carrier, p.note].filter(Boolean).join(' · ') || 'Parcel'

/** Parcels received at the hall desk: staff log and hand over, students see what is waiting. */
export default async function Parcels({ params }: PageProps<'/c/[cid]/life/parcels'>) {
  const { cid } = await params
  const { on, has, hallIds, isStaff } = await loadCollege(cid)
  if (!on('hall_life') || !(isStaff || has('student'))) notFound()
  const runs = (hallId: string) => has('admin') || (hallIds.includes(hallId) && has('hall_warden', 'hall_clerk'))
  const { list, halls, students } = await asMe(async (db) => ({
    list: await listParcels(db, cid), halls: await listHalls(db, cid), students: isStaff ? await listStudents(db, cid) : [],
  }))
  const myHalls = halls.filter((h) => runs(h.id))
  const residents = students.filter((s) => s.hall_id && myHalls.some((h) => h.id === s.hall_id))
  const waiting = list.filter((p) => !p.collected_at)
  const done = list.filter((p) => p.collected_at)

  return (
    <>
      <PageTitle label="Hall life" light="Parcels" bold="at the desk">
        {isStaff ? 'Log a parcel or courier when it arrives; the student sees it waiting. Mark it handed over when they collect it.'
          : 'Parcels and couriers the hall desk is holding for you. Collect them from the desk.'}
      </PageTitle>
      <LifeTabs cid={cid} current="parcels" />
      <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <Panel title={`Waiting (${waiting.length})`}>
          {waiting.length ? waiting.map((p) => (
            <div key={p.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--rule)] py-3 first:border-t-0">
              <span className="min-w-0">
                {isStaff && <b>{p.student}{p.room ? `, ${p.room}` : ''} · </b>}{what(p)}
                <span className="block text-sm text-[var(--muted-ink)]">Arrived {when(p.arrived_at)}{isStaff ? ` · ${p.hall}` : ''}</span>
              </span>
              {isStaff && <ActionForm action={handOverParcelAction.bind(null, cid, p.id)} submit="Handed over" tone="plain" />}
            </div>
          )) : <Empty>Nothing waiting.</Empty>}
          {done.length > 0 && (
            <>
              <h3 className="mono-label mt-6 mb-2">Handed over, last two weeks</h3>
              {done.map((p) => (
                <p key={p.id} className="border-t border-[var(--rule)] py-2 text-sm text-[var(--muted-ink)]">{isStaff ? `${p.student} · ` : ''}{what(p)} · collected {when(p.collected_at!)}</p>
              ))}
            </>
          )}
        </Panel>
        {myHalls.length > 0 && (
          <Panel title="Log a parcel">
            <ActionForm action={logParcelAction.bind(null, cid)} submit="Log parcel" className="grid gap-3">
              <SelectField label="For" name="student_id" placeholder="Choose a resident" options={residents.map((s) => ({ value: s.id, label: `${s.name}${s.room ? `, ${s.room}` : ''}` }))} />
              <TextField label="Carrier (optional)" name="carrier" maxLength={60} placeholder="e.g. India Post, Amazon" />
              <TextField label="Note (optional)" name="note" maxLength={200} placeholder="e.g. Large box, kept in the office" />
            </ActionForm>
          </Panel>
        )}
      </div>
    </>
  )
}
