import { notFound } from 'next/navigation'
import { ActionForm, TextArea, TextField } from '@/components/form'
import { Empty, Fact, PageTitle, Panel } from '@/components/shell'
import { asMe, loadCollege } from '@/lib/college'
import { addDays, dayName, listLeaves, myLeaves, parentToken, type Leave } from '@/lib/meals'
import { today } from '@/lib/money'
import { applyLeaveAction, cancelLeaveAction, decideLeaveAction, gateAction } from '../meal-actions'

const STATUS: Record<Leave['status'], string> = {
  awaiting_parent: 'Waiting for parent', pending: 'Waiting for warden', approved: 'Approved', rejected: 'Not approved', cancelled: 'Cancelled',
}
const time = (d: Date) => new Date(d).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' })
const span = (l: Leave) => `${dayName(l.from_date)} to ${dayName(l.to_date)}`

export default async function LeavePage({ params }: PageProps<'/c/[cid]/leave'>) {
  const { cid } = await params
  const ctx = await loadCollege(cid)
  if (!ctx.on('leave')) notFound()
  return ctx.isStaff ? <StaffLeave cid={cid} /> : ctx.has('student') ? <StudentLeave cid={cid} /> : notFound()
}

async function StudentLeave({ cid }: { cid: string }) {
  const t = today()
  const leaves = await asMe((db) => myLeaves(db, cid))
  const pass = leaves.find((l) => l.status === 'approved' && !l.in_at && l.to_date >= addDays(t, -30))
  return (
    <>
      <PageTitle label="Leave and gate pass" light="Going" bold="home?">
        Apply here; your warden approves it. Approved leave is your gate pass, and your meals on those days are skipped for you.
      </PageTitle>
      <div className="grid gap-6 lg:grid-cols-[1fr_1fr]">
        <div className="grid content-start gap-6">
          {pass && (
            <section className="rounded-3xl bg-[#16161d] p-7 text-white ring-1 ring-white/10" aria-label="Gate pass">
              <div className="mono-label text-white/60">Gate pass · {pass.hall}{pass.room ? `, room ${pass.room}` : ''}</div>
              <div className="mt-2 text-3xl font-semibold">{pass.student}</div>
              <div className="mt-4 text-lg">{span(pass)}</div>
              <div className="mt-1 text-white/70">{pass.out_at ? `Out since ${time(pass.out_at)}` : 'Show this at the hall office when you leave.'}</div>
              {pass.decided_by && <div className="mt-4 text-sm text-white/60">Approved by {pass.decided_by}</div>}
            </section>
          )}
          <Panel title="Apply for leave">
            <ActionForm action={applyLeaveAction.bind(null, cid)} submit="Apply">
              <TextField label="Leaving on" name="from" type="date" required min={t} defaultValue={t} />
              <TextField label="Back on" name="to" type="date" required min={t} />
              <TextArea label="Reason" name="reason" required placeholder="e.g. Going home for my sister’s wedding" />
            </ActionForm>
          </Panel>
        </div>
        <Panel title="Your leave">
          {leaves.length ? leaves.map((l) => (
            <div key={l.id} className="border-t border-[var(--rule)] py-3 first:border-t-0">
              <div className="flex items-baseline justify-between gap-3">
                <span className="font-medium">{span(l)}</span>
                <span className="mono-label">{l.in_at ? 'Back' : l.out_at ? 'Out' : STATUS[l.status]}</span>
              </div>
              <p className="text-sm text-[var(--muted-ink)]">{l.reason}{l.decision_note ? ` · ${l.decision_note}` : ''}</p>
              {['awaiting_parent', 'pending', 'approved'].includes(l.status) && !l.out_at && (
                <ActionForm action={cancelLeaveAction.bind(null, cid, l.id)} submit="Cancel this leave" tone="plain" className="mt-2" />
              )}
            </div>
          )) : <Empty>No leave yet.</Empty>}
        </Panel>
      </div>
    </>
  )
}

