import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Empty, PageTitle, Panel } from '@/components/shell'
import { asMe, isUuid, loadCollege } from '@/lib/college'
import { listNotices, noticeReaders } from '@/lib/life'

const when = (d: Date) => new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })

/** Who has and has not confirmed reading a notice, for whoever can post it. */
export default async function NoticeReaders({ params }: PageProps<'/c/[cid]/life/notices/[nid]'>) {
  const { cid, nid } = await params
  if (!isUuid(nid) || !(await loadCollege(cid)).on('hall_life')) notFound()
  const data = await asMe(async (db) => {
    const n = (await listNotices(db, cid)).find((x) => x.id === nid)
    return n?.can_edit && n.needs_ack ? { n, readers: await noticeReaders(db, nid) } : null
  })
  if (!data) notFound()
  const unread = data.readers.filter((r) => !r.acked_at), read = data.readers.filter((r) => r.acked_at)

  return (
    <>
      <PageTitle label={data.n.hall ?? 'Whole college'} light="Who has read" bold={data.n.title}>
        {read.length} of {data.readers.length} residents have confirmed. Residents who have not joined the app are not counted. <Link href={`/c/${cid}/life`} className="text-[var(--accent-ink)]">Back to notices</Link>
      </PageTitle>
      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title={`Not yet · ${unread.length}`}>
          {unread.length ? unread.map((r) => (
            <div key={r.student_id} className="flex items-baseline justify-between gap-3 border-t border-[var(--rule)] py-2.5 first:border-t-0">
              <Link href={`/c/${cid}/students/${r.student_id}`} className="font-medium hover:text-[var(--accent-ink)]">{r.name}</Link>
              <span className="text-sm text-[var(--muted-ink)]">{r.hall} · {r.room}</span>
            </div>
          )) : <Empty>Everyone has read it.</Empty>}
        </Panel>
        <Panel title={`Read · ${read.length}`}>
          {read.length ? read.map((r) => (
            <div key={r.student_id} className="flex items-baseline justify-between gap-3 border-t border-[var(--rule)] py-2.5 first:border-t-0">
              <span>{r.name} <span className="text-sm text-[var(--muted-ink)]">· {r.room}</span></span>
              <span className="text-sm text-[var(--muted-ink)]">{when(r.acked_at!)}</span>
            </div>
          )) : <Empty>Nobody yet.</Empty>}
        </Panel>
      </div>
    </>
  )
}
