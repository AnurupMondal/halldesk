import { notFound } from 'next/navigation'
import { ActionForm, SelectField, TextField } from '@/components/form'
import { Empty, PageTitle, Panel } from '@/components/shell'
import { asMe, loadCollege } from '@/lib/college'
import { listHalls } from '@/lib/hall'
import { listGuestBookings, listGuestRooms, type GuestBooking } from '@/lib/life'
import { addDays, dayName } from '@/lib/meals'
import { rupees, today } from '@/lib/money'
import { addGuestRoomAction, cancelGuestAction, decideGuestAction, guestPaidAction, requestGuestRoomAction } from '../../life-actions'
import { LifeTabs } from '../tabs'

const STATUS = { requested: 'Waiting for the hall office', confirmed: 'Confirmed', declined: 'Not available', cancelled: 'Cancelled' }
const nights = (b: GuestBooking) => Math.round((Date.parse(b.to_date) - Date.parse(b.from_date)) / 864e5)
const stay = (b: GuestBooking) => `${dayName(b.from_date)} to ${dayName(b.to_date)} · ${nights(b)} ${nights(b) === 1 ? 'night' : 'nights'} · ${rupees(b.fee)}`

export default async function Guests({ params }: PageProps<'/c/[cid]/life/guests'>) {
  const { cid } = await params
  const { on, has, hallIds, isStaff } = await loadCollege(cid)
  if (!on('hall_life') || !(isStaff || has('student'))) notFound()
  const { rooms, bookings, halls } = await asMe(async (db) => ({
    rooms: await listGuestRooms(db, cid), bookings: await listGuestBookings(db, cid), halls: await listHalls(db, cid),
  }))
  const t = today()
  const runs = (hallId: string) => has('admin') || (hallIds.includes(hallId) && has('hall_warden', 'hall_clerk'))
  const myHalls = halls.filter((h) => runs(h.id))
  const open = rooms.filter((r) => r.active)

  return (
    <>
      <PageTitle label="Hall life" light="Guest" bold="rooms">
        {isStaff ? 'Students ask for a guest room for visiting family; confirm, decline, and mark the fee paid when it is collected.'
          : 'Ask for a hall guest room for a visiting parent or relative, up to seven nights. The hall office confirms it; the fee is paid at the office.'}
      </PageTitle>
      <LifeTabs cid={cid} current="guests" />
      <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <Panel title={isStaff ? 'Requests and upcoming stays' : 'Your requests'}>
          {bookings.length ? bookings.map((b) => (
            <div key={b.id} className="border-t border-[var(--rule)] py-4 first:border-t-0">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                <span className="font-medium">{b.guest_name} <span className="text-sm font-normal text-[var(--muted-ink)]">({b.relation}{isStaff ? `, for ${b.student}` : ''})</span></span>
                <span className="mono-label">{STATUS[b.status]}{b.paid_on ? ' · paid' : ''}</span>
              </div>
              <p className="text-sm text-[var(--muted-ink)]">{b.hall}, {b.room} · {stay(b)}{isStaff && b.guest_phone ? ` · ${b.guest_phone}` : ''}</p>
              {b.note && <p className="text-sm">Note: {b.note}</p>}
              <div className="mt-2 flex flex-wrap items-end gap-2">
                {isStaff && runs(b.hall_id) && b.status === 'requested' && (
                  <>
                    <ActionForm action={decideGuestAction.bind(null, cid, b.id, true)} submit="Confirm" className="flex" />
                    <ActionForm action={decideGuestAction.bind(null, cid, b.id, false)} submit="Decline" tone="plain" className="flex flex-wrap items-end gap-2">
                      <TextField label="Why not" name="note" className="w-44" />
                    </ActionForm>
                  </>
                )}
                {isStaff && runs(b.hall_id) && b.status === 'confirmed' && !b.paid_on && (
                  <ActionForm action={guestPaidAction.bind(null, cid, b.id)} submit={`Mark ${rupees(b.fee)} paid`} tone="plain" className="flex flex-wrap items-end gap-2">
                    <TextField label="Receipt or reference" name="ref" className="w-44" />
                  </ActionForm>
                )}
                {!b.paid_on && (runs(b.hall_id) || !isStaff) && <ActionForm action={cancelGuestAction.bind(null, cid, b.id)} submit="Cancel" tone="plain" className="flex" />}
              </div>
            </div>
          )) : <Empty>{isStaff ? 'No requests or upcoming stays.' : 'You have not asked for a guest room.'}</Empty>}
        </Panel>

        <div className="grid content-start gap-6">
          {!isStaff && (
            <Panel title="Ask for a guest room">
              {open.length ? (
                <ActionForm action={requestGuestRoomAction.bind(null, cid)} submit="Send request" className="grid gap-3">
                  <SelectField label="Room" name="room" placeholder="Choose a room" options={open.map((r) => ({ value: r.id, label: `${r.hall} · ${r.name} · ${rupees(r.nightly_rate)} a night` }))} />
                  <TextField label="Guest’s name" name="guest" required maxLength={120} />
                  <TextField label="Relation" name="relation" placeholder="Mother, uncle…" required maxLength={60} />
                  <TextField label="Guest’s phone (optional)" name="phone" type="tel" maxLength={20} />
                  <div className="grid grid-cols-2 gap-3">
                    <TextField label="Arriving" name="from" type="date" min={t} max={addDays(t, 90)} required />
                    <TextField label="Leaving" name="to" type="date" min={addDays(t, 1)} max={addDays(t, 97)} required />
                  </div>
                </ActionForm>
              ) : <Empty>No guest rooms have been set up yet.</Empty>}
            </Panel>
          )}
          <Panel title="Guest rooms">
            {rooms.length ? rooms.map((r) => (
              <div key={r.id} className="flex justify-between gap-3 border-t border-[var(--rule)] py-2.5 text-[15px] first:border-t-0">
                <span>{r.hall} · {r.name}{!r.active && <span className="mono-label ml-2">closed</span>}</span><span className="tabular-nums">{rupees(r.nightly_rate)} a night</span>
              </div>
            )) : <Empty>None yet.</Empty>}
            {myHalls.length > 0 && (
              <details className="mt-4 border-t border-[var(--rule)] pt-4">
                <summary className="cursor-pointer text-sm font-medium">Add a guest room</summary>
                <ActionForm action={addGuestRoomAction.bind(null, cid)} submit="Add room" className="mt-3 grid gap-3">
                  <SelectField label="Hall" name="hall" defaultValue={myHalls[0].id} options={myHalls.map((h) => ({ value: h.id, label: h.name }))} />
                  <TextField label="Name" name="name" placeholder="Guest room 1" required maxLength={60} />
                  <TextField label="Nightly rate (₹)" name="rate" type="number" min={0} step="1" required />
                </ActionForm>
              </details>
            )}
          </Panel>
        </div>
      </div>
    </>
  )
}
