import Link from 'next/link'
import { ActionForm, TextField } from '@/components/form'
import { PageTitle, Panel } from '@/components/shell'
import { TopBar } from '@/components/top-bar'
import { withUser } from '@/lib/db'
import { myColleges, ROLE_NAMES } from '@/lib/hall'
import { requireUser } from '@/lib/session'
import { createCollegeAction } from './actions'

export default async function Home() {
  const user = await requireUser()
  const colleges = await withUser(user.id, 'web', myColleges)

  return (
    <>
      <TopBar user={user} />
      <main className="mx-auto w-full max-w-6xl px-6 py-14">
        <PageTitle label={`Signed in as ${user.name}`} light="Your" bold="colleges">
          {colleges.length ? 'Open a college to continue.' : 'You are not part of a college yet. Open the invite link you were sent, or set up a new college below.'}
        </PageTitle>

        <div className="grid gap-6 md:grid-cols-[1.4fr_1fr]">
          <div className="grid content-start gap-3">
            {colleges.map((c) => (
              <Link key={c.id} href={`/c/${c.id}`} className="group flex items-center justify-between rounded-3xl border border-[var(--rule)] bg-[var(--surface)] p-6 hover:border-[var(--accent-ink)]">
                <div>
                  <div className="text-xl font-semibold tracking-tight">{c.name}</div>
                  <div className="mono-label mt-1">{c.roles.map((r) => ROLE_NAMES[r]).join(' · ')}</div>
                </div>
                <span className="text-[var(--muted-ink)] group-hover:text-[var(--accent-ink)]">Open →</span>
              </Link>
            ))}
          </div>
          <Panel title="Set up a new college">
            <p className="mb-4 text-sm text-[var(--muted-ink)]">You become its admin and choose its modules, halls and rules next.</p>
            <ActionForm action={createCollegeAction} submit="Create college">
              <TextField label="College name" name="name" required placeholder="e.g. Riverside Institute of Technology" />
            </ActionForm>
          </Panel>
        </div>
      </main>
    </>
  )
}
