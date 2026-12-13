import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ChequeLeaf, chequePageStyle } from '@/components/cheque'
import { PrintButton } from '@/components/print-button'
import { getPayroll } from '@/lib/accounts'
import { asMe, isUuid, loadCollege } from '@/lib/college'

export default async function SalaryCheques({ params }: PageProps<'/c/[cid]/payroll/[id]/cheques'>) {
  const { cid, id } = await params
  if (!isUuid(id)) notFound()
  const { college, on, isStaff } = await loadCollege(cid)
  if (!on('payroll') || !isStaff) notFound()
  const run = await asMe((db) => getPayroll(db, id))
  if (!run?.approved_at || run.college_id !== cid) notFound()
  const paid = run.lines.filter((l) => l.amount > 0)

  return (
    <>
      <style>{chequePageStyle}</style>
      <div className="no-print mx-auto mb-6 flex max-w-[202mm] items-center justify-between">
        <Link href={`/c/${cid}/payroll/${run.id}`} className="text-sm text-[var(--muted-ink)]">← Payroll</Link>
        <span className="text-sm text-[var(--muted-ink)]">{paid.length} cheques, one leaf each, in the order of the list.</span>
        <PrintButton />
      </div>
      <div className="grid gap-6 print:block">
        {paid.map((l) => <ChequeLeaf key={l.staff_id} payee={l.name} amount={l.amount} on={run.approved_at!} dx={college.cheque_offset_x_mm} dy={college.cheque_offset_y_mm} />)}
      </div>
    </>
  )
}
