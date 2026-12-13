import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ActionForm, SelectField, TextArea, TextField } from '@/components/form'
import { PrintButton } from '@/components/print-button'
import { Fact, PageTitle, Panel } from '@/components/shell'
import { asMe, isUuid, loadCollege } from '@/lib/college'
import { CATEGORIES, getComplaint, STATUSES } from '@/lib/complaints'
import { assignComplaintAction, postAtrAction } from '../../complaint-actions'

const when = (d: Date) => new Date(d).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' })

export default async function ComplaintPage({ params }: PageProps<'/c/[cid]/complaints/[id]'>) {
  const { cid, id } = await params
  if (!isUuid(id)) notFound()
  const { college, on } = await loadCollege(cid)
  if (!on('complaints')) notFound()
  const c = await asMe((db) => getComplaint(db, id))
  if (!c || c.college_id !== cid) notFound()

  return (
    <>
      <div className="no-print mb-6 flex items-center justify-between">
        <Link href={`/c/${cid}/complaints`} className="text-sm text-[var(--muted-ink)]">← Complaints</Link>
        {c.reports.length > 0 && <PrintButton />}
      </div>
      <p className="mono-label mb-2 hidden print:block">{college.name} · Action taken report</p>
      <PageTitle label={`${CATEGORIES[c.category]} · ${STATUSES[c.status]}`} bold={c.title} />

      <div className="grid gap-6 lg:grid-cols-[1fr_1.4fr] print:block">
        <Panel title="Complaint">
          <Fact label="From">{c.student}</Fact>
          <Fact label="Hall">{c.hall}{c.room ? `, room ${c.room}` : ''}</Fact>
          <Fact label="Filed">{when(c.created_at)}</Fact>
          {c.closed_at && <Fact label="Closed">{when(c.closed_at)}</Fact>}
          {c.assigned_to && <Fact label="Being fixed by">{c.assigned_to}</Fact>}
          {c.details && <p className="mt-4 whitespace-pre-line text-[15px]">{c.details}</p>}
          {c.has_photo && (
            // eslint-disable-next-line @next/next/no-img-element -- private photo served through a signed-in route
            <img src={`/c/${cid}/complaints/${c.id}/photo`} alt="Photo with the complaint" className="mt-4 max-h-80 rounded-2xl border border-[var(--rule)] object-contain" />
          )}
        </Panel>

        <div className="grid content-start gap-6">
          <Panel title="Action taken">
            {c.reports.length ? c.reports.map((r, i) => (
              <div key={r.id} className="border-t border-[var(--rule)] py-3 first:border-t-0">
                <div className="mono-label">Report {i + 1} · {when(r.created_at)} · {r.by ?? 'Hall office'} · {STATUSES[r.status_after]}</div>
                <p className="mt-1 whitespace-pre-line text-[15px]">{r.body}</p>
              </div>
            )) : <p className="text-[15px] text-[var(--muted-ink)]">No report yet. It shows on the warden’s complaints list.</p>}
            {c.reports.length > 0 && <p className="mt-8 hidden text-right text-sm print:block">Signature of the warden</p>}
          </Panel>
          {c.can_answer && c.status !== 'closed' && (
            <Panel title={c.assigned_to ? 'Reassign' : 'Assign to a worker'} className="no-print">
              <ActionForm action={assignComplaintAction.bind(null, cid, c.id)} submit="Assign">
                <TextField label="Name and trade" name="who" required maxLength={80} placeholder="e.g. Ramesh, electrician" defaultValue={c.assigned_to ?? ''} />
              </ActionForm>
            </Panel>
          )}
          {c.can_answer && (
            <Panel title="Post an action taken report" className="no-print">
              <ActionForm action={postAtrAction.bind(null, cid, c.id)} submit="Post report">
                <TextArea label="What was done" name="body" required placeholder="e.g. Plumber replaced the washer on 14 Dec" />
                <SelectField label="Status after this" name="status" defaultValue={c.status === 'open' ? 'in_progress' : c.status}
                  options={Object.entries(STATUSES).map(([value, label]) => ({ value, label }))} />
              </ActionForm>
            </Panel>
          )}
        </div>
      </div>
    </>
  )
}
