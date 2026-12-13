import { notFound } from 'next/navigation'
import QRCode from 'qrcode'
import { PrintButton } from '@/components/print-button'
import { asMe, isUuid, loadCollege } from '@/lib/college'
import { getStudent } from '@/lib/hall'

const date = (d: Date) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })

/** A hall identity card at bank-card size: photo, name, hall and room, and the mess QR when the mess module is on. */
export default async function IdCard({ params }: PageProps<'/c/[cid]/students/[sid]/card'>) {
  const { cid, sid } = await params
  if (!isUuid(sid)) notFound()
  const { college, on } = await loadCollege(cid)
  const { s, code } = await asMe(async (db) => ({
    s: await getStudent(db, cid, sid),
    // Readable by the student themself and by staff who manage them; anyone else gets nothing.
    code: (await db.query(`select scan_code from students where id = $1 and (app.can_manage_student(college_id, id) or user_id = app.uid())`, [sid])).rows[0]?.scan_code as string | undefined,
  }))
  if (!s?.current || !s.full_record || s.erased_at) notFound()
  const qr = on('mess') && code ? await QRCode.toString(code, { type: 'svg', margin: 0, color: { dark: '#0b0b12', light: '#ffffff' } }) : null

  return (
    <main className="mx-auto grid max-w-xl justify-items-center gap-6 py-10 print:py-0">
      <div className="no-print flex w-full items-center justify-between">
        <p className="text-sm text-[var(--muted-ink)]">Prints at bank-card size (85.6 × 54 mm). Cut along the border.</p>
        <PrintButton />
      </div>
      <article className="paper flex h-[54mm] w-[85.6mm] flex-col overflow-hidden rounded-[3mm] border border-black bg-white text-[8pt] leading-tight text-black">
        <header className="flex items-baseline justify-between bg-[#3d3df5] px-[3mm] py-[1.6mm] text-white">
          <span className="truncate font-semibold">{college.name}</span>
          <span className="shrink-0 pl-2 text-[6.5pt] uppercase tracking-wider opacity-90">Hall identity card</span>
        </header>
        <div className="flex flex-1 gap-[3mm] p-[3mm]">
          {s.has_photo
            // next/image would fetch the photo without the viewer's session, so a plain img it is.
            // eslint-disable-next-line @next/next/no-img-element
            ? <img src={`/c/${cid}/students/${sid}/photo`} alt={`Photograph of ${s.name}`} className="h-[30mm] w-[24mm] shrink-0 rounded-[1mm] border border-black/20 object-cover" />
            : <div className="grid h-[30mm] w-[24mm] shrink-0 place-items-center rounded-[1mm] border border-dashed border-black/40 text-center text-[6pt] text-black/50">Paste photo</div>}
          <div className="flex min-w-0 flex-1 flex-col gap-[1.2mm]">
            <div className="text-[11pt] font-semibold leading-tight">{s.name}</div>
            <Line label="Hall">{s.current.hall}</Line>
            <Line label="Room">{s.current.room}</Line>
            <Line label="Since">{date(s.current.start_date)}</Line>
            {s.admission_note_ref && <Line label="Ref.">{s.admission_note_ref}</Line>}
            {s.blood_group && <Line label="Blood">{s.blood_group}</Line>}
            {s.emergency_contact && <Line label="In emergency">{s.emergency_contact}</Line>}
            <div className="mt-auto border-t border-black/30 pt-[1mm] text-[6pt] text-black/60">Warden&rsquo;s signature</div>
          </div>
          {qr && (
            <div className="flex w-[19mm] shrink-0 flex-col items-center justify-end gap-[0.8mm]">
              <div className="w-full [&_svg]:h-auto [&_svg]:w-full" dangerouslySetInnerHTML={{ __html: qr }} />
              <span className="font-mono text-[6pt] tracking-wider">{code}</span>
              <span className="text-[5.5pt] text-black/60">Mess counter</span>
            </div>
          )}
        </div>
      </article>
    </main>
  )
}

function Line({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="flex gap-[1.5mm]"><span className="w-[9mm] shrink-0 text-[6.5pt] uppercase tracking-wide text-black/55">{label}</span><span className="truncate">{children}</span></div>
}
