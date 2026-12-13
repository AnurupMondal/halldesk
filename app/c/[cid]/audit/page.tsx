import { notFound } from 'next/navigation'
import { Empty, PageTitle, Panel } from '@/components/shell'
import { asMe, loadCollege } from '@/lib/college'
import { auditLog } from '@/lib/hall'

const ENTITY: Record<string, string> = {
  colleges: 'college settings', halls: 'a hall', rooms: 'a room', memberships: 'a person’s role',
  students: 'a student', allotments: 'an allotment', invites: 'an invite',
}
const VERB: Record<string, string> = { insert: 'added', update: 'changed', delete: 'removed' }

/** One plain-language line: who did what, from the details the trigger stored. */
function describe(e: { action: string; entity: string; details: unknown }) {
  const d = (e.action === 'update' ? (e.details as { after: Record<string, unknown> }).after : e.details) as Record<string, unknown>
  const name = (d?.name ?? d?.number ?? d?.email ?? '') as string
  if (e.entity === 'allotments') return e.action === 'insert' ? 'allotted a room' : d?.end_date ? 'ended an allotment' : 'changed an allotment'
  return `${VERB[e.action] ?? e.action} ${ENTITY[e.entity] ?? e.entity}${name ? `: ${name}` : ''}`
}

export default async function Audit({ params }: PageProps<'/c/[cid]/audit'>) {
  const { cid } = await params
  const { has } = await loadCollege(cid)
  if (!has('admin', 'controlling_warden')) notFound()
  const entries = await asMe((db) => auditLog(db, cid, 200))

  return (
    <>
      <PageTitle label="Every change, newest first. Entries cannot be edited or deleted." light="Audit" bold="log" />
      <Panel>
        {entries.length ? (
          <table className="w-full text-left text-[15px]">
            <thead><tr className="mono-label"><th className="pb-2 font-normal">When</th><th className="pb-2 font-normal">Who</th><th className="pb-2 font-normal">What</th><th className="pb-2 font-normal">From</th></tr></thead>
            <tbody>
              {entries.map((e) => (
                <tr key={e.id} className="border-t border-[var(--rule)] align-top">
                  <td className="py-3 pr-4 font-mono text-xs tabular-nums text-[var(--muted-ink)]">{new Date(e.at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }) /* shortcut: India-first, add a college time zone setting when colleges abroad sign up */}</td>
                  <td className="py-3 pr-4">{e.actor ?? 'System'}</td>
                  <td className="py-3 pr-4">{describe(e)}</td>
                  <td className="py-3"><span className={`rounded-full px-2 py-0.5 text-xs ${e.via === 'agent' ? 'bg-[var(--accent-soft)] text-[var(--accent-ink)]' : 'bg-[var(--rule)]'}`}>{e.via === 'agent' ? 'AI agent' : e.via === 'web' ? 'Web' : 'System'}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <Empty>Nothing yet.</Empty>}
      </Panel>
    </>
  )
}
