import type { ReactNode } from 'react'
import { Wordmark } from '@/components/shell'
import { ThemeToggle } from '@/components/theme'

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto grid min-h-dvh w-full max-w-5xl grid-rows-[auto_1fr] px-6">
      <header className="flex h-20 items-center justify-between"><Wordmark /><ThemeToggle /></header>
      <main className="grid items-center gap-12 pb-20 md:grid-cols-[1.1fr_1fr]">
        <div className="grid gap-4">
          <span className="mono-label">Halls · rooms · mess · accounts</span>
          <h1 className="text-5xl leading-[1.02] tracking-tight md:text-6xl">
            <span className="font-light">Run your halls,</span><br />
            <span className="font-semibold">not the paperwork.</span>
          </h1>
          <p className="max-w-md text-[15px] text-[var(--muted-ink)]">
            Admission, rooms, mess, leave, complaints and accounts in one place, for wardens, clerks, caterers and students.
          </p>
        </div>
        <div className="rounded-3xl border border-[var(--rule)] bg-[var(--surface)] p-8">{children}</div>
      </main>
    </div>
  )
}
