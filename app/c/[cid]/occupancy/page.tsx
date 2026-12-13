import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ActionForm, SelectField, TextField } from '@/components/form'
import { Empty, PageTitle, Panel, Stat } from '@/components/shell'
import { asMe, loadCollege } from '@/lib/college'
import { listRooms, occupancy } from '@/lib/hall'
import { roomBackAction, roomOutAction } from '../actions'

export default async function Occupancy({ params }: PageProps<'/c/[cid]/occupancy'>) {
  const { cid } = await params
  const { isStaff, hallIds, has } = await loadCollege(cid)
  if (!isStaff) notFound()
  const { o, rooms } = await asMe(async (db) => ({ o: await occupancy(db, cid), rooms: await listRooms(db, cid) }))
  // Hall wardens and clerks see their own hall; college-wide roles see all.
  const halls = hallIds.length ? o.halls.filter((h) => hallIds.includes(h.id)) : o.halls
  // Who can take rooms out of service: the admin anywhere, a hall warden or clerk in their hall.
  const mine = rooms.filter((r) => has('admin') || (hallIds.includes(r.hall_id) && has('hall_warden', 'hall_clerk')))
  const down = mine.filter((r) => r.out_reason)
  const day = (d: Date) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })

  return (
    <>
      <PageTitle label={hallIds.length ? 'Your hall' : 'All halls'} light="Room" bold="occupancy">
        <Link href={`/c/${cid}/upkeep`} className="text-[var(--accent-ink)]">Preventive upkeep: water tanks, coolers, fire safety →</Link>
      </PageTitle>
      {!hallIds.length && (
        <div className={`mb-8 grid gap-4 ${o.total.out_beds ? 'sm:grid-cols-5' : 'sm:grid-cols-4'}`}>
          <Stat label="Rooms" value={o.total.rooms} />
          <Stat label="Beds" value={o.total.beds} />
          <Stat label="Occupied" value={o.total.occupied} />
          <Stat label="Vacant" value={o.total.vacant} />
          {o.total.out_beds > 0 && <Stat label="Out of service" value={o.total.out_beds} />}
        </div>
      )}
      <div className="grid gap-6">
        {halls.length ? halls.map((h) => (
          <Panel key={h.id}>
            <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-xl font-semibold tracking-tight">{h.name}</h2>
              <span className="mono-label">{h.occupied} of {h.beds} beds taken · {h.vacant} vacant{h.out_beds ? ` · ${h.out_beds} out of service` : ''}</span>
            </div>
            <div className="mb-4 h-2 overflow-hidden rounded-full bg-[var(--rule)]" role="img" aria-label={`${h.occupied} of ${h.beds} beds taken`}>
              <div className="h-full rounded-full bg-[var(--accent-ink)]" style={{ width: `${h.beds ? (h.occupied / h.beds) * 100 : 0}%` }} />
            </div>
            <ul className="flex flex-wrap gap-1.5" aria-label={`Rooms in ${h.name}`}>
              {rooms.filter((r) => r.hall_id === h.id).map((r) => (
                <li key={r.id} title={`${r.number}: ${r.taken} of ${r.capacity}${r.out_reason ? ` · out of service: ${r.out_reason}` : ''}`}
                  className={`rounded-lg border px-2 py-1 font-mono text-xs tabular-nums ${r.out_reason ? 'border-dashed border-[var(--warn)] bg-[var(--warn-soft)] text-[var(--warn)]' : r.taken >= r.capacity ? 'border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)]' : r.taken ? 'border-[var(--accent-ink)] bg-[var(--accent-soft)] text-[var(--accent-ink)]' : 'border-[var(--muted-ink)]/50 bg-transparent text-[var(--ink)]'}`}>
                  <Link href={`/c/${cid}/rooms/${r.id}`}>{r.number} <span className="opacity-70">{r.taken}/{r.capacity}</span>{r.out_reason && <span className="sr-only"> out of service</span>}</Link>
                </li>
              ))}
            </ul>
          </Panel>
        )) : <Empty>No halls yet.</Empty>}
      </div>
      <p className="mono-label mt-6">Solid: full · Indigo: part filled · Outlined: empty · Dashed amber: out of service</p>
      {mine.length > 0 && (
        <Panel title="Rooms out of service" className="mt-8">
          {down.length ? down.map((r) => (
            <div key={r.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--rule)] py-3 first:border-t-0">
              <span><b>{r.hall} · {r.number}</b> {r.out_reason}<span className="block text-xs text-[var(--muted-ink)]">Since {r.out_since ? day(r.out_since) : '—'}{r.taken ? ` · ${r.taken} still living here` : ''}</span></span>
              <ActionForm action={roomBackAction.bind(null, cid, r.id)} submit="Back in service" tone="plain" />
            </div>
          )) : <Empty>Every room can be allotted.</Empty>}
          <ActionForm action={roomOutAction.bind(null, cid)} submit="Take out of service" className="mt-4 grid gap-3 border-t border-[var(--rule)] pt-4 sm:grid-cols-2">
            <SelectField label="Room" name="room" placeholder="Choose a room" options={mine.filter((r) => !r.out_reason).map((r) => ({ value: r.id, label: `${r.hall} · ${r.number}` }))} />
            <TextField label="Why" name="reason" required maxLength={200} placeholder="Ceiling leak, door being replaced" />
          </ActionForm>
          <p className="mt-2 text-xs text-[var(--muted-ink)]">Students already in the room stay; it just will not be allotted until it is back.</p>
        </Panel>
      )}
    </>
  )
}
