'use client'

import { useLayoutEffect, useSyncExternalStore } from 'react'
import { GlassButton } from '@/components/liquid-glass'

// The functions the head script (components/theme-script.ts) puts on window.
type ThemeWindow = Window & { __applyTheme?: () => void; __readTheme?: () => string; __setTheme?: (c: string) => void }
const w = () => (typeof window === 'undefined' ? undefined : (window as ThemeWindow))

const NEXT = { system: 'light', light: 'dark', dark: 'system' } as const
const LABEL = { system: 'Auto', light: 'Light', dark: 'Dark' } as const
type Choice = keyof typeof NEXT

const subscribe = (fn: () => void) => { addEventListener('themechange', fn); return () => removeEventListener('themechange', fn) }
const current = (): Choice => { const t = w()?.__readTheme?.(); return t === 'light' || t === 'dark' ? t : 'system' }

/** One button that cycles System → Light → Dark, remembered in this browser and shared by its tabs. */
export function ThemeToggle() {
  const choice = useSyncExternalStore(subscribe, current, () => 'system' as Choice)
  // React may reset <html>'s class when it remounts in development; put the theme back before paint.
  useLayoutEffect(() => { w()?.__applyTheme?.() }, [])
  return (
    <GlassButton type="button" size="sm" onClick={() => w()?.__setTheme?.(NEXT[choice])}
      aria-label={`Theme: ${LABEL[choice]}. Change theme`} title="Change theme">
      {LABEL[choice]}
    </GlassButton>
  )
}
