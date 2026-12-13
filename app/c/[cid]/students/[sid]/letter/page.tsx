import { notFound } from 'next/navigation'
import { PrintButton } from '@/components/print-button'
import { asMe, isUuid, loadCollege } from '@/lib/college'
import { getStudent, listHalls } from '@/lib/hall'

const date = (d: Date) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })
const rupees = (n: number) => `₹${n.toLocaleString('en-IN')}`

export default async function Letter({ params }: PageProps<'/c/[cid]/students/[sid]/letter'>) {
  const { cid, sid } = await params
  if (!isUuid(sid)) notFound()
  const { college } = await loadCollege(cid)
  const { s, halls } = await asMe(async (db) => ({ s: await getStudent(db, cid, sid), halls: await listHalls(db, cid) }))
  if (!s?.current) notFound()
  const h = halls.find((x) => x.id === s.current!.hall_id)
  const rent = h ? (s.current.type === 'twin' ? h.rent_twin : h.rent_single) : 0

  return (
    <article className="paper mx-auto max-w-[210mm] bg-white p-12 text-[15px] leading-relaxed shadow-sm print:p-0 print:shadow-none">
      <div className="no-print mb-8 flex justify-end"><PrintButton /></div>
      <header className="mb-10 border-b border-black pb-4">
        <div className="text-2xl font-semibold tracking-tight">{college.name}</div>
        <div className="mono-label">Hall Management Centre</div>
      </header>
      <div className="mb-8 flex justify-between">
        <div>
          <div>{s.name}</div>
          <div className="whitespace-pre-line text-[var(--muted-ink)]">{s.permanent_address}</div>
        </div>
        <div className="text-right">{date(new Date())}</div>
      </div>
      <h1 className="mb-6 text-xl font-semibold">Allotment of hall and room</h1>
      <p className="mb-4">Dear {s.name.split(' ')[0]},</p>
      <p className="mb-4">
        Further to your admission{s.admission_note_ref ? ` (reference ${s.admission_note_ref})` : ''}, you have been allotted
        room <b>{s.current.room}</b> ({s.current.type === 'twin' ? 'twin sharing' : 'single'}) in <b>{s.current.hall}</b> with effect from {date(s.current.start_date)}.
      </p>
      <table className="mb-6 w-full">
        <tbody>
          <tr className="border-t"><td className="py-2">Room rent</td><td className="py-2 text-right tabular-nums">{rupees(rent)} per month</td></tr>
          <tr className="border-t border-b"><td className="py-2">Amenity charge</td><td className="py-2 text-right tabular-nums">{rupees(h?.amenity_charge ?? 0)} per month</td></tr>
        </tbody>
      </table>
      <p className="mb-4">Mess charges are billed monthly by the mess. Please report to the hall office with this letter and your college identity card.</p>
      <p className="mt-16">Hall Warden, {s.current.hall}</p>
    </article>
  )
}
