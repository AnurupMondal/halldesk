import { notFound } from 'next/navigation'
import { Empty, PageTitle, Panel, Stat } from '@/components/shell'
import { asMe, loadCollege } from '@/lib/college'
import { listRooms, occupancy } from '@/lib/hall'

export default async function Occupancy({ params }: PageProps<'/c/[cid]/occupancy'>) {
  const { cid } = await params
  const { isStaff, hallIds } = await loadCollege(cid)
  if (!isStaff) notFound()
  const { o, rooms } = await asMe(async (db) => ({ o: await occupancy(db, cid), rooms: await listRooms(db, cid) }))
  // Hall wardens and clerks see their own hall; college-wide roles see all.
  const halls = hallIds.length ? o.halls.filter((h) => hallIds.includes(h.id)) : o.halls

  return (
    <>
      <PageTitle label={hallIds.length ? 'Your hall' : 'All halls'} light="Room" bold="occupancy" />
      {!hallIds.length && (
        <div className="mb-8 grid gap-4 sm:grid-cols-4">
          <Stat label="Rooms" value={o.total.rooms} />
          <Stat label="Beds" value={o.total.beds} />
          <Stat label="Occupied" value={o.total.occupied} />
          <Stat label="Vacant" value={o.total.vacant} />
        </div>
      )}
      <div className="grid gap-6">
        {halls.length ? halls.map((h) => (
          <Panel key={h.id}>
            <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-xl font-semibold tracking-tight">{h.name}</h2>
              <span className="mono-label">{h.occupied} of {h.beds} beds taken · {h.vacant} vacant</span>
            </div>
            <div className="mb-4 h-2 overflow-hidden rounded-full bg-[var(--rule)]" role="img" aria-label={`${h.occupied} of ${h.beds} beds taken`}>
              <div className="h-full rounded-full bg-[var(--accent-ink)]" style={{ width: `${h.beds ? (h.occupied / h.beds) * 100 : 0}%` }} />
            </div>
            <ul className="flex flex-wrap gap-1.5" aria-label={`Rooms in ${h.name}`}>
              {rooms.filter((r) => r.hall_id === h.id).map((r) => (
                <li key={r.id} title={`${r.number}: ${r.taken} of ${r.capacity}`}
                  className={`rounded-lg border px-2 py-1 font-mono text-xs tabular-nums ${r.taken >= r.capacity ? 'border-[var(--ink)] bg-[var(--ink)] text-white' : r.taken ? 'border-[var(--accent-ink)] bg-indigo-50 text-[var(--accent-ink)]' : 'border-[var(--rule)] bg-white text-[var(--muted-ink)]'}`}>
                  {r.number} <span className="opacity-70">{r.taken}/{r.capacity}</span>
                </li>
              ))}
            </ul>
          </Panel>
        )) : <Empty>No halls yet.</Empty>}
      </div>
      <p className="mono-label mt-6">Dark: full · Indigo: part filled · White: empty</p>
    </>
  )
}
