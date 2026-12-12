import Link from 'next/link'
import { notFound } from 'next/navigation'
import { PrintButton } from '@/components/print-button'
import { asMe, isUuid, loadCollege } from '@/lib/college'
import { listPayouts } from '@/lib/money'
import { rupeesInWords } from '@/lib/words'

// Positions on a standard Indian CTS-2010 cheque leaf (202 × 92 mm), shifted by the college's offsets.
const AT = { date: [152, 9], payee: [22, 22], words: [30, 31], figures: [160, 40] } as const

export default async function Cheque({ params }: PageProps<'/c/[cid]/payouts/[id]/cheque'>) {
  const { cid, id } = await params
  if (!isUuid(id)) notFound()
  const { college, on } = await loadCollege(cid)
  if (!on('payouts')) notFound()
  const payout = (await asMe((db) => listPayouts(db, cid))).find((p) => p.id === id)
  if (!payout?.approved_at) notFound()

  const dx = college.cheque_offset_x_mm, dy = college.cheque_offset_y_mm
  const pos = ([x, y]: readonly [number, number]) => ({ position: 'absolute' as const, left: `${x + dx}mm`, top: `${y + dy}mm` })
  const d = new Date(payout.approved_at)
  const ddmmyyyy = `${String(d.getDate()).padStart(2, '0')}${String(d.getMonth() + 1).padStart(2, '0')}${d.getFullYear()}`

  return (
    <>
      <style>{`@media print { @page { size: 202mm 92mm; margin: 0 } body { background: none } }`}</style>
      <div className="no-print mx-auto mb-6 flex max-w-[202mm] items-center justify-between">
        <Link href={`/c/${cid}/payouts?mess=${payout.mess_id}&month=${payout.month.slice(0, 7)}`} className="text-sm text-[var(--muted-ink)]">← Payouts</Link>
        <span className="text-sm text-[var(--muted-ink)]">Load the cheque leaf face up. Adjust the position under Settings if it prints off.</span>
        <PrintButton />
      </div>
      <div className="relative mx-auto h-[92mm] w-[202mm] bg-white font-mono text-[13px] uppercase shadow-sm print:shadow-none" aria-label="Cheque">
        <span style={{ ...pos(AT.date), letterSpacing: '3.4mm' }}>{ddmmyyyy}</span>
        <span style={pos(AT.payee)}>{payout.payee}</span>
        <span style={{ ...pos(AT.words), maxWidth: '120mm' }}>{rupeesInWords(payout.amount)}</span>
        <span style={pos(AT.figures)}>**{payout.amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}/-</span>
      </div>
    </>
  )
}
