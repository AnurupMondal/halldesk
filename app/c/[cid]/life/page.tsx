import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ActionForm, SelectField, TextArea, TextField } from '@/components/form'
import { Empty, PageTitle, Panel } from '@/components/shell'
import { asMe, loadCollege } from '@/lib/college'
import { listHalls } from '@/lib/hall'
import { listNotices, type Notice } from '@/lib/life'
import { today } from '@/lib/money'
import { ackNoticeAction, postNoticeAction, removeNoticeAction } from '../life-actions'
import { LifeTabs } from './tabs'

const when = (d: Date) => new Date(d).toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })
const posted = (d: Date) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })

export default async function Notices({ params }: PageProps<'/c/[cid]/life'>) {
  const { cid } = await params
  const { on, has, hallIds } = await loadCollege(cid)
  if (!on('hall_life')) notFound()
  const { notices, halls } = await asMe(async (db) => ({ notices: await listNotices(db, cid), halls: await listHalls(db, cid) }))
  const collegeWide = has('admin', 'controlling_warden')
  const where = [...(collegeWide ? [{ value: 'all', label: 'Whole college' }] : []),
    ...halls.filter((h) => collegeWide || (has('hall_warden', 'hall_clerk') && hallIds.includes(h.id))).map((h) => ({ value: h.id, label: h.name }))]
  const events = notices.filter((n) => n.event_at)
  const plain = notices.filter((n) => !n.event_at)

  return (
    <>
      <PageTitle label="Hall life" light="Notices and" bold="events">
        What the hall office wants everyone to know, and what is coming up.
      </PageTitle>
      <LifeTabs cid={cid} current="" />
      <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <div className="grid content-start gap-6">
          <Panel title="Notices">{plain.length ? plain.map((n) => <Item key={n.id} cid={cid} n={n} />) : <Empty>No notices.</Empty>}</Panel>
          <Panel title="Coming up">{events.length ? events.map((n) => <Item key={n.id} cid={cid} n={n} />) : <Empty>No events planned.</Empty>}</Panel>
        </div>
        {where.length > 0 && (
          <Panel title="Post a notice or event">
            <ActionForm action={postNoticeAction.bind(null, cid)} submit="Post">
              <SelectField label="For" name="hall_id" defaultValue={where[0].value} options={where} />
              <TextField label="Title" name="title" required maxLength={120} />
              <TextArea label="Details" name="body" />
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField label="Event time (if an event)" name="event_at" type="datetime-local" />
                <TextField label="Place" name="place" />
              </div>
              <TextField label="Take down after" name="expires_on" type="date" min={today()} />
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="pinned" /> Pin to the top</label>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="needs_ack" /> Residents must confirm they have read it</label>
            </ActionForm>
          </Panel>
        )}
      </div>
    </>
  )
}

function Item({ cid, n }: { cid: string; n: Notice }) {
  return (
    <article className="border-t border-[var(--rule)] py-3 first:border-t-0">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-medium">{n.pinned && <span className="mono-label mr-2 text-[var(--accent-ink)]">Pinned</span>}{n.title}</h3>
        <span className="mono-label">{n.hall ?? 'Whole college'}</span>
      </div>
      {n.event_at && <p className="text-sm font-medium">{when(n.event_at)}{n.place ? ` · ${n.place}` : ''} · <a href={`/c/${cid}/life/notices/${n.id}/ics`} className="font-normal text-[var(--accent-ink)]">Add to calendar</a></p>}
      {n.body && <p className="mt-1 whitespace-pre-line text-[15px]">{n.body}</p>}
      {n.needs_ack && (n.can_edit
        ? <Link href={`/c/${cid}/life/notices/${n.id}`} className="mt-2 inline-block text-sm text-[var(--accent-ink)]">{n.acks} of {n.audience} residents have read it →</Link>
        : n.acked ? <p className="mono-label mt-2">You confirmed you have read this</p>
        : <ActionForm action={ackNoticeAction.bind(null, cid, n.id)} submit="I have read this" className="mt-2" />)}
      <div className="mt-1 flex items-center justify-between gap-3 text-xs text-[var(--muted-ink)]">
        <span>{n.by ?? 'Hall office'} · {posted(n.created_at)}</span>
        {n.can_edit && <ActionForm action={removeNoticeAction.bind(null, cid, n.id)} submit="Take down" tone="plain" className="flex" />}
      </div>
    </article>
  )
}
