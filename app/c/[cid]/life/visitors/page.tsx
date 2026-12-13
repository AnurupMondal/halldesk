import { notFound } from 'next/navigation'
import { ActionForm, SelectField, TextField } from '@/components/form'
import { Empty, PageTitle, Panel } from '@/components/shell'
import { asMe, loadCollege } from '@/lib/college'
import { listHalls, listStudents } from '@/lib/hall'
import { listVisits, type Visit } from '@/lib/life'
import { today } from '@/lib/money'
import { logVisitAction, signOutVisitAction } from '../../life-actions'
import { LifeTabs } from '../tabs'

const time = (d: Date) => new Date(d).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })
const day = (d: Date) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })

export default async function Visitors({ params }: PageProps<'/c/[cid]/life/visitors'>) {
  const { cid } = await params
  const { on, isStaff, has, hallIds } = await loadCollege(cid)
  if (!on('hall_life') || !(isStaff || has('student'))) notFound()

  if (!isStaff) {
    const visits = await asMe((db) => listVisits(db, cid))
    return (
      <>
        <PageTitle label="Hall life" light="Your" bold="visitors">Everyone the hall office signed in to see you.</PageTitle>
        <LifeTabs cid={cid} current="visitors" />
        <Panel>{visits.length ? visits.map((v) => <Row key={v.id} cid={cid} v={v} />) : <Empty>No visitors on record.</Empty>}</Panel>
      </>
    )
  }

  const { inside, todays, halls, students } = await asMe(async (db) => ({
    inside: await listVisits(db, cid, { inside: true }), todays: await listVisits(db, cid, { day: today() }),
    halls: await listHalls(db, cid), students: await listStudents(db, cid),
  }))
  const myHalls = halls.filter((h) => has('admin') || hallIds.includes(h.id))
  const residents = students.filter((s) => s.hall_id && myHalls.some((h) => h.id === s.hall_id))

  return (
    <>
      <PageTitle label="Hall life" light="Visitor" bold="log">
        Sign visitors in at the gate and out when they leave. A student can see who came to visit them.
      </PageTitle>
      <LifeTabs cid={cid} current="visitors" />
      <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <div className="grid content-start gap-6">
          <Panel title={`Inside now · ${inside.length}`}>{inside.length ? inside.map((v) => <Row key={v.id} cid={cid} v={v} canSignOut />) : <Empty>No visitors inside.</Empty>}</Panel>
          <Panel title="Today">{todays.length ? todays.map((v) => <Row key={v.id} cid={cid} v={v} />) : <Empty>No visitors today.</Empty>}</Panel>
        </div>
        {myHalls.length > 0 && (
          <Panel title="Sign a visitor in">
            <ActionForm action={logVisitAction.bind(null, cid)} submit="Sign in">
              {myHalls.length > 1 && <SelectField label="Hall" name="hall_id" defaultValue={myHalls[0].id} options={myHalls.map((h) => ({ value: h.id, label: h.name }))} />}
              {myHalls.length === 1 && <input type="hidden" name="hall_id" value={myHalls[0].id} />}
              <TextField label="Visitor’s name" name="name" required />
              <TextField label="Phone" name="phone" type="tel" />
              <SelectField label="Here to see" name="student_id" defaultValue="none" options={[{ value: 'none', label: 'Nobody in particular' }, ...residents.map((s) => ({ value: s.id, label: `${s.name}${s.room ? `, ${s.room}` : ''}` }))]} />
              <TextField label="Purpose" name="purpose" placeholder="e.g. Parent, delivery, repair" />
            </ActionForm>
          </Panel>
        )}
      </div>
    </>
  )
}

function Row({ cid, v, canSignOut }: { cid: string; v: Visit; canSignOut?: boolean }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--rule)] py-2.5 text-[15px] first:border-t-0">
      <div>
        <span className="font-medium">{v.name}</span>{v.phone && <span className="text-[var(--muted-ink)]"> · {v.phone}</span>}
        <div className="text-sm text-[var(--muted-ink)]">{v.hall}{v.student ? ` · to see ${v.student}` : ''}{v.purpose ? ` · ${v.purpose}` : ''}</div>
      </div>
      <div className="flex items-center gap-3 text-sm tabular-nums">
        <span>{day(v.in_at)}, {time(v.in_at)}{v.out_at ? ` – ${time(v.out_at)}` : ''}</span>
        {canSignOut && !v.out_at && <ActionForm action={signOutVisitAction.bind(null, cid, v.id)} submit="Sign out" tone="plain" className="flex" />}
      </div>
    </div>
  )
}
