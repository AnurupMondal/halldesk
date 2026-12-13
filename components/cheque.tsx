import { rupeesInWords } from '@/lib/words'

// Positions on a standard Indian CTS-2010 cheque leaf (202 × 92 mm), shifted by the college's offsets.
const AT = { date: [152, 9], payee: [22, 22], words: [30, 31], figures: [160, 40] } as const

export const chequePageStyle = `@media print { @page { size: 202mm 92mm; margin: 0 } body { background: none } }`

export function ChequeLeaf({ payee, amount, on, dx, dy }: { payee: string; amount: number; on: Date; dx: number; dy: number }) {
  const pos = ([x, y]: readonly [number, number]) => ({ position: 'absolute' as const, left: `${x + dx}mm`, top: `${y + dy}mm` })
  const d = new Date(on)
  const ddmmyyyy = `${String(d.getDate()).padStart(2, '0')}${String(d.getMonth() + 1).padStart(2, '0')}${d.getFullYear()}`
  return (
    <div className="paper relative mx-auto h-[92mm] w-[202mm] break-after-page bg-white font-mono text-[13px] uppercase shadow-sm print:shadow-none" aria-label={`Cheque to ${payee}`}>
      <span style={{ ...pos(AT.date), letterSpacing: '3.4mm' }}>{ddmmyyyy}</span>
      <span style={pos(AT.payee)}>{payee}</span>
      <span style={{ ...pos(AT.words), maxWidth: '120mm' }}>{rupeesInWords(amount)}</span>
      <span style={pos(AT.figures)}>**{amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}/-</span>
    </div>
  )
}
