import { notFound } from 'next/navigation'
import { GlassButton } from '@/components/liquid-glass'
import { Checkbox } from '@/components/liquid-glass/controls/Checkbox'
import { FilterSelect } from '@/components/filters'
import { ActionForm } from '@/components/form'
import { Empty, PageTitle, Panel } from '@/components/shell'
import { asMe, loadCollege } from '@/lib/college'
import { listHalls, listRooms } from '@/lib/hall'
import { allotManyAction } from '../../actions'

/** Start of term: fill a hall's free beds with students who have no room, in one go. The office reviews the pairs first. */
export default async function AllotMany({ params, searchParams }: PageProps<'/c/[cid]/students/allot'>) {
  const { cid } = await params
  const sp = await searchParams
  const { has, hallIds } = await loadCollege(cid)
  const halls = (await asMe((db) => listHalls(db, cid))).filter((h) => has('admin') || (has('hall_clerk') && hallIds.includes(h.id)))
  if (!halls.length) notFound()
  const hallId = typeof sp.hall === 'string' && halls.some((h) => h.id === sp.hall) ? sp.hall : halls[0].id
  const { waiting, rooms } = await asMe(async (db) => ({
    // Only students who have never had a room: former residents without one have left, and stay out.
    waiting: (await db.query(`select s.id, s.name from students s where s.college_id = $1 and s.erased_at is null
      and not exists (select 1 from allotments a where a.student_id = s.id) order by s.admitted_on, s.name`, [cid])).rows as { id: string; name: string }[],
    rooms: await listRooms(db, cid, { hallId, vacantOnly: true }),
  }))
  // One slot per free bed, rooms in number order, so twins fill up before the next room is opened.
  const beds = rooms.flatMap((r) => Array.from({ length: r.capacity - r.taken }, () => r))
  const pairs = waiting.slice(0, beds.length).map((s, i) => ({ s, r: beds[i] }))
  const hallName = halls.find((h) => h.id === hallId)!.name

  return (
    <>
      <PageTitle label="Start of term" light="Allot" bold="several rooms">
        Newly admitted students (never given a room) are matched to {hallName}’s free beds in room order. Untick anyone who should wait or go to another hall, then allot. Each student can still be moved from their own page.
      </PageTitle>
      {halls.length > 1 && (
        <form className="mb-8 flex flex-wrap items-center gap-3">
          <FilterSelect name="hall" label="Hall" value={hallId} options={halls.map((h) => ({ value: h.id, label: h.name }))} />
          <GlassButton type="submit" size="lg">Show</GlassButton>
        </form>
      )}
      <Panel title={`${waiting.length} waiting for a room · ${beds.length} free ${beds.length === 1 ? 'bed' : 'beds'} in ${hallName}`}>
        {pairs.length ? (
          <ActionForm action={allotManyAction.bind(null, cid)} submit={`Allot the ticked students`} tone="plain" className="grid gap-1">
            <ul className="grid sm:grid-cols-2">
              {pairs.map(({ s, r }) => (
                <li key={s.id} className="border-t border-[var(--rule)] py-3 sm:odd:pr-4">
                  <input type="hidden" name={`room_${s.id}`} value={r.id} />
                  <Checkbox name={`allot_${s.id}`} checked label={s.name} description={`Room ${r.number}${r.type === 'twin' ? ' (twin)' : ''}`} color="#3d3df5" />
                </li>
              ))}
            </ul>
          </ActionForm>
        ) : <Empty>{waiting.length ? `No free beds in ${hallName}.` : 'Every student has a room.'}</Empty>}
        {waiting.length > beds.length && beds.length > 0 && <p className="mt-3 text-sm text-[var(--muted-ink)]">{waiting.length - beds.length} more will still be waiting; choose another hall for them.</p>}
      </Panel>
    </>
  )
}
