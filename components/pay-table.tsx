import { num } from '@/components/filters'
import type { PayLine } from '@/lib/accounts'
import { rupees } from '@/lib/money'

export function PayTable({ lines }: { lines: PayLine[] }) {
  const byHall = Object.entries(Object.groupBy(lines, (l) => l.hall ?? ''))
  return (
    <table className="w-full text-left text-[15px]">
      <thead><tr className="mono-label"><th className="pb-2 font-normal">Name</th><th className={`${num} pb-2 font-normal`}>Per day</th><th className={`${num} pb-2 font-normal`}>Days</th><th className={`${num} pb-2 font-normal`}>Leave</th><th className={`${num} pb-2 font-normal`}>Pay</th></tr></thead>
      <tbody>
        {byHall.map(([hall, rows = []]) => (
          <HallBlock key={hall} hall={hall} rows={rows} />
        ))}
        <tr className="border-t-2 border-[var(--ink)] font-semibold"><td className="py-2.5" colSpan={4}>Total</td><td className={num}>{rupees(lines.reduce((t, l) => t + l.amount, 0))}</td></tr>
      </tbody>
    </table>
  )
}

function HallBlock({ hall, rows }: { hall: string; rows: PayLine[] }) {
  return (
    <>
      <tr><td colSpan={5} className="mono-label pb-1 pt-4">{hall}</td></tr>
      {rows.map((l) => (
        <tr key={l.staff_id} className="border-t border-[var(--rule)]">
          <td className="py-2">{l.name} <span className="text-[var(--muted-ink)]">· {l.job}</span></td>
          <td className={num}>{rupees(l.daily_pay)}</td><td className={num}>{l.days}</td><td className={num}>{l.leave_days || '—'}</td><td className={num}>{rupees(l.amount)}</td>
        </tr>
      ))}
      <tr className="border-t border-[var(--ink)]"><td className="py-2 text-sm" colSpan={4}>Subtotal, {hall}</td><td className={`${num} font-medium`}>{rupees(rows.reduce((t, l) => t + l.amount, 0))}</td></tr>
    </>
  )
}
