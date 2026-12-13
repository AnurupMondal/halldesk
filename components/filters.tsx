// Native controls for GET filter forms (they submit without JavaScript), styled to sit beside glass buttons.
const box = 'h-12 rounded-full border border-[var(--rule)] bg-[var(--field)] px-4 text-[15px] outline-none focus:border-[var(--accent-ink)]'

export function FilterSelect({ name, label, value, options }: { name: string; label: string; value: string; options: { value: string; label: string }[] }) {
  return (
    <select name={name} defaultValue={value} aria-label={label} className={box}>
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  )
}

export function MonthInput({ value, max }: { value: string; max?: string }) {
  return <input type="month" name="month" defaultValue={value.slice(0, 7)} max={max?.slice(0, 7)} aria-label="Month" className={box} />
}

/** A money table cell: right-aligned, tabular figures. */
export const num = 'text-right tabular-nums'
