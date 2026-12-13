import { listApplications } from '@/lib/applications'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { GlassButton } from '@/components/liquid-glass'
import { DownloadButton } from '@/components/download-button'
import { ActionForm, FileField, TextField } from '@/components/form'
import { Empty, PageTitle, Panel } from '@/components/shell'
import { asMe, loadCollege, isUuid } from '@/lib/college'
import { listHalls, listRoomRequests, listStudents } from '@/lib/hall'
import { decideApplicationAction, decideRoomAction, importStudentsAction } from '../actions'

export default async function Students({ params, searchParams }: PageProps<'/c/[cid]/students'>) {
  const { cid } = await params
  const sp = await searchParams
  const q = typeof sp.q === 'string' ? sp.q : ''
  const hallId = typeof sp.hall === 'string' && isUuid(sp.hall) ? sp.hall : undefined
  const { isStaff, canAdmit } = await loadCollege(cid)
  if (!isStaff) notFound()
  const { students, halls, requests, applications } = await asMe(async (db) => ({
    students: await listStudents(db, cid, { q, hallId }), halls: await listHalls(db, cid), requests: await listRoomRequests(db, cid),
    applications: await listApplications(db, cid, { pending: true }),
  }))

  return (
    <>
      <PageTitle label={`${students.length} shown`} bold="Students" />
      <form className="mb-6 flex flex-wrap items-center gap-3" role="search">
        <input name="q" defaultValue={q} placeholder="Search by name or email" aria-label="Search students"
          className="h-12 min-w-64 flex-1 rounded-full border border-[var(--rule)] bg-[var(--field)] px-5 text-[15px] outline-none focus:border-[var(--accent-ink)]" />
        <select name="hall" defaultValue={hallId ?? ''} aria-label="Hall" className="h-12 rounded-full border border-[var(--rule)] bg-[var(--field)] px-4 text-[15px]">
          <option value="">All halls</option>
          {halls.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
        </select>
        <GlassButton type="submit" size="lg">Search</GlassButton>
        {canAdmit && <GlassButton asChild size="lg" material="tinted" className="bg-[var(--accent-fill)] text-white"><Link href={`/c/${cid}/students/new`}>Admit a student</Link></GlassButton>}
        <DownloadButton href={`/c/${cid}/students/csv`}>Export CSV</DownloadButton>
        {canAdmit && <GlassButton asChild size="lg"><Link href={`/c/${cid}/students/allot`}>Allot several</Link></GlassButton>}
        {canAdmit && <GlassButton asChild size="lg"><Link href={`/c/${cid}/students/vacate`}>Vacate several</Link></GlassButton>}
      </form>

      {applications.length > 0 && (
        <Panel title={`Applications · ${applications.length}`} className="mb-6">
          <p className="mb-2 text-sm text-[var(--muted-ink)]">The app does not yet confirm that an applicant owns the email they signed up with. Check their college ID or admission letter before admitting.</p>
          {applications.map((a) => (
            <div key={a.id} className="grid gap-3 border-t border-[var(--rule)] py-4 first:border-t-0 md:grid-cols-[1fr_auto] md:items-start">
              <div>
                <span className="font-medium">{a.name}</span>
                <span className="text-sm text-[var(--muted-ink)]"> · {a.email}{a.contact_number ? ` · ${a.contact_number}` : ''} · {new Date(a.created_at).toLocaleDateString('en-IN', { dateStyle: 'medium' })}</span>
                {a.preference && <p className="mt-1 text-[15px]">Would like: {a.preference}</p>}
                {(a.parent_email || a.permanent_address) && <p className="text-sm text-[var(--muted-ink)]">{[a.parent_email && `Parent ${a.parent_email}`, a.permanent_address].filter(Boolean).join(' · ')}</p>}
                {a.note && <p className="text-sm text-[var(--muted-ink)]">{a.note}</p>}
              </div>
              {canAdmit ? (
                <div className="flex flex-wrap items-start gap-2">
                  <ActionForm action={decideApplicationAction.bind(null, cid, a.id, true)} submit="Admit" className="flex gap-2" />
                  <ActionForm action={decideApplicationAction.bind(null, cid, a.id, false)} submit="Decline" tone="plain" className="flex flex-wrap items-end gap-2">
                    <TextField label="Why not" name="note" className="w-44" />
                  </ActionForm>
                </div>
              ) : <span className="mono-label">waiting for the hall office</span>}
            </div>
          ))}
        </Panel>
      )}

      {requests.length > 0 && (
        <Panel title="Room change requests" className="mb-6">
          {requests.map((r) => (
            <div key={r.id} className="grid gap-3 border-t border-[var(--rule)] py-4 first:border-t-0 md:grid-cols-[1fr_auto] md:items-start">
              <div>
                <Link href={`/c/${cid}/students/${r.student_id}`} className="font-medium hover:text-[var(--accent-ink)]">{r.student}</Link>
                <span className="text-sm text-[var(--muted-ink)]"> · {r.hall}{r.room ? ` ${r.room}` : ''} · {new Date(r.created_at).toLocaleDateString('en-IN', { dateStyle: 'medium' })}</span>
                <p className="mt-1 text-[15px]">Wants: {r.wants}</p>
                <p className="text-sm text-[var(--muted-ink)]">{r.reason}</p>
              </div>
              {r.can_decide ? (
                <div className="flex flex-wrap items-start gap-2">
                  <ActionForm action={decideRoomAction.bind(null, cid, r.id, true)} submit="Approve" className="flex gap-2" />
                  <ActionForm action={decideRoomAction.bind(null, cid, r.id, false)} submit="Decline" tone="plain" className="flex flex-wrap items-end gap-2">
                    <TextField label="Why not" name="note" className="w-44" />
                  </ActionForm>
                </div>
              ) : r.status === 'approved' ? (
                <GlassButton asChild size="md"><Link href={`/c/${cid}/students/${r.student_id}`}>Approved · move them</Link></GlassButton>
              ) : <span className="mono-label">waiting for the warden</span>}
            </div>
          ))}
        </Panel>
      )}

      <Panel>
        {students.length ? (
          <table className="w-full text-left text-[15px]">
            <thead><tr className="mono-label"><th className="pb-2 font-normal">Name</th><th className="pb-2 font-normal">Hall</th><th className="pb-2 font-normal">Room</th><th className="hidden pb-2 font-normal md:table-cell">Contact</th><th className="pb-2 font-normal">Account</th></tr></thead>
            <tbody>
              {students.map((s) => (
                <tr key={s.id} className="border-t border-[var(--rule)]">
                  <td className="py-3"><Link className="font-medium hover:text-[var(--accent-ink)]" href={`/c/${cid}/students/${s.id}`}>{s.name}</Link><div className="text-xs text-[var(--muted-ink)]">{s.email}</div></td>
                  <td>{s.hall ?? <span className="text-[var(--muted-ink)]">—</span>}</td>
                  <td className="tabular-nums">{s.room ?? <span className="text-[var(--warn)]">Needs a room</span>}</td>
                  <td className="hidden md:table-cell">{s.contact_number ?? '—'}</td>
                  <td className="mono-label">{s.has_account ? 'Joined' : 'Invited'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <Empty>No students match. {canAdmit && 'Admit one, or import a spreadsheet below.'}</Empty>}
      </Panel>

      {canAdmit && (
        <Panel title="Import students from a spreadsheet" className="mt-6">
          <ActionForm action={importStudentsAction.bind(null, cid)} submit="Import students" tone="plain">
            <FileField label="CSV file" name="file" accept=".csv,text/csv"
              hint="Columns: name, email, contact_number, permanent_address, parent_email, admission_note_ref, hall, room. Hall and room are optional; if given, the room is allotted. Nothing is saved if any row has a problem." />
          </ActionForm>
        </Panel>
      )}
    </>
  )
}
