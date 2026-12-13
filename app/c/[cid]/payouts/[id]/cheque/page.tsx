import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ChequeLeaf, chequePageStyle } from '@/components/cheque'
import { PrintButton } from '@/components/print-button'
import { asMe, isUuid, loadCollege } from '@/lib/college'
import { listPayouts } from '@/lib/money'

export default async function Cheque({ params }: PageProps<'/c/[cid]/payouts/[id]/cheque'>) {
  const { cid, id } = await params
  if (!isUuid(id)) notFound()
  const { college, on } = await loadCollege(cid)
  if (!on('payouts')) notFound()
  const payout = (await asMe((db) => listPayouts(db, cid))).find((p) => p.id === id)
  if (!payout?.approved_at) notFound()

  return (
    <>
      <style>{chequePageStyle}</style>
      <div className="no-print mx-auto mb-6 flex max-w-[202mm] items-center justify-between">
        <Link href={`/c/${cid}/payouts?mess=${payout.mess_id}&month=${payout.month.slice(0, 7)}`} className="text-sm text-[var(--muted-ink)]">← Payouts</Link>
        <span className="text-sm text-[var(--muted-ink)]">Load the cheque leaf face up. Adjust the position under Settings if it prints off.</span>
        <PrintButton />
      </div>
      <ChequeLeaf payee={payout.payee} amount={payout.amount} on={payout.approved_at} dx={college.cheque_offset_x_mm} dy={college.cheque_offset_y_mm} />
    </>
  )
}
