import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ActionForm, SelectField, TextField } from '@/components/form'
import { PrintButton } from '@/components/print-button'
import { Empty, PageTitle, Panel, Stat } from '@/components/shell'
import { asMe, isUuid, loadCollege } from '@/lib/college'
import { listStudents } from '@/lib/hall'
import { getElection } from '@/lib/life'
import { listMesses } from '@/lib/money'
import { addCandidateAction, voteAction } from '../../../life-actions'

const when = (d: Date) => new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })

export default async function ElectionPage({ params }: PageProps<'/c/[cid]/life/elections/[id]'>) {
  const { cid, id } = await params
  if (!isUuid(id)) notFound()
  const { college, on } = await loadCollege(cid)
  if (!on('hall_life')) notFound()
  const e = await asMe((db) => getElection(db, id))
  if (!e || e.college_id !== cid) notFound()
  const voters = e.can_run && e.state === 'upcoming' ? await asMe(async (db) => {
    const all = await listStudents(db, cid)
    if (e.hall_id) return all.filter((s) => s.hall_id === e.hall_id)
    if (e.mess_id) { const m = (await listMesses(db, cid)).find((x) => x.id === e.mess_id); return all.filter((s) => s.hall_id && m?.hall_ids.includes(s.hall_id)) }
    return all.filter((s) => s.hall_id)
  }) : []
  const posts = Object.entries(Object.groupBy(e.candidates, (k) => k.post))

  return (
    <>
      <div className="no-print mb-6 flex items-center justify-between">
        <Link href={`/c/${cid}/life/elections`} className="text-sm text-[var(--muted-ink)]">← Elections</Link>
        {e.state === 'closed' && <PrintButton />}
      </div>
      <p className="mono-label mb-2 hidden print:block">{college.name} · Election result</p>
      <PageTitle label={`${e.scope} · ${when(e.opens_at)} to ${when(e.closes_at)}`} bold={e.title} />
      <div className="mb-6 grid grid-cols-2 gap-4 md:grid-cols-3">
        <Stat label="Voters" value={String(e.turnout.voters)} />
        <Stat label="Voted" value={String(e.turnout.voted)} note={e.turnout.voters ? `${Math.round((e.turnout.voted / e.turnout.voters) * 100)}% turnout` : undefined} />
        <Stat label="Status" value={e.state === 'upcoming' ? 'Not open' : e.state === 'open' ? 'Open' : 'Closed'} />
      </div>

      <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr] print:block">
        <div className="grid content-start gap-6">
          {posts.length ? posts.map(([post, list = []]) => {
            const done = e.voted.includes(post)
            const top = e.state === 'closed' ? Math.max(...list.map((k) => k.votes ?? 0)) : null
            return (
              <Panel key={post} title={post}>
                {[...list].sort((a, b) => (b.votes ?? 0) - (a.votes ?? 0)).map((k) => (
                  <div key={k.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--rule)] py-3 first:border-t-0">
                    <div>
                      <span className="font-medium">{k.name}</span>{top !== null && top > 0 && k.votes === top && <span className="mono-label ml-2 text-[var(--accent-ink)]">Elected</span>}
                      {k.statement && <p className="text-sm text-[var(--muted-ink)]">{k.statement}</p>}
                    </div>
                    {e.state === 'closed' ? <span className="tabular-nums">{k.votes} vote{k.votes === 1 ? '' : 's'}</span>
                      : e.state === 'open' && e.can_vote && !done ? <ActionForm action={voteAction.bind(null, cid, k.id)} submit={`Vote for ${k.name}`} className="flex" /> : null}
                  </div>
                ))}
                {e.state === 'open' && done && <p className="mt-2 text-sm text-[var(--muted-ink)]">You have voted for this post.</p>}
              </Panel>
            )
          }) : <Panel><Empty>No candidates yet.</Empty></Panel>}
          {e.state === 'open' && !e.can_vote && <p className="text-sm text-[var(--muted-ink)]">You are not a voter in this election.</p>}
        </div>
        {e.can_run && e.state === 'upcoming' && (
          <Panel title="Add a candidate" className="no-print">
            {voters.length ? (
              <ActionForm action={addCandidateAction.bind(null, cid, e.id)} submit="Add candidate">
                <TextField label="Post" name="post" required placeholder="e.g. General secretary" list="posts" />
                <datalist id="posts">{posts.map(([p]) => <option key={p} value={p} />)}</datalist>
                <SelectField label="Student" name="student_id" defaultValue={voters[0].id} options={voters.map((s) => ({ value: s.id, label: `${s.name}${s.room ? `, ${s.hall} ${s.room}` : ''}` }))} />
                <TextField label="Statement (optional)" name="statement" maxLength={200} />
              </ActionForm>
            ) : <Empty>No students live in the halls voting.</Empty>}
          </Panel>
        )}
      </div>
    </>
  )
}
