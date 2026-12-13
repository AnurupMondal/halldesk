import { notFound } from 'next/navigation'
import { ActionForm, FileField, SelectField, TextArea, TextField } from '@/components/form'
import { Empty, PageTitle, Panel } from '@/components/shell'
import { asMe, loadCollege } from '@/lib/college'
import { listLostFound } from '@/lib/life'
import { postLostAction, resolveLostAction } from '../../life-actions'
import { LifeTabs } from '../tabs'

const posted = (d: Date) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })

export default async function LostFound({ params }: PageProps<'/c/[cid]/life/lost'>) {
  const { cid } = await params
  const { on, isStaff } = await loadCollege(cid)
  if (!on('hall_life')) notFound()
  const items = await asMe((db) => listLostFound(db, cid))

  return (
    <>
      <PageTitle label="Hall life" light="Lost and" bold="found">
        Lost something, or found something that isn’t yours? Post it here. Mark it returned once it is back with its owner.
      </PageTitle>
      <LifeTabs cid={cid} current="lost" />
      <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <Panel title="Posted">
          {items.length ? items.map((i) => (
            <article key={i.id} className={`flex gap-4 border-t border-[var(--rule)] py-3 first:border-t-0 ${i.resolved_at ? 'opacity-60' : ''}`}>
              {i.has_photo && (
                // eslint-disable-next-line @next/next/no-img-element -- private photo served through a signed-in route
                <img src={`/c/${cid}/life/lost/${i.id}/photo`} alt="" className="h-20 w-20 shrink-0 rounded-xl border border-[var(--rule)] object-cover" />
              )}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="font-medium">{i.title}</h3>
                  <span className={`mono-label ${i.resolved_at ? '' : i.kind === 'lost' ? 'text-[var(--danger)]' : 'text-[var(--ok)]'}`}>{i.resolved_at ? 'Returned' : i.kind === 'lost' ? 'Lost' : 'Found'}</span>
                </div>
                {i.place && <p className="text-sm">{i.kind === 'lost' ? 'Last seen' : 'Found'} at {i.place}</p>}
                {i.details && <p className="mt-1 text-[15px]">{i.details}</p>}
                <div className="mt-1 flex items-center justify-between gap-3 text-xs text-[var(--muted-ink)]">
                  <span>{i.by ?? 'Someone'} · {posted(i.created_at)}</span>
                  {!i.resolved_at && (i.mine || isStaff) && <ActionForm action={resolveLostAction.bind(null, cid, i.id)} submit="Mark returned" tone="plain" className="flex" />}
                </div>
              </div>
            </article>
          )) : <Empty>Nothing posted.</Empty>}
        </Panel>
        <Panel title="Post">
          <ActionForm action={postLostAction.bind(null, cid)} submit="Post">
            <SelectField label="I have" name="kind" defaultValue="lost" options={[{ value: 'lost', label: 'Lost something' }, { value: 'found', label: 'Found something' }]} />
            <TextField label="What is it" name="title" required maxLength={120} placeholder="e.g. Blue steel water bottle" />
            <TextField label="Where" name="place" placeholder="e.g. Reading room, 2nd floor" />
            <TextArea label="Details" name="details" placeholder="Anything that tells it apart. Leave out what only the owner would know." />
            <FileField label="Photo (optional)" name="photo" accept="image/jpeg,image/png,image/webp" hint="Up to 2 MB." />
          </ActionForm>
        </Panel>
      </div>
    </>
  )
}
