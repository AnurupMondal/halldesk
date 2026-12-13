import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ActionForm, SelectField, TextField } from '@/components/form'
import { Empty, PageTitle, Panel } from '@/components/shell'
import { asMe, loadCollege } from '@/lib/college'
import { listHalls } from '@/lib/hall'
import { listElections } from '@/lib/life'
import { listMesses } from '@/lib/money'
import { createElectionAction } from '../../life-actions'
import { LifeTabs } from '../tabs'

const when = (d: Date) => new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })
const STATE = { upcoming: 'Opens soon', open: 'Voting open', closed: 'Results out' } as const

export default async function Elections({ params }: PageProps<'/c/[cid]/life/elections'>) {
  const { cid } = await params
  const { on, has, hallIds } = await loadCollege(cid)
  if (!on('hall_life')) notFound()
  const { elections, halls, messes } = await asMe(async (db) => ({ elections: await listElections(db, cid), halls: await listHalls(db, cid), messes: await listMesses(db, cid) }))
  const collegeWide = has('admin', 'controlling_warden')
  const scopes = [
    ...halls.filter((h) => collegeWide || (has('hall_warden') && hallIds.includes(h.id))).map((h) => ({ value: `hall:${h.id}`, label: `${h.name} council` })),
    ...(collegeWide ? messes.map((m) => ({ value: `mess:${m.id}`, label: `${m.name} committee` })) : []),
    ...(collegeWide ? [{ value: 'college', label: 'Whole college' }] : []),
  ]

  return (
    <>
      <PageTitle label="Hall life" light="Hall" bold="elections">
        Hall council and mess committee elections. Each student votes once per post; nobody, including the warden, can see whom anyone voted for. Results come out when voting closes.
      </PageTitle>
      <LifeTabs cid={cid} current="elections" />
      <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <Panel title="Elections">
          {elections.length ? elections.map((e) => (
            <Link key={e.id} href={`/c/${cid}/life/elections/${e.id}`} className="block border-t border-[var(--rule)] py-3 first:border-t-0 hover:bg-[var(--hover)]">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-medium">{e.title}</span>
                <span className={`mono-label ${e.state === 'open' ? 'text-[var(--accent-ink)]' : ''}`}>{STATE[e.state]}</span>
              </div>
              <div className="text-sm text-[var(--muted-ink)]">{e.scope} · {when(e.opens_at)} to {when(e.closes_at)}{e.can_vote ? ' · you can vote' : ''}</div>
            </Link>
          )) : <Empty>No elections yet.</Empty>}
        </Panel>
        {scopes.length > 0 && (
          <Panel title="Hold an election">
            <ActionForm action={createElectionAction.bind(null, cid)} submit="Create">
              <SelectField label="Voters" name="scope" defaultValue={scopes[0].value} options={scopes} />
              <TextField label="Title" name="title" required placeholder="e.g. Hall council 2026–27" />
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField label="Voting opens" name="opens_at" type="datetime-local" required />
                <TextField label="Voting closes" name="closes_at" type="datetime-local" required />
              </div>
              <p className="text-xs text-[var(--muted-ink)]">Add candidates next. They are fixed once voting opens.</p>
            </ActionForm>
          </Panel>
        )}
      </div>
    </>
  )
}
