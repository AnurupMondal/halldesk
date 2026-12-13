import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ActionForm } from '@/components/form'
import { Empty, PageTitle, Panel } from '@/components/shell'
import { asMe, loadCollege } from '@/lib/college'
import { listUpdates } from '@/lib/updates'
import { markUpdatesReadAction } from '../actions'

const when = (d: Date) => new Date(d).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' })

export default async function Updates({ params }: PageProps<'/c/[cid]/updates'>) {
  const { cid } = await params
  const { has } = await loadCollege(cid)
  if (!has('student')) notFound()
  const updates = await asMe((db) => listUpdates(db, cid))
  const unread = updates.filter((u) => !u.read_at).length

  return (
    <>
      <PageTitle label={unread ? `${unread} new` : 'All read'} bold="Updates">
        Decisions on your leave, replies to your complaints, room changes and payments received.
      </PageTitle>
      <Panel>
        {updates.length ? (
          <>
            <ul>
              {updates.map((u) => (
                <li key={u.id} className="flex gap-4 border-t border-[var(--rule)] py-4 first:border-t-0">
                  <span aria-hidden className={`mt-2 size-2 shrink-0 rounded-full ${u.read_at ? 'bg-transparent' : 'bg-[var(--accent-ink)]'}`} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                      <span className="font-medium">{u.title}{!u.read_at && <span className="sr-only"> (new)</span>}</span>
                      <span className="text-sm text-[var(--muted-ink)]">{when(u.created_at)}</span>
                    </div>
                    {u.body && <p className="text-[15px] text-[var(--muted-ink)]">{u.body}</p>}
                    {u.link !== null && <Link href={`/c/${cid}${u.link}`} className="text-sm text-[var(--accent-ink)]">Open →</Link>}
                  </div>
                </li>
              ))}
            </ul>
            {unread > 0 && <div className="mt-4"><ActionForm action={markUpdatesReadAction.bind(null, cid)} submit="Mark all as read" tone="plain" /></div>}
          </>
        ) : <Empty>Nothing yet. You will see decisions on your leave and replies to your complaints here.</Empty>}
      </Panel>
    </>
  )
}
