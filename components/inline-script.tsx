'use client'

// A script that runs once while the HTML is parsed. On the client it is marked inert, so React does
// not warn about rendering a <script> (the pattern from Next's "Preventing flash" guide).
export function InlineScript({ html }: { html: string }) {
  return (
    <script
      type={typeof window === 'undefined' ? 'text/javascript' : 'text/plain'}
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}
