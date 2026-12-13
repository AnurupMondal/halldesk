import { makeParentLinkAction, revokeParentLinkAction } from '@/app/c/[cid]/actions'
import { ActionForm, CopyLink } from '@/components/form'

const origin = process.env.BETTER_AUTH_URL ?? 'http://localhost:3000'
const day = (d: Date) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })

/** Make, show or withdraw the read-only link for a parent. `self` words it for the student. */
export function ParentLink({ cid, sid, link, parentEmail, self }: { cid: string; sid: string; link?: { token: string; expires_at: Date }; parentEmail?: string | null; self?: boolean }) {
  const url = link && `${origin}/parent/view/${link.token}`
  return (
    <div className="grid gap-2 text-sm">
      <p className="text-[var(--muted-ink)]">
        A page for {self ? 'your parent' : 'a parent'} showing the room, dues, recent leave and nights absent without leave. No contact details. It works for 30 days{self ? '; the hall office can also make one' : ''}.
      </p>
      {url ? (
        <>
          <CopyLink url={url} />
          <div className="flex flex-wrap items-center gap-3">
            {parentEmail && <a className="text-[var(--accent-ink)]" href={`mailto:${parentEmail}?subject=${encodeURIComponent('Hall update')}&body=${encodeURIComponent(url)}`}>Email it to {parentEmail}</a>}
            <span className="text-[var(--muted-ink)]">Works until {day(link.expires_at)}</span>
          </div>
          <ActionForm action={revokeParentLinkAction.bind(null, cid, sid)} submit="Withdraw the link" tone="plain" />
        </>
      ) : <ActionForm action={makeParentLinkAction.bind(null, cid, sid)} submit="Make a parent link" tone="plain" />}
    </div>
  )
}
