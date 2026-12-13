import Link from 'next/link'
import type { ReactNode } from 'react'
import { GlassButton } from '@/components/liquid-glass'
import { Wordmark } from '@/components/shell'
import { signOutAction } from '@/app/actions'
import { ThemeToggle } from '@/components/theme'

export function TopBar({ user, title, children }: { user: { name: string; email: string }; title?: string; children?: ReactNode }) {
  return (
    <header className="no-print sticky top-0 z-20 border-b border-[var(--rule)] bg-[var(--paper)]/80 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-3 px-4 sm:gap-6 sm:px-6">
        <Wordmark />
        {title && <span className="hidden min-w-0 truncate text-sm font-medium sm:block" title={title}>{title}</span>}
        <span className="flex-1" />
        <Link href="/agents" className="hidden whitespace-nowrap text-sm text-[var(--muted-ink)] hover:text-[var(--ink)] sm:block">AI agents</Link>
        <Link href="/help" className="hidden whitespace-nowrap text-sm text-[var(--muted-ink)] hover:text-[var(--ink)] sm:block">Help</Link>
        <span className="mono-label hidden xl:block">{user.email}</span>
        <ThemeToggle />
        <form action={signOutAction}><GlassButton type="submit" size="sm">Sign out</GlassButton></form>
      </div>
      {children && (
        // One row of its own, so each module's link fits; it scrolls sideways on a phone.
        <nav className="mx-auto -mt-2 flex max-w-6xl flex-nowrap items-center gap-1 overflow-x-auto px-4 pb-2 text-sm [scrollbar-width:none] md:flex-wrap md:overflow-visible">{children}</nav>
      )}
    </header>
  )
}

export function NavLink({ href, children }: { href: string; children: ReactNode }) {
  return <Link href={href} className="whitespace-nowrap rounded-full px-3 py-1.5 text-[var(--muted-ink)] hover:bg-[var(--hover)] hover:text-[var(--ink)]">{children}</Link>
}
