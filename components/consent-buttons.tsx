'use client'

import { useState } from 'react'
import { GlassButton } from '@/components/liquid-glass'
import { authClient } from '@/lib/auth-client'

export function ConsentButtons() {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string>()
  async function answer(accept: boolean) {
    setPending(true)
    const { error } = await authClient.oauth2.consent({ accept }) // the client plugin sends the signed request and follows the redirect
    if (error) { setError(error.message ?? 'Something went wrong'); setPending(false) }
  }
  return (
    <div className="grid gap-3">
      <div className="flex gap-3">
        <GlassButton size="lg" material="tinted" className="bg-[var(--accent-fill)] text-white" disabled={pending} onClick={() => answer(true)}>Allow</GlassButton>
        <GlassButton size="lg" disabled={pending} onClick={() => answer(false)}>Deny</GlassButton>
      </div>
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
    </div>
  )
}
