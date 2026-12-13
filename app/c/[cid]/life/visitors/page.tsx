import { notFound } from 'next/navigation'
import { ActionForm, SelectField, TextField } from '@/components/form'
import { Empty, PageTitle, Panel } from '@/components/shell'
import { asMe, loadCollege } from '@/lib/college'
import { listHalls, listStudents } from '@/lib/hall'
import { listExpected, listVisits, type Visit } from '@/lib/life'
import { today } from '@/lib/money'
import { arriveExpectedAction, cancelExpectedAction, expectVisitorAction, logVisitAction, signOutVisitAction } from '../../life-actions'
import { LifeTabs } from '../tabs'

const time = (d: Date) => new Date(d).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })
const day = (d: Date) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })

export default async function Visitors({ params }: PageProps<'/c/[cid]/life/visitors'>) {
  const { cid } = await params
  const { on, isStaff, has, hallIds } = await loadCollege(cid)
  if (!on('hall_life') || !(isStaff || has('student'))) notFound()

  if (!isStaff) {
    const { visits, expected } = await asMe(async (db) => ({ visits: await listVisits(db, cid), expected: (await listExpected(db, cid)).filter((e) => !e.cancelled) }))
    const t = today()
    const max = new Date(Date.parse(`${t}T00:00:00Z`) + 14 * 864e5).toISOString().slice(0, 10)
    return (
      <>
        <PageTitle label="Hall life" light="Your" bold="visitors">Tell the gate whom to expect, and see everyone the hall office signed in to see you.</PageTitle>
        <LifeTabs cid={cid} current="visitors" />
        <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
          <div className="grid content-start gap-6">
            <Panel title="Expected">
              {expected.length ? expected.map((e) => (
                <div key={e.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--rule)] py-2.5 text-[15px] first:border-t-0">
                  <span><span className="font-medium">{e.name}</span><span className="block text-sm text-[var(--muted-ink)]">{e.on_date === t ? 'Today' : e.on_date}{e.note ? ` · ${e.note}` : ''}{e.arrived ? ' · arrived' : ''}</span></span>
                  {!e.arrived && <ActionForm action={cancelExpectedAction.bind(null, cid, e.id)} submit="Cancel" tone="plain" />}
                </div>
              )) : <Empty>Nobody expected.</Empty>}
            </Panel>
            <Panel title="Signed in to see you">{visits.length ? visits.map((v) => <Row key={v.id} cid={cid} v={v} />) : <Empty>No visitors on record.</Empty>}</Panel>
          </div>
          <Panel title="Tell the gate to expect someone">
            <ActionForm action={expectVisitorAction.bind(null, cid)} submit="Add">
              <TextField label="Their name" name="name" required maxLength={120} />
              <TextField label="Phone" name="phone" type="tel" />
              <TextField label="Day" name="on" type="date" min={t} max={max} defaultValue={t} required />
              <TextField label="Note for the gate" name="note" maxLength={200} placeholder="e.g. Father, bringing a parcel" />
            </ActionForm>
          </Panel>
        </div>
      </>
    )
  }

  const { inside, todays, halls, students, expected } = await asMe(async (db) => ({
    inside: await listVisits(db, cid, { inside: true }), todays: await listVisits(db, cid, { day: today() }),
    expected: (await listExpected(db, cid, { day: today() })).filter((e) => !e.cancelled && !e.arrived),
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
          {expected.length > 0 && (
            <Panel title={`Expected today · ${expected.length}`}>
              {expected.map((e) => (
                <div key={e.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--rule)] py-2.5 text-[15px] first:border-t-0">
                  <span><span className="font-medium">{e.name}</span>{e.phone && <span className="text-[var(--muted-ink)]"> · {e.phone}</span>}
                    <span className="block text-sm text-[var(--muted-ink)]">To see {e.student}{e.room ? `, ${e.room}` : ''}{e.note ? ` · ${e.note}` : ''}</span></span>
                  <ActionForm action={arriveExpectedAction.bind(null, cid, e.id)} submit="Sign in" tone="plain" />
                </div>
              ))}
            </Panel>
          )}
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
