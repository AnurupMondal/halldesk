import Link from 'next/link'
import { notFound } from 'next/navigation'
import { PrintButton } from '@/components/print-button'
import { asMe, isUuid, loadCollege } from '@/lib/college'
import { getStudent } from '@/lib/hall'
import { monthName, rupees, studentDues } from '@/lib/money'

const date = (d: Date) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })

/** No-dues certificate for a student leaving the hall or graduating: issued only when nothing is owed. */
export default async function Clearance({ params }: PageProps<'/c/[cid]/students/[sid]/clearance'>) {
  const { cid, sid } = await params
  if (!isUuid(sid)) notFound()
  const { college, isStaff, on } = await loadCollege(cid)
  if (!isStaff || !on('charges')) notFound()
  const { s, dues } = await asMe(async (db) => ({ s: await getStudent(db, cid, sid), dues: await studentDues(db, sid) }))
  if (!s?.full_record) notFound()
  const lastBilled = dues.months[0]?.month
  const stays = [...s.allotments].reverse()

  if (dues.due > 0) {
    return (
      <article className="mx-auto max-w-2xl p-12">
        <h1 className="mb-4 text-2xl font-semibold tracking-tight">No-dues certificate not available</h1>
        <p className="mb-6">{s.name} owes {rupees(dues.due)}. The certificate can be printed once it is paid.</p>
        <Link href={`/c/${cid}/students/${sid}`} className="text-[var(--accent-ink)]">Back to {s.name.split(' ')[0]}&rsquo;s account →</Link>
      </article>
    )
  }

  return (
    <article className="mx-auto max-w-[210mm] bg-white p-12 text-[15px] leading-relaxed shadow-sm print:p-0 print:shadow-none">
      <div className="no-print mb-8 flex justify-end"><PrintButton /></div>
      <header className="mb-10 border-b border-black pb-4">
        <div className="text-2xl font-semibold tracking-tight">{college.name}</div>
        <div className="mono-label">Hall Management Centre</div>
      </header>
      <div className="mb-8 text-right">{date(new Date())}</div>
      <h1 className="mb-6 text-center text-xl font-semibold uppercase tracking-wide">No-dues certificate</h1>
      <p className="mb-4">
        This is to certify that <b>{s.name}</b>{s.admission_note_ref ? ` (admission reference ${s.admission_note_ref})` : ''} has
        no dues outstanding to the hall{lastBilled ? <> for room rent, amenity and mess charges billed up to <b>{monthName(lastBilled)}</b></> : ''}.
      </p>
      {stays.length > 0 && (
        <table className="mb-6 w-full">
          <thead><tr className="border-b text-left text-sm"><th className="py-2 font-medium">Hall</th><th className="py-2 font-medium">Room</th><th className="py-2 font-medium">From</th><th className="py-2 font-medium">To</th></tr></thead>
          <tbody>
            {stays.map((a) => (
              <tr key={a.id} className="border-b"><td className="py-2">{a.hall}</td><td className="py-2">{a.room}</td><td className="py-2">{date(a.start_date)}</td><td className="py-2">{a.end_date ? date(a.end_date) : 'still resident'}</td></tr>
            ))}
          </tbody>
        </table>
      )}
      {s.current && <p className="mb-4 text-sm">The student still holds room {s.current.room} in {s.current.hall}; charges after {lastBilled ? monthName(lastBilled) : 'today'} are not covered by this certificate.</p>}
      <div className="mt-20 grid grid-cols-2 gap-12 text-sm">
        <div className="border-t border-black pt-2">Hall Clerk</div>
        <div className="border-t border-black pt-2">Hall Warden</div>
      </div>
    </article>
  )
}
