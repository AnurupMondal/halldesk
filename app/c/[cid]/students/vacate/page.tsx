import { notFound } from 'next/navigation'
import { GlassButton } from '@/components/liquid-glass'
import { Checkbox } from '@/components/liquid-glass/controls/Checkbox'
import { FilterSelect } from '@/components/filters'
import { ActionForm } from '@/components/form'
import { Empty, PageTitle, Panel } from '@/components/shell'
import { asMe, loadCollege } from '@/lib/college'
import { listHalls } from '@/lib/hall'
import { hallDues, rupees } from '@/lib/money'
import { vacateManyAction } from '../../actions'

/** End of year: vacate several residents of a hall at once, with what each still owes in view. */
export default async function VacateMany({ params, searchParams }: PageProps<'/c/[cid]/students/vacate'>) {
  const { cid } = await params
  const sp = await searchParams
  const { has, hallIds, on } = await loadCollege(cid)
  const halls = (await asMe((db) => listHalls(db, cid))).filter((h) => has('admin') || (has('hall_clerk') && hallIds.includes(h.id)))
  if (!halls.length) notFound()
  const hallId = typeof sp.hall === 'string' && halls.some((h) => h.id === sp.hall) ? sp.hall : halls[0].id
  const residents = await asMe((db) => hallDues(db, cid, hallId))
  const showDues = on('charges')

  return (
    <>
      <PageTitle label="End of year" light="Vacate" bold="several rooms">
        Tick the students who are leaving. Their rooms are vacated today; any dues stay on their account and can still be paid.
      </PageTitle>
      {halls.length > 1 && (
        <form className="mb-8 flex flex-wrap items-center gap-3">
          <FilterSelect name="hall" label="Hall" value={hallId} options={halls.map((h) => ({ value: h.id, label: h.name }))} />
          <GlassButton type="submit" size="lg">Show</GlassButton>
        </form>
      )}
      <Panel title={`${residents.length} living in ${halls.find((h) => h.id === hallId)!.name}`}>
        {residents.length ? (
          <ActionForm action={vacateManyAction.bind(null, cid)} submit="Vacate the ticked rooms" tone="plain" className="grid gap-1">
            <ul className="grid sm:grid-cols-2">
              {residents.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-3 border-t border-[var(--rule)] py-3 sm:odd:pr-4">
                  <Checkbox name={`vacate_${r.id}`} checked={false} label={r.name} description={`Room ${r.room}`} color="#3d3df5" />
                  {showDues && r.due > 0 && <span className="shrink-0 text-sm text-[var(--danger)]">owes {rupees(r.due)}</span>}
                </li>
              ))}
            </ul>
          </ActionForm>
        ) : <Empty>Nobody is living in this hall.</Empty>}
      </Panel>
    </>
  )
}
