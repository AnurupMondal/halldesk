import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ActionForm, FileField, SelectField, TextArea, TextField } from '@/components/form'
import { Empty, PageTitle, Panel, Stat } from '@/components/shell'
import { asMe, loadCollege } from '@/lib/college'
import { CATEGORIES, listComplaints, STATUSES, type Complaint } from '@/lib/complaints'
import { fileComplaintAction } from '../complaint-actions'

const ago = (d: Date) => {
  const h = Math.round((Date.now() - new Date(d).getTime()) / 36e5)
  return h < 1 ? 'just now' : h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`
}

export default async function Complaints({ params, searchParams }: PageProps<'/c/[cid]/complaints'>) {
  const { cid } = await params
  const sp = await searchParams
  const { on, isStaff, has } = await loadCollege(cid)
  if (!on('complaints') || !(isStaff || has('student', 'mess_manager'))) notFound()
  const filter = typeof sp.status === 'string' && (sp.status in STATUSES || sp.status === 'all') ? sp.status : 'active'
  const list = await asMe((db) => listComplaints(db, cid, { status: filter === 'all' ? undefined : (filter as keyof typeof STATUSES | 'active') }))
  const student = !isStaff && !has('mess_manager')

  if (student) {
    return (
      <>
        <PageTitle label="Complaints" light="Something" bold="wrong?">
          Tell the hall at any hour. Your warden answers with an action taken report, and you see every step here. Complaints about staff go only to wardens.
        </PageTitle>
        <div className="grid gap-6 lg:grid-cols-2">
          <Panel title="File a complaint">
            <ActionForm action={fileComplaintAction.bind(null, cid)} submit="File complaint">
              <SelectField label="About" name="category" defaultValue="repair" options={Object.entries(CATEGORIES).map(([value, label]) => ({ value, label }))} />
              <TextField label="What is wrong" name="title" required maxLength={120} placeholder="e.g. Tap leaking in the first-floor bathroom" />
              <TextArea label="Details (optional)" name="details" placeholder="Where, since when, anything that helps" />
              <FileField label="Photo (optional)" name="photo" accept="image/jpeg,image/png,image/webp" hint="Up to 2 MB." />
            </ActionForm>
          </Panel>
          <Panel title="Your complaints">
            {list.length ? list.map((c) => <Row key={c.id} cid={cid} c={c} />) : <Empty>Nothing filed. Good.</Empty>}
          </Panel>
        </div>
      </>
    )
  }

  const open = list.filter((c) => c.status === 'open').length
  const doing = list.filter((c) => c.status === 'in_progress').length
  return (
    <>
      <PageTitle label="Complaints" light="Complaints and" bold="action taken">
        Answer each complaint with an action taken report; the student sees it straight away.
      </PageTitle>
      {filter === 'active' && (
        <div className="mb-6 grid grid-cols-2 gap-4 md:grid-cols-4">
          <Stat label="Open" value={String(open)} />
          <Stat label="In progress" value={String(doing)} />
          <Stat label="Oldest waiting" value={list.at(-1) ? ago(list.at(-1)!.created_at) : '—'} />
        </div>
      )}
      <nav className="mb-6 flex flex-wrap gap-2" aria-label="Filter complaints">
        {[['active', 'Not closed'], ['open', 'Open'], ['in_progress', 'In progress'], ['closed', 'Closed'], ['all', 'All']].map(([k, label]) => (
          <Link key={k} href={`?status=${k}`} aria-current={k === filter ? 'page' : undefined}
            className={`rounded-full border px-4 py-2 text-sm ${k === filter ? 'border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)]' : 'border-[var(--rule)] bg-[var(--field)] text-[var(--muted-ink)]'}`}>{label}</Link>
        ))}
      </nav>
      <Panel>
        {list.length ? list.map((c) => <Row key={c.id} cid={cid} c={c} staff />) : <Empty>No complaints here.</Empty>}
      </Panel>
    </>
  )
}

function Row({ cid, c, staff }: { cid: string; c: Complaint; staff?: boolean }) {
  return (
    <Link href={`/c/${cid}/complaints/${c.id}`} className="block border-t border-[var(--rule)] py-3 first:border-t-0 hover:bg-[var(--hover)]">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-medium">{c.title}</span>
        <span className={`mono-label ${c.status === 'open' ? 'text-[var(--danger)]' : c.status === 'in_progress' ? 'text-[var(--warn)]' : ''}`}>{STATUSES[c.status]}</span>
      </div>
      <div className="text-sm text-[var(--muted-ink)]">
        {CATEGORIES[c.category]}{staff ? ` · ${c.student}, ${c.hall}${c.room ? ` ${c.room}` : ''}` : ''} · {ago(c.created_at)}{c.atrs ? ` · ${c.atrs} report${c.atrs > 1 ? 's' : ''}` : ''}
      </div>
    </Link>
  )
}
