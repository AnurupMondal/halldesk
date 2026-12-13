import { ParentLink } from '@/components/parent-link'
import { parentLink } from '@/lib/parent'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { GlassButton } from '@/components/liquid-glass'
import { Empty, Fact, PageTitle, Panel, Stat } from '@/components/shell'
import { asMe, loadCollege } from '@/lib/college'
import { getStudent, listRoomRequests, listStudents, occupancy, ROLE_NAMES, SCORES } from '@/lib/hall'
import { ActionForm, TextArea, TextField } from '@/components/form'
import { requestRoomAction, updateMyContactAction, withdrawRoomAction } from './actions'
import { MODULES } from '@/lib/modules'
import { DuesPanel } from '@/components/dues-panel'
import { listMesses, listPayments, studentDues } from '@/lib/money'
import { listComplaints, STATUSES } from '@/lib/complaints'
import { listNotices } from '@/lib/life'
import { todo } from '@/lib/todo'

export default async function Overview({ params }: PageProps<'/c/[cid]'>) {
  const { cid } = await params
  const { college, roles, has, isStaff, canAdmit, hallIds, messIds, on, user } = await loadCollege(cid)
  if (has('admin') && !college.setup_done) redirect(`/c/${cid}/settings`)

  if (!isStaff && has('mess_manager')) {
    const messes = (await asMe((db) => listMesses(db, cid))).filter((m) => messIds.includes(m.id))
    return (
      <>
        <PageTitle label={college.name} light="Hello," bold={`${user.name.split(' ')[0]}.`} />
        <div className="grid gap-6 md:grid-cols-2">
          {messes.map((m) => (
            <Panel key={m.id} title={m.name}>
              <Fact label="Serves">{m.halls.join(', ') || 'No hall yet'}</Fact>
              <Fact label="Monthly rate">₹{m.monthly_rate.toLocaleString('en-IN')}</Fact>
              <div className="mt-4 flex flex-wrap gap-3">
                {on('mess') && <GlassButton asChild size="md"><Link href={`/c/${cid}/mess?mess=${m.id}`}>Mess bill</Link></GlassButton>}
                {on('payouts') && <GlassButton asChild size="md"><Link href={`/c/${cid}/payouts?mess=${m.id}`}>Payouts</Link></GlassButton>}
              </div>
            </Panel>
          ))}
        </div>
      </>
    )
  }

  if (!isStaff) {
    const { me, dues, payments, notices, complaints, request, items, inspected, parcelsWaiting } = await asMe(async (db) => {
      const [listed] = await listStudents(db, cid)
      const full = listed && await getStudent(db, cid, listed.id)
      const me = listed && { ...listed, address: full?.permanent_address ?? '', parent_email: full?.parent_email ?? null, parentLink: await parentLink(db, listed.id) }
      const money = me && on('charges') ? { dues: await studentDues(db, me.id), payments: await listPayments(db, me.id) } : { dues: null, payments: [] }
      // RLS shows a student only the items of the room they live in now.
      const parcelsWaiting = me && on('hall_life') ? (await db.query(`select count(*)::int n from parcels where student_id = $1 and collected_at is null`, [me.id])).rows[0].n as number : 0
      const inspected = me ? (await db.query(`select i.on_date::text, i.score, i.note from room_inspections i join allotments a on a.room_id = i.room_id and a.end_date is null where a.student_id = $1 order by i.on_date desc, i.created_at desc limit 1`, [me.id])).rows[0] as { on_date: string; score: number; note: string | null } | undefined : undefined
      const items = me ? (await db.query(`select i.item, i.qty, i.note from room_items i join allotments a on a.room_id = i.room_id and a.end_date is null where a.student_id = $1 order by i.created_at`, [me.id])).rows as { item: string; qty: number; note: string | null }[] : []
      return {
        me, ...money, items, inspected, parcelsWaiting,
        // Notices waiting for this student's confirmation come first, then the latest few.
        notices: on('hall_life') ? (await listNotices(db, cid)).map((n) => ({ ...n, confirm: n.needs_ack && !n.acked })).sort((a, b) => Number(b.confirm) - Number(a.confirm)).filter((n, i) => n.confirm || i < 4) : [],
        complaints: on('complaints') ? await listComplaints(db, cid, { status: 'active' }) : [],
        request: (await listRoomRequests(db, cid))[0],
      }
    })
    return (
      <>
        <PageTitle label={college.name} light="Hello," bold={`${user.name.split(' ')[0]}.`} />
        {dues && <div className="mb-6 grid max-w-4xl"><DuesPanel cid={cid} months={dues.months} due={dues.due} payments={payments}>
          {dues.due > 0 && <p className="text-sm text-[var(--muted-ink)]">Pay at the hall office by cash, cheque or bank transfer; you get a numbered receipt here. Online payment is coming.</p>}
        </DuesPanel></div>}
        <div className="grid max-w-4xl gap-6 md:grid-cols-2">
          <Panel title="Your room">
            {me?.room ? (
              <>
                <Fact label="Hall">{me.hall}</Fact>
                <Fact label="Room">{me.room}</Fact>
                {items.length > 0 && (
                  <Fact label="Handed over with">{items.map((i) => `${i.qty > 1 ? `${i.qty} × ` : ''}${i.item}${i.note ? ` (${i.note})` : ''}`).join(', ')}</Fact>
                )}
                {parcelsWaiting > 0 && (
                  <Fact label="At the hall desk"><Link href={`/c/${cid}/life/parcels`} className="text-[var(--accent-ink)]">{parcelsWaiting} {parcelsWaiting === 1 ? 'parcel' : 'parcels'} waiting for you</Link></Fact>
                )}
                {inspected && (
                  <Fact label="Last inspection">{new Date(`${inspected.on_date}T00:00:00+05:30`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })}: {inspected.score}/5, {SCORES[inspected.score]}{inspected.note ? ` · ${inspected.note}` : ''}</Fact>
                )}
                <div className="mt-4 flex flex-wrap gap-3">
                  <GlassButton asChild size="md"><Link href={`/c/${cid}/students/${me.id}/letter`}>Allotment letter</Link></GlassButton>
                  <GlassButton asChild size="md"><Link href={`/c/${cid}/students/${me.id}/card`}>ID card</Link></GlassButton>
                </div>
                {request ? (
                  <div className="mt-5 border-t border-[var(--rule)] pt-4 text-[15px]">
                    <p className="mono-label mb-1">Room change · {request.status === 'pending' ? 'waiting for the warden' : 'approved, the hall office will move you'}</p>
                    <p>{request.wants}</p>
                    {request.note && <p className="text-sm text-[var(--muted-ink)]">Warden: {request.note}</p>}
                    <div className="mt-3"><ActionForm action={withdrawRoomAction.bind(null, cid, request.id)} submit="Withdraw request" tone="plain" /></div>
                  </div>
                ) : (
                  <details className="mt-5 border-t border-[var(--rule)] pt-4">
                    <summary className="cursor-pointer text-sm font-medium">Ask to change room</summary>
                    <ActionForm action={requestRoomAction.bind(null, cid)} submit="Send to the warden" className="mt-3 grid gap-3">
                      <TextField label="What would you like?" name="wants" placeholder="A single room, a ground floor room, to share with…" maxLength={200} required />
                      <TextArea label="Why" name="reason" maxLength={1000} required />
                    </ActionForm>
                  </details>
                )}
              </>
            ) : <Empty>You have not been allotted a room yet. The hall office will do this.</Empty>}
          </Panel>
          {on('hall_life') && (
            <Panel title="Notices">
              {notices.length ? notices.map((n) => (
                <Link key={n.id} href={`/c/${cid}/life`} className="block border-t border-[var(--rule)] py-2 text-[15px] first:border-t-0 hover:text-[var(--accent-ink)]">
                  {n.confirm && <span className="mono-label block text-[var(--danger)]">Please confirm you have read this</span>}{n.title}{n.event_at && <span className="block text-xs text-[var(--muted-ink)]">{new Date(n.event_at).toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })}{n.place ? ` · ${n.place}` : ''}</span>}
                </Link>
              )) : <Empty>Nothing new.</Empty>}
            </Panel>
          )}
          {on('complaints') && (
            <Panel title="Your complaints">
              {complaints.length ? complaints.map((c) => (
                <Link key={c.id} href={`/c/${cid}/complaints/${c.id}`} className="flex justify-between gap-3 border-t border-[var(--rule)] py-2 text-[15px] first:border-t-0 hover:text-[var(--accent-ink)]">
                  <span>{c.title}</span><span className="mono-label shrink-0">{STATUSES[c.status]}</span>
                </Link>
              )) : <Empty>None open.</Empty>}
              <div className="mt-3"><Link href={`/c/${cid}/complaints`} className="text-sm text-[var(--accent-ink)]">File a complaint →</Link></div>
            </Panel>
          )}
          {me && (
            <Panel title="Your contact details">
              <ActionForm action={updateMyContactAction.bind(null, cid)} submit="Save" tone="plain" className="grid gap-3">
                <TextField label="Phone number" name="contact_number" type="tel" defaultValue={me.contact_number ?? ''} maxLength={20} />
                <TextArea label="Permanent address" name="permanent_address" defaultValue={me.address} maxLength={500} />
              </ActionForm>
              <p className="mt-2 text-xs text-[var(--muted-ink)]">For your name, email or parent’s email, ask the hall office. <a className="text-[var(--accent-ink)]" href={`/c/${cid}/me/data`} download>Download everything the hall holds about you</a>.</p>
            </Panel>
          )}
          {me && <Panel title="Share with a parent"><ParentLink cid={cid} sid={me.id} link={me.parentLink} parentEmail={me.parent_email} self /></Panel>}
        </div>
      </>
    )
  }

  const o = await asMe((db) => occupancy(db, cid))
  const myHalls = hallIds.length ? o.halls.filter((h) => hallIds.includes(h.id)) : o.halls
  const scope = hallIds.length ? myHalls.reduce((t, h) => ({ beds: t.beds + h.beds, occupied: t.occupied + h.occupied, vacant: t.vacant + h.vacant }), { beds: 0, occupied: 0, vacant: 0 }) : o.total
  const [unallotted, tasks] = await asMe((db) => Promise.all([listStudents(db, cid, { unallotted: true }), todo(db, cid, on)]))
  const upcoming = MODULES.filter((m) => !m.ready && college.modules.includes(m.key))

  return (
    <>
      <PageTitle label={roles.map((r) => ROLE_NAMES[r.role]).join(' · ')} light="Today at" bold={college.name} />
      <div className="mb-8 grid gap-4 sm:grid-cols-3">
        <Stat label="Beds" value={scope.beds} note={hallIds.length ? myHalls.map((h) => h.name).join(', ') : `${o.halls.length} halls`} />
        <Stat label="Occupied" value={scope.occupied} note={scope.beds ? `${Math.round((scope.occupied / scope.beds) * 100)}% full` : undefined} />
        <Stat label="Vacant" value={scope.vacant} />
      </div>
      <div className="grid gap-6 md:grid-cols-[1.4fr_1fr]">
        <Panel title="Waiting for a room">
          {unallotted.length ? (
            <ul>
              {unallotted.slice(0, 8).map((s) => (
                <li key={s.id} className="flex items-center justify-between border-t border-[var(--rule)] py-3">
                  <span>{s.name}</span>
                  <Link className="text-sm text-[var(--accent-ink)]" href={`/c/${cid}/students/${s.id}`}>Allot →</Link>
                </li>
              ))}
            </ul>
          ) : <Empty>Every admitted student has a room.</Empty>}
          {canAdmit && <div className="mt-4"><GlassButton asChild size="lg" material="tinted" className="bg-[var(--accent-fill)] text-white"><Link href={`/c/${cid}/students/new`}>Admit a student</Link></GlassButton></div>}
        </Panel>
        <Panel title="Needs attention">
          {tasks.length ? tasks.map((t) => (
            <Link key={t.label} href={t.href} className="flex items-baseline justify-between gap-3 border-t border-[var(--rule)] py-3 first:border-t-0 hover:text-[var(--accent-ink)]">
              <span>{t.label}<span className="block text-xs text-[var(--muted-ink)]">{t.note}</span></span>
              <span className="text-xl font-semibold tabular-nums">{t.count}</span>
            </Link>
          )) : <Empty>Nothing waiting. Leave, complaints, payroll and cheques that need someone show up here.</Empty>}
          {upcoming.length > 0 && <p className="mt-3 text-xs text-[var(--muted-ink)]">Switched on but not built yet: {upcoming.map((m) => m.name).join(', ')}.</p>}
          {has('admin', 'controlling_warden', 'hall_warden', 'hall_clerk') && (
            <Link href={`/c/${cid}/report`} className="mt-4 block border-t border-[var(--rule)] pt-3 text-sm text-[var(--accent-ink)]">Print the morning report →</Link>
          )}
        </Panel>
      </div>
    </>
  )
}
