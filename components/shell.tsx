import Link from 'next/link'
import type { ReactNode } from 'react'

export function Wordmark() {
  return (
    <Link href="/" className="text-lg font-semibold tracking-tight">
      Hall<span className="text-[var(--accent-ink)]">Desk</span>
    </Link>
  )
}

/** Big two-weight headline with a mono label above it, after the reference site. */
export function PageTitle({ label, light, bold, children }: { label?: string; light?: string; bold: string; children?: ReactNode }) {
  return (
    <header className="mb-10 grid gap-3">
      {label && <span className="mono-label">{label}</span>}
      <h1 className="text-4xl leading-[1.05] tracking-tight md:text-5xl">
        {light && <span className="font-light">{light} </span>}
        <span className="font-semibold">{bold}</span>
      </h1>
      {children && <div className="max-w-2xl text-[15px] text-[var(--muted-ink)]">{children}</div>}
    </header>
  )
}

/** Label on the left, value on the right, over a hairline: the reference site's fact rows. */
export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-6 border-t border-[var(--rule)] py-3">
      <span className="mono-label shrink-0">{label}</span>
      <span className="min-w-0 text-right text-[15px] [overflow-wrap:anywhere]">{children}</span>
    </div>
  )
}

export function Panel({ title, children, className = '' }: { title?: string; children: ReactNode; className?: string }) {
  return (
    <section className={`min-w-0 rounded-3xl border border-[var(--rule)] bg-[var(--surface)] p-5 sm:p-6 ${className}`}>
      {title && <h2 className="mb-4 text-lg font-semibold tracking-tight">{title}</h2>}
      {children}
    </section>
  )
}

export function Stat({ label, value, note }: { label: string; value: ReactNode; note?: string }) {
  return (
    <div className="min-w-0 rounded-3xl border border-[var(--rule)] bg-[var(--surface)] p-5">
      <div className="mono-label">{label}</div>
      <div className="mt-2 text-[clamp(1.5rem,6vw,2.25rem)] font-light tracking-tight tabular-nums [overflow-wrap:anywhere]">{value}</div>
      {note && <div className="mt-1 text-xs text-[var(--muted-ink)]">{note}</div>}
    </div>
  )
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-2xl border border-dashed border-[var(--rule)] p-6 text-sm text-[var(--muted-ink)]">{children}</p>
}
