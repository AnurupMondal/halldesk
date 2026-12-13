import { ParentLink } from '@/components/parent-link'
import { parentLink } from '@/lib/parent'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { GlassButton } from '@/components/liquid-glass'
import { ActionForm, CopyLink, SelectField, TextArea, TextField } from '@/components/form'
import { DuesPanel } from '@/components/dues-panel'
import { Empty, Fact, PageTitle, Panel } from '@/components/shell'
import { asMe, isUuid, loadCollege } from '@/lib/college'
import { getStudent, listRooms } from '@/lib/hall'
import { listPayments, studentDues, today as indiaToday } from '@/lib/money'
import { allotAction, eraseStudentAction, updateStudentAction, vacateAction } from '../../actions'
import { recordPaymentAction } from '../../money-actions'

const date = (d: Date | null) => (d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '')

export default async function StudentPage({ params }: PageProps<'/c/[cid]/students/[sid]'>) {
  const { cid, sid } = await params
  if (!isUuid(sid)) notFound()
  const { has, hallIds, on } = await loadCollege(cid)
  const { s, rooms, dues, payments, link } = await asMe(async (db) => ({
    s: await getStudent(db, cid, sid), rooms: await listRooms(db, cid, { vacantOnly: true }), link: await parentLink(db, sid),
    dues: on('charges') ? await studentDues(db, sid) : null, payments: on('charges') ? await listPayments(db, sid) : [],
  }))
  if (!s) notFound()
  const canAllot = has('admin') || (has('hall_clerk') && (!s.current || hallIds.includes(s.current.hall_id)))
  const myRooms = has('admin') ? rooms : rooms.filter((r) => hallIds.includes(r.hall_id))
  const origin = process.env.BETTER_AUTH_URL ?? 'http://localhost:3000'
  const lastHall = s.current?.hall_id ?? s.allotments[0]?.hall_id
  const canTakePayment = !!lastHall && (has('admin') || (has('hall_clerk') && hallIds.includes(lastHall)))
  const today = indiaToday()

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-6">
        <PageTitle label={s.admission_note_ref ? `Admission ${s.admission_note_ref}` : 'Student'} bold={s.name}>
          {s.current ? `${s.current.hall}, room ${s.current.room}` : 'No room yet'}
        </PageTitle>
        {s.has_photo && (
          // eslint-disable-next-line @next/next/no-img-element -- served from our own route, sizes vary
          <img src={`/c/${cid}/students/${sid}/photo`} alt={`Photograph of ${s.name}`} className="h-32 w-28 rounded-2xl border border-[var(--rule)] object-cover" />
        )}
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <Panel title="Details">
          {s.full_record ? (
            <>
              <Fact label="Email">{s.email}</Fact>
              <Fact label="Contact">{s.contact_number ?? '—'}</Fact>
              {(s.blood_group || s.emergency_contact) && <Fact label="Emergency">{[s.blood_group && `Blood group ${s.blood_group}`, s.emergency_contact].filter(Boolean).join(' · ')}</Fact>}
              <Fact label="Parent email">{s.parent_email ?? '—'}</Fact>
              <Fact label="Permanent address"><span className="whitespace-pre-line">{s.permanent_address ?? '—'}</span></Fact>
            </>
          ) : <p className="mb-3 text-sm text-[var(--muted-ink)]">Contact details are kept to the hall office and wardens.</p>}
          <Fact label="Admitted">{date(s.admitted_on)}</Fact>
          <Fact label="Account">{s.has_account ? 'Joined' : 'Not yet joined'}</Fact>
          {!s.has_account && s.invite && !s.invite.accepted_at && (
            <div className="mt-3 text-sm text-[var(--muted-ink)]">Send them this link to create their account:<CopyLink url={`${origin}/invite/${s.invite.token}`} /></div>
          )}
          {s.full_record && !s.erased_at && has('admin', 'controlling_warden', 'hall_warden', 'hall_clerk') && (
            <details className="mt-5 border-t border-[var(--rule)] pt-4">
              <summary className="cursor-pointer text-sm font-medium">Parent link</summary>
              <div className="mt-3"><ParentLink cid={cid} sid={sid} link={link} parentEmail={s.parent_email} /></div>
            </details>
          )}
          {s.erased_at && <p className="mt-3 text-sm text-[var(--muted-ink)]">Personal details erased on {date(s.erased_at)}. The name stays on receipts and in the accounts.</p>}
          {has('admin') && !s.current && !s.erased_at && (
            <details className="mt-5 border-t border-[var(--rule)] pt-4">
              <summary className="cursor-pointer text-sm font-medium">Erase personal details</summary>
              <p className="mt-2 text-sm text-[var(--muted-ink)]">For a student who has left and owes nothing. Their contact details, address, parent email, admission reference and photo are removed, here and in the audit log, and their account is unlinked. The name stays on receipts and in the accounts. This cannot be undone.</p>
              <ActionForm action={eraseStudentAction.bind(null, cid, sid)} submit="Erase details" tone="plain" className="mt-3 grid gap-3">
                <TextField label={`Type ${s.name} to confirm`} name="confirm" required autoComplete="off" />
              </ActionForm>
            </details>
          )}
          {canAllot && s.full_record && !s.erased_at && (
            <details className="mt-5 border-t border-[var(--rule)] pt-4">
              <summary className="cursor-pointer text-sm font-medium">Edit details</summary>
              <ActionForm action={updateStudentAction.bind(null, cid, sid)} submit="Save details" className="mt-3 grid gap-3">
                <TextField label="Name" name="name" defaultValue={s.name} required maxLength={120} />
                <TextField label="Contact number" name="contact_number" defaultValue={s.contact_number ?? ''} maxLength={20} />
                <SelectField label="Blood group" name="blood_group" defaultValue={s.blood_group ?? ''} placeholder="Not known"
                  options={['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map((g) => ({ value: g, label: g }))} />
                <TextField label="Emergency contact (name and phone)" name="emergency_contact" defaultValue={s.emergency_contact ?? ''} maxLength={120} placeholder="e.g. Sunita Rao (mother), 98765 43210" />
                <TextField label="Parent email" name="parent_email" type="email" defaultValue={s.parent_email ?? ''} />
                <TextField label="Admission reference" name="admission_note_ref" defaultValue={s.admission_note_ref ?? ''} maxLength={60} />
                <TextArea label="Permanent address" name="permanent_address" defaultValue={s.permanent_address ?? ''} maxLength={500} />
              </ActionForm>
              <p className="mt-2 text-xs text-[var(--muted-ink)]">The email stays as it is: it is how the student’s account is linked.</p>
            </details>
          )}
        </Panel>

        <Panel title="Room">
          {s.current ? (
            <>
              <Fact label="Hall">{s.current.hall}</Fact>
              <Fact label="Room">{s.current.room} · {s.current.type}</Fact>
              <Fact label="Since">{date(s.current.start_date)}</Fact>
              <div className="mt-4 flex flex-wrap gap-3">
                <GlassButton asChild size="md"><Link href={`/c/${cid}/students/${sid}/letter`}>Allotment letter</Link></GlassButton>
                <GlassButton asChild size="md"><Link href={`/c/${cid}/students/${sid}/card`}>ID card</Link></GlassButton>
              </div>
              {canAllot && (
                <details className="mt-4 border-t border-[var(--rule)] pt-4">
                  <summary className="cursor-pointer text-sm font-medium">Vacate room</summary>
                  <ActionForm action={vacateAction.bind(null, cid, sid)} submit="Vacate room" className="mt-3 grid gap-3">
                    <TextField label="Condition of the room (optional)" name="out_note" maxLength={500} placeholder="e.g. Keys returned; chair broken; walls fine" />
                  </ActionForm>
                </details>
              )}
            </>
          ) : <Empty>No room allotted.</Empty>}

          {canAllot && (
            <div className="mt-6 border-t border-[var(--rule)] pt-6">
              <ActionForm action={allotAction.bind(null, cid, sid)} submit={s.current ? 'Move to this room' : 'Allot room'}>
                <SelectField label={s.current ? 'Move to another room' : 'Allot a room'} name="room" placeholder={myRooms.length ? 'Choose a vacant room' : 'No vacant rooms'}
                  options={myRooms.map((r) => ({ value: r.id, label: `${r.hall} · ${r.number} · ${r.type} · ${r.capacity - r.taken} free` }))} />
              </ActionForm>
            </div>
          )}
        </Panel>

        {dues && (
          <DuesPanel cid={cid} months={dues.months} due={dues.due} payments={payments}>
            {dues.due <= 0 && s.full_record && <GlassButton asChild size="md"><Link href={`/c/${cid}/students/${sid}/clearance`}>No-dues certificate</Link></GlassButton>}
            {canTakePayment && dues.due > 0 && (
              <details className="rounded-2xl border border-[var(--rule)] p-4" open>
                <summary className="cursor-pointer text-sm font-medium">Record a payment at the office</summary>
                <ActionForm action={recordPaymentAction.bind(null, cid, sid)} submit="Record payment and print receipt" className="mt-4 grid gap-4 sm:grid-cols-2">
                  <TextField label="Amount (₹)" name="amount" type="number" min={1} step="0.01" max={dues.due} defaultValue={String(dues.due)} required />
                  <SelectField label="Paid by" name="method" defaultValue="cash" options={[{ value: 'cash', label: 'Cash' }, { value: 'cheque', label: 'Cheque' }, { value: 'transfer', label: 'Bank transfer' }]} />
                  <TextField label="Cheque or transfer reference" name="reference" placeholder="Not needed for cash" />
                  <TextField label="Received on" name="received_on" type="date" max={today} defaultValue={today} required />
                </ActionForm>
                <p className="mt-3 text-xs text-[var(--muted-ink)]">The oldest month is cleared first. A part-payment is split across rent, amenity and mess in proportion.</p>
              </details>
            )}
          </DuesPanel>
        )}

        <Panel title="Room history" className="md:col-span-2">
          {s.allotments.length ? s.allotments.map((a) => (
            <Fact key={a.id} label={`${date(a.start_date)} – ${a.end_date ? date(a.end_date) : 'now'}`}>{a.hall}, room {a.room}{a.out_note && <span className="block text-sm text-[var(--muted-ink)]">On leaving: {a.out_note}</span>}</Fact>
          )) : <Empty>No allotments yet.</Empty>}
        </Panel>
      </div>
    </>
  )
}
