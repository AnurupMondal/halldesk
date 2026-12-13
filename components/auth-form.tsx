'use client'

import { useState, type FormEvent } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { GlassButton } from '@/components/liquid-glass'
import { TextField } from '@/components/form'
import { authClient } from '@/lib/auth-client'

/** Sign in or create an account. When an agent's sign-in brought the person here, Better Auth continues that flow itself. */
/** `next` if it stays on this site, else home: resolving it catches '//x', '/\\x' and tab tricks. */
function sameSite(next: string) {
  try { const u = new URL(next, window.location.origin); return u.origin === window.location.origin ? u.pathname + u.search + u.hash : '/' } catch { return '/' }
}

export function AuthForm({ mode }: { mode: 'sign-in' | 'sign-up' }) {
  const params = useSearchParams()
  const next = params.get('next') ?? '/'
  const [error, setError] = useState<string>()
  const [pending, setPending] = useState(false)

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    setPending(true)
    setError(undefined)
    const email = String(f.get('email')), password = String(f.get('password'))
    const { error } = mode === 'sign-in'
      ? await authClient.signIn.email({ email, password })
      : await authClient.signUp.email({ email, password, name: String(f.get('name')) })
    setPending(false)
    if (error) return setError(error.message ?? 'That did not work. Try again.')
    if (!params.get('sig')) window.location.assign(sameSite(next)) // no agent flow: go on in the app
  }

  const other = `${mode === 'sign-in' ? '/sign-up' : '/sign-in'}?${params.toString()}`
  return (
    <form onSubmit={submit} className="grid gap-4">
      {mode === 'sign-up' && <TextField label="Your name" name="name" required autoComplete="name" />}
      <TextField label="Email" name="email" type="email" required autoComplete="email" defaultValue={params.get('email') ?? undefined} />
      <TextField label="Password" name="password" type="password" required minLength={8} autoComplete={mode === 'sign-in' ? 'current-password' : 'new-password'} />
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
      <div className="flex items-center gap-4">
        <GlassButton type="submit" size="lg" material="tinted" className="bg-[var(--accent-fill)] text-white" disabled={pending}>
          {pending ? 'Working…' : mode === 'sign-in' ? 'Sign in' : 'Create account'}
        </GlassButton>
        <Link href={other} className="text-sm text-[var(--muted-ink)] underline underline-offset-4">
          {mode === 'sign-in' ? 'New here? Create an account' : 'Have an account? Sign in'}
        </Link>
      </div>
    </form>
  )
}
