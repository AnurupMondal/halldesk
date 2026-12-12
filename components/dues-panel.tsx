import Link from 'next/link'
import { num } from '@/components/filters'
import { Empty, Panel } from '@/components/shell'
import { monthName, rupees, type DuesMonth } from '@/lib/money'

type Payment = { id: string; amount: number; method: string; reference: string | null; received_on: Date; fy: string; receipt_no: number; reversed_reason: string | null }

/** A student's account: month by month, then their receipts. Shared by the hall office and the student. */
export function DuesPanel({ cid, months, due, payments, children }: {
  cid: string; months: DuesMonth[]; due: number; payments: Payment[]; children?: React.ReactNode
}) {
  return (
    <Panel title="Dues" className="md:col-span-2">
      <p className="mb-4 text-3xl font-semibold tracking-tight tabular-nums">{due > 0 ? rupees(due) : 'Nothing due'}</p>
      {months.length ? (
        <table className="mb-6 w-full text-left text-[15px]">
          <thead><tr className="mono-label">
            <th className="pb-2 font-normal">Month</th><th className={`pb-2 font-normal ${num}`}>Rent</th><th className={`pb-2 font-normal ${num}`}>Amenity</th>
            <th className={`pb-2 font-normal ${num}`}>Mess</th><th className={`pb-2 font-normal ${num}`}>Paid</th><th className={`pb-2 font-normal ${num}`}>Left</th>
          </tr></thead>
          <tbody>
            {months.map((m) => (
              <tr key={m.month} className="border-t border-[var(--rule)]">
                <td className="py-2.5">{monthName(m.month)}</td>
                <td className={num}>{rupees(m.rent)}</td><td className={num}>{rupees(m.amenity)}</td><td className={num}>{rupees(m.mess)}</td>
                <td className={num}>{rupees(m.paid)}</td>
                <td className={`${num} ${m.balance > 0 ? 'font-semibold' : 'text-[var(--muted-ink)]'}`}>{m.balance > 0 ? rupees(m.balance) : m.balance < 0 ? `${rupees(-m.balance)} credit` : 'Paid'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <Empty>No charges yet.</Empty>}

      {children}

      {payments.length > 0 && (
        <>
          <h3 className="mono-label mb-2 mt-6">Receipts</h3>
          {payments.map((p) => (
            <div key={p.id} className="flex flex-wrap items-baseline justify-between gap-3 border-t border-[var(--rule)] py-2.5 text-[15px]">
              <Link href={`/c/${cid}/receipts/${p.id}`} className="hover:text-[var(--accent-ink)]">
                No. {p.receipt_no}/{p.fy} · {new Date(p.received_on).toLocaleDateString('en-IN', { dateStyle: 'medium' })} · {p.method}{p.reference ? ` ${p.reference}` : ''}
              </Link>
              <span className={p.reversed_reason ? 'text-[var(--muted-ink)] line-through' : 'tabular-nums'} title={p.reversed_reason ? `Reversed: ${p.reversed_reason}` : undefined}>{rupees(p.amount)}</span>
            </div>
          ))}
        </>
      )}
    </Panel>
  )
}
