import Link from 'next/link'
import type { ReactNode } from 'react'
import { GlassButton } from '@/components/liquid-glass'
import { Wordmark } from '@/components/shell'
import { signOutAction } from '@/app/actions'

export function TopBar({ user, children }: { user: { name: string; email: string }; children?: ReactNode }) {
  return (
    <header className="no-print sticky top-0 z-20 border-b border-[var(--rule)] bg-[#fbfbfd]/80 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-6 px-6">
        <Wordmark />
        <nav className="flex flex-1 items-center gap-1 overflow-x-auto text-sm">{children}</nav>
        <Link href="/agents" className="hidden whitespace-nowrap text-sm text-[var(--muted-ink)] hover:text-[var(--ink)] sm:block">AI agents</Link>
        <span className="mono-label hidden xl:block">{user.email}</span>
        <form action={signOutAction}><GlassButton type="submit" size="sm">Sign out</GlassButton></form>
      </div>
    </header>
  )
}

export function NavLink({ href, children }: { href: string; children: ReactNode }) {
  return <Link href={href} className="whitespace-nowrap rounded-full px-3 py-1.5 text-[var(--muted-ink)] hover:bg-white hover:text-[var(--ink)]">{children}</Link>
}
