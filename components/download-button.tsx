'use client'

import { GlassButton } from '@/components/liquid-glass'

// The link is made here on the client: a plain <a> handed down from a server page reaches
// GlassButton's asChild as something other than one element.
export function DownloadButton({ href, children }: { href: string; children: string }) {
  return <GlassButton asChild size="lg"><a href={href} download>{children}</a></GlassButton>
}
