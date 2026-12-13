import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ActionForm, SelectField, TextField } from '@/components/form'
import { Empty, PageTitle, Panel } from '@/components/shell'
import { asMe, loadCollege } from '@/lib/college'
import { listFacilities, slots, upcomingBookings, type Facility, type Slot } from '@/lib/facilities'
import { listHalls } from '@/lib/hall'
import { addDays, dayName } from '@/lib/meals'
import { today } from '@/lib/money'
import { addFacilityAction, bookFacilityAction, cancelFacilityBookingAction, closeFacilityAction } from '../../life-actions'
import { LifeTabs } from '../tabs'

/** Hall facilities booked by the slot: residents book, hall staff list facilities and see who booked. */
export default async function Facilities({ params, searchParams }: PageProps<'/c/[cid]/life/facilities'>) {
  const { cid } = await params
  const sp = await searchParams
  const { on, has, hallIds, isStaff } = await loadCollege(cid)
  if (!on('hall_life') || !(isStaff || has('student'))) notFound()
  const t = today()
  const days = Array.from({ length: 8 }, (_, i) => addDays(t, i))
  const day = days.includes(String(sp.day)) ? String(sp.day) : t
  const runs = (hallId: string) => has('admin') || (hallIds.includes(hallId) && has('hall_warden', 'hall_clerk'))

  const { list, halls, myHall, booked } = await asMe(async (db) => {
    const list = await listFacilities(db, cid)
    const myHall = (await db.query(`select a.hall_id from allotments a where a.student_id = app.my_student($1) and a.end_date is null`, [cid])).rows[0]?.hall_id as string | undefined
    return { list, myHall, halls: await listHalls(db, cid), booked: await upcomingBookings(db, cid) }
  })
  // Students see their own hall's facilities; staff see the halls they run (college-wide roles see all).
  const shown = list.filter((f) => f.hall_id === myHall || runs(f.hall_id) || has('controlling_warden'))
  const withSlots = await asMe(async (db) => Promise.all(shown.map(async (f) => ({ f, s: await slots(db, f.id, day) }))))
  const mine = halls.filter((h) => runs(h.id))
  // Today, slots that have started are past: shown greyed, not bookable.
  const now = day === t ? new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' }) : ''

  return (
    <>
      <PageTitle label="Hall life" light="Facility" bold="bookings">
        {isStaff ? 'List the hall’s bookable rooms and courts with their hours; residents book a slot up to a week ahead, one a day for each.'
          : 'Book your hall’s common room, courts or music room, up to a week ahead and one slot a day for each.'}
      </PageTitle>
      <LifeTabs cid={cid} current="facilities" />
      <nav className="mb-6 flex flex-wrap gap-2" aria-label="Day">
        {days.map((d) => (
          <Link key={d} href={`?day=${d}`} aria-current={d === day ? 'page' : undefined}
            className={`rounded-full border px-3 py-1.5 text-sm ${d === day ? 'border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)]' : 'border-[var(--rule)] bg-[var(--field)] text-[var(--muted-ink)]'}`}>
            {d === t ? 'Today' : dayName(d)}
          </Link>
        ))}
      </nav>
      <div className="grid gap-6">
        {withSlots.map(({ f, s }) => <FacilityPanel key={f.id} cid={cid} f={f} s={s.map((x) => ({ ...x, past: x.starts < now }))} day={day} canBook={f.hall_id === myHall} canRun={runs(f.hall_id)} />)}
        {!withSlots.length && <Empty>{isStaff ? 'No facilities listed yet.' : 'Your hall has no bookable facilities yet.'}</Empty>}
        {isStaff && (
          <Panel title="Booked from today">
            {booked.length ? booked.map((b) => (
              <div key={b.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--rule)] py-2 text-[15px]">
                <span>{dayName(b.on_date)}, {b.starts} · <b>{b.facility}</b> ({b.hall}) · {b.student ?? "a former resident"}</span>
                {b.hall_id && runs(b.hall_id) && <ActionForm action={cancelFacilityBookingAction.bind(null, cid, b.id)} submit="Cancel" tone="plain" />}
              </div>
            )) : <Empty>No bookings ahead.</Empty>}
          </Panel>
        )}
        {mine.length > 0 && (
          <Panel title="List a facility">
            <ActionForm action={addFacilityAction.bind(null, cid)} submit="Add facility" className="grid gap-3 md:grid-cols-3">
              <SelectField label="Hall" name="hall" options={mine.map((h) => ({ value: h.id, label: h.name }))} defaultValue={mine.length === 1 ? mine[0].id : undefined} placeholder="Choose a hall" />
              <TextField label="Name" name="name" required maxLength={60} placeholder="e.g. Badminton court" />
              <TextField label="Slot length, minutes" name="slot_minutes" type="number" min={15} max={240} step={15} defaultValue="60" />
              <TextField label="Opens" name="opens" type="time" required defaultValue="06:00" />
              <TextField label="Closes" name="closes" type="time" required defaultValue="22:00" />
            </ActionForm>
          </Panel>
        )}
      </div>
    </>
  )
}

function FacilityPanel({ cid, f, s, day, canBook, canRun }: { cid: string; f: Facility; s: (Slot & { past: boolean })[]; day: string; canBook: boolean; canRun: boolean }) {
  return (
    <Panel title={`${f.name} · ${f.hall}`}>
      <p className="mb-3 text-sm text-[var(--muted-ink)]">{f.opens}–{f.closes}, {f.slot_minutes}-minute slots · {s.filter((x) => !x.taken && !x.past).length} free on {dayName(day)}</p>
      <div className="flex flex-wrap gap-2">
        {s.map((x) => x.mine ? (
          <ActionForm key={x.starts} action={cancelFacilityBookingAction.bind(null, cid, x.booking_id!)} submit={`${x.starts} · yours, cancel`} tone="plain" />
        ) : x.taken || x.past ? (
          <span key={x.starts} className={`rounded-full border border-[var(--rule)] px-3 py-1.5 text-sm text-[var(--muted-ink)] ${x.taken ? 'line-through' : 'opacity-50'}`}>{x.starts}</span>
        ) : canBook ? (
          <ActionForm key={x.starts} action={bookFacilityAction.bind(null, cid, f.id, day, x.starts)} submit={x.starts} tone="plain" />
        ) : (
          <span key={x.starts} className="rounded-full border border-[var(--rule)] px-3 py-1.5 text-sm">{x.starts}</span>
        ))}
      </div>
      {canRun && <div className="mt-4"><ActionForm action={closeFacilityAction.bind(null, cid, f.id)} submit="Close this facility" tone="plain" /></div>}
    </Panel>
  )
}
