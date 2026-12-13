import type { Metadata } from 'next'
import { Empty, Fact, PageTitle, Panel, Wordmark } from '@/components/shell'
import { asSystem } from '@/lib/db'
import { dayName } from '@/lib/meals'
import { rupees } from '@/lib/money'
import { parentView } from '@/lib/parent'

export const metadata: Metadata = { title: 'HallDesk · for parents', robots: { index: false, follow: false } }

const day = (d: string) => dayName(d.slice(0, 10))
const LEAVE = { approved: 'Approved', pending: 'Waiting for the warden', awaiting_parent: 'Waiting for a parent' } as Record<string, string>

// A parent opens this from a link their ward or the hall office sent. No account: the link is the key.
export default async function ParentViewPage({ params }: PageProps<'/parent/view/[token]'>) {
  const { token } = await params
  const v = /^[0-9a-f]{64}$/.test(token) ? await asSystem((c) => parentView(c, token)) : null

  return (
    <main className="mx-auto grid min-h-dvh max-w-2xl content-start gap-8 px-6 py-12">
      <Wordmark />
      {!v ? (
        <PageTitle bold="This link has ended.">It was withdrawn or is more than 30 days old. Ask your ward or the hall office for a new one.</PageTitle>
      ) : (
        <>
          <PageTitle label={v.college} light="How" bold={`${v.student.split(' ')[0]} is doing.`}>
            Shared with you by {v.student.split(' ')[0]} or the hall office. This page works until {day(v.expires_at)}.
          </PageTitle>
          <div className="grid gap-6 sm:grid-cols-2">
            <Panel title="Room">
              {v.room ? <><Fact label="Hall">{v.room.hall}</Fact><Fact label="Room">{v.room.room}</Fact><Fact label="Since">{day(v.room.since)}</Fact></> : <Empty>No room at present.</Empty>}
            </Panel>
            <Panel title="Hall and mess dues">
              <div className="text-3xl font-semibold tabular-nums">{rupees(v.due)}</div>
              <p className="mt-1 text-sm text-[var(--muted-ink)]">{v.due > 0 ? 'Payable at the hall office by cash, cheque or bank transfer.' : 'Nothing owed.'}</p>
            </Panel>
            <Panel title="Leave, last 90 days">
              {v.leaves.length ? v.leaves.map((l, i) => (
                <div key={i} className="border-t border-[var(--rule)] py-2.5 text-[15px] first:border-t-0">
                  {day(l.from)} to {day(l.to)} <span className="mono-label ml-1">{LEAVE[l.status] ?? l.status}</span>
                  {l.out && <div className="text-xs text-[var(--muted-ink)]">Left {day(l.out)}{l.in ? `, back ${day(l.in)}` : ', not back yet'}</div>}
                </div>
              )) : <Empty>No leave.</Empty>}
            </Panel>
            <Panel title="Nights absent without leave, last 30">
              {v.absences.length ? <><div className="text-3xl font-semibold tabular-nums">{v.absences.length}</div><p className="mt-1 text-sm text-[var(--muted-ink)]">{v.absences.map(day).join(', ')}</p></> : <Empty>None. Present at every roll call, or on approved leave.</Empty>}
            </Panel>
            <Panel title="Came in after the gate closed, last 30 days">
              {v.late?.length ? <><div className="text-3xl font-semibold tabular-nums">{v.late.length}</div><p className="mt-1 text-sm text-[var(--muted-ink)]">{v.late.map((t) => new Date(t).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })).join(', ')}</p></> : <Empty>Never.</Empty>}
            </Panel>
          </div>
        </>
      )}
    </main>
  )
}
