import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ActionForm, SelectField, TextField } from '@/components/form'
import { Empty, Fact, PageTitle, Panel } from '@/components/shell'
import { asMe, isUuid, loadCollege } from '@/lib/college'
import { getRoom, listInspections, SCORES } from '@/lib/hall'
import { addRoomItemAction, inspectRoomAction, removeRoomItemAction } from '../../actions'

const day = (d: Date) => d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })

/** One room: who lives there, who lived there before and the condition they left it in, and what is in it. */
export default async function RoomPage({ params }: PageProps<'/c/[cid]/rooms/[rid]'>) {
  const { cid, rid } = await params
  if (!isUuid(rid)) notFound()
  const { isStaff, has, hallIds } = await loadCollege(cid)
  if (!isStaff) notFound()
  const [room, inspections] = await asMe((db) => Promise.all([getRoom(db, cid, rid), listInspections(db, rid)]))
  if (!room) notFound()
  const canEdit = has('admin') || (hallIds.includes(room.hall_id) && has('hall_warden', 'hall_clerk'))
  const now = room.stays.filter((s) => !s.end_date)
  const before = room.stays.filter((s) => s.end_date)

  return (
    <>
      <Link href={`/c/${cid}/occupancy`} className="mb-6 inline-block text-sm text-[var(--muted-ink)]">← Occupancy</Link>
      <PageTitle label={`${room.hall} · ${room.type === 'twin' ? 'Twin' : 'Single'} room`} light="Room" bold={room.number}>
        {room.out_reason ? `Out of service since ${room.out_since ? day(room.out_since) : '—'}: ${room.out_reason}.` : `${now.length} of ${room.capacity} beds taken.`}
      </PageTitle>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="grid content-start gap-6">
          <Panel title="Living here">
            {now.length ? now.map((s) => (
              <Fact key={s.id} label={`Since ${day(s.start_date)}`}><Link href={`/c/${cid}/students/${s.student_id}`} className="underline-offset-2 hover:underline">{s.name}</Link></Fact>
            )) : <Empty>Nobody lives here now.</Empty>}
          </Panel>
          <Panel title="Lived here before">
            {before.length ? before.map((s) => (
              <Fact key={s.id} label={`${day(s.start_date)} – ${day(s.end_date!)}`}>
                <Link href={`/c/${cid}/students/${s.student_id}`} className="underline-offset-2 hover:underline">{s.name}</Link>
                {s.out_note && <span className="block text-sm text-[var(--muted-ink)]">On leaving: {s.out_note}</span>}
              </Fact>
            )) : <Empty>No one has left this room yet.</Empty>}
          </Panel>
          <Panel title="Inspections">
            {inspections.length ? inspections.map((i) => (
              <Fact key={i.id} label={day(new Date(`${i.on_date}T00:00:00+05:30`))}>
                {i.score}/5 · {SCORES[i.score]}{i.by ? ` · ${i.by}` : ''}
                {i.note && <span className="block text-sm text-[var(--muted-ink)]">{i.note}</span>}
              </Fact>
            )) : <Empty>Not inspected yet.</Empty>}
            {canEdit && (
              <ActionForm action={inspectRoomAction.bind(null, cid, room.id)} submit="Record inspection" className="mt-4 grid gap-3 border-t border-[var(--rule)] pt-4">
                <SelectField label="How the room is kept" name="score" options={[5, 4, 3, 2, 1].map((n) => ({ value: String(n), label: `${n} · ${SCORES[n]}` }))} placeholder="Choose a score" />
                <TextField label="Note (optional)" name="note" maxLength={300} placeholder="e.g. Clothes on the floor; heater found and removed" />
              </ActionForm>
            )}
          </Panel>
        </div>
        <Panel title="In this room">
          <p className="mb-3 text-sm text-[var(--muted-ink)]">What the room is handed over with. Students living here see this list too, so they know what to return.</p>
          {room.items.length ? (
            <ul className="mb-4">
              {room.items.map((i) => (
                <li key={i.id} className="flex items-center justify-between gap-3 border-t border-[var(--rule)] py-2.5">
                  <span>{i.qty > 1 ? `${i.qty} × ` : ''}{i.item}{i.note && <span className="block text-sm text-[var(--muted-ink)]">{i.note}</span>}</span>
                  {canEdit && <ActionForm action={removeRoomItemAction.bind(null, cid, i.id)} submit="Remove" tone="plain" />}
                </li>
              ))}
            </ul>
          ) : <Empty>Nothing listed yet.</Empty>}
          {canEdit && (
            <ActionForm action={addRoomItemAction.bind(null, cid, room.id)} submit="Add" className="mt-4 grid gap-3 border-t border-[var(--rule)] pt-4">
              <div className="grid grid-cols-[1fr_6rem] gap-3">
                <TextField label="Item" name="item" required maxLength={60} placeholder="e.g. Study table" />
                <TextField label="How many" name="qty" type="number" min={1} max={50} defaultValue="1" />
              </div>
              <TextField label="Condition (optional)" name="note" maxLength={200} placeholder="e.g. Top scratched" />
            </ActionForm>
          )}
        </Panel>
      </div>
    </>
  )
}
