'use client'

import { GlassButton } from '@/components/liquid-glass'

export function PrintButton() {
  return <GlassButton size="md" onClick={() => window.print()}>Print</GlassButton>
}