async function StaffLeave({ cid }: { cid: string }) {
  const { has, hallIds } = await loadCollege(cid)
  const t = today()
  const origin = process.env.BETTER_AUTH_URL ?? 'http://localhost:3000'
  const { open, recent, tokens } = await asMe(async (db) => {
    const open = await listLeaves(db, cid, { open: true })
    const tokens = Object.fromEntries(await Promise.all(open.filter((l) => l.status === 'awaiting_parent').map(async (l) => [l.id, await parentToken(db, l.id)])))
    const recent = (await listLeaves(db, cid)).filter((l) => !open.some((o) => o.id === l.id)).slice(0, 20)
    return { open, recent, tokens: tokens as Record<string, string | null> }
  })
  const canDecide = has('admin', 'controlling_warden', 'hall_warden')
  const canGate = has('admin', 'hall_warden', 'hall_clerk')
  const pending = open.filter((l) => l.status === 'pending')
  const parent = open.filter((l) => l.status === 'awaiting_parent')
  const gate = open.filter((l) => l.status === 'approved')

  return (
    <>
      <PageTitle label={hallIds.length ? 'Your halls' : 'All halls'} light="Leave and" bold="gate">
        Approve leave, send parents their link, and mark students out and back in. Approved days skip the student’s meals and count towards their mess rebate.
      </PageTitle>

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title={`Waiting for a decision · ${pending.length}`}>
          {pending.length ? pending.map((l) => (
            <div key={l.id} className="border-t border-[var(--rule)] py-4 first:border-t-0">
              <LeaveHead l={l} />
              {canDecide && (
                <div className="mt-3 grid gap-3">
                  <ActionForm action={decideLeaveAction.bind(null, cid, l.id, true)} submit="Approve" />
                  <details>
                    <summary className="cursor-pointer text-sm text-[var(--muted-ink)]">Reject</summary>
                    <ActionForm action={decideLeaveAction.bind(null, cid, l.id, false)} submit="Reject" tone="danger" className="mt-2 grid gap-3">
                      <TextField label="Reason, shown to the student" name="note" required />
                    </ActionForm>
                  </details>
                </div>
              )}
            </div>
          )) : <Empty>Nothing to decide.</Empty>}
        </Panel>

        <Panel title={`At the gate · ${gate.length}`}>
          {gate.length ? gate.map((l) => (
            <div key={l.id} className="border-t border-[var(--rule)] py-4 first:border-t-0">
              <LeaveHead l={l} />
              <p className="mt-1 text-sm">
                {l.out_at ? <>Out since {time(l.out_at)}{l.to_date < t && <strong className="text-[var(--danger)]"> · due back {dayName(l.to_date)}</strong>}</> : l.from_date > addDays(t, 1) ? 'Leaves later' : 'Not gone yet'}
              </p>
              {canGate && (l.out_at
                ? <ActionForm action={gateAction.bind(null, cid, l.id, false)} submit="Mark back in" tone="plain" className="mt-2" />
                : l.from_date <= addDays(t, 1) && <ActionForm action={gateAction.bind(null, cid, l.id, true)} submit="Mark out" tone="plain" className="mt-2" />)}
            </div>
          )) : <Empty>No approved leave in progress.</Empty>}
        </Panel>

        {parent.length > 0 && (
          <Panel title={`Waiting for a parent · ${parent.length}`}>
            {parent.map((l) => {
              const link = tokens[l.id] && `${origin}/parent/leave/${tokens[l.id]}`
              const mail = link && l.parent_email
                ? `mailto:${l.parent_email}?subject=${encodeURIComponent(`Leave for ${l.student}`)}&body=${encodeURIComponent(`${l.student} has applied for leave from ${l.from_date} to ${l.to_date}.\n\nReason: ${l.reason}\n\nPlease approve or decline here: ${link}`)}`
                : null
              return (
                <div key={l.id} className="border-t border-[var(--rule)] py-4 first:border-t-0">
                  <LeaveHead l={l} />
                  {mail
                    ? <a href={mail} className="mt-2 inline-block text-sm font-medium text-[var(--accent-ink)] underline">Email {l.parent_email} their link</a>
                    : <p className="mt-2 text-sm text-[var(--muted-ink)]">Add a parent email on the student’s page first.</p>}
                </div>
              )
            })}
          </Panel>
        )}

        <Panel title="Recent">
          {recent.length ? recent.map((l) => (
            <div key={l.id} className="flex flex-wrap items-baseline justify-between gap-3 border-t border-[var(--rule)] py-2.5 text-[15px] first:border-t-0">
              <span>{l.student} <span className="text-sm text-[var(--muted-ink)]">· {span(l)}</span></span>
              <span className="mono-label">{l.in_at ? `Back ${time(l.in_at)}` : STATUS[l.status]}</span>
            </div>
          )) : <Empty>None yet.</Empty>}
        </Panel>
      </div>
    </>
  )
}

function LeaveHead({ l }: { l: Leave }) {
  return (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-medium">{l.student}</span>
        <span className="mono-label">{l.hall}{l.room ? ` · ${l.room}` : ''}</span>
      </div>
      <Fact label="Dates">{span(l)}</Fact>
      <p className="text-sm text-[var(--muted-ink)]">{l.reason}</p>
    </>
  )
}
