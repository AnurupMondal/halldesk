import Link from 'next/link'
import { redirect } from 'next/navigation'
import { GlassButton } from '@/components/liquid-glass'
import { Empty, Fact, PageTitle, Panel, Stat } from '@/components/shell'
import { asMe, loadCollege } from '@/lib/college'
import { listStudents, occupancy, ROLE_NAMES } from '@/lib/hall'
import { MODULES } from '@/lib/modules'

export default async function Overview({ params }: PageProps<'/c/[cid]'>) {
  const { cid } = await params
  const { college, roles, has, isStaff, canAdmit, hallIds, user } = await loadCollege(cid)
  if (has('admin') && !college.setup_done) redirect(`/c/${cid}/settings`)

  if (!isStaff) {
    const [me] = await asMe((db) => listStudents(db, cid))
    return (
      <>
        <PageTitle label={college.name} light="Hello," bold={`${user.name.split(' ')[0]}.`} />
        <Panel title="Your room" className="max-w-xl">
          {me?.room ? (
            <>
              <Fact label="Hall">{me.hall}</Fact>
              <Fact label="Room">{me.room}</Fact>
              <div className="mt-4"><GlassButton asChild size="md"><Link href={`/c/${cid}/students/${me.id}/letter`}>Allotment letter</Link></GlassButton></div>
            </>
          ) : <Empty>You have not been allotted a room yet. The hall office will do this.</Empty>}
        </Panel>
      </>
    )
  }

  const o = await asMe((db) => occupancy(db, cid))
  const myHalls = hallIds.length ? o.halls.filter((h) => hallIds.includes(h.id)) : o.halls
  const scope = hallIds.length ? myHalls.reduce((t, h) => ({ beds: t.beds + h.beds, occupied: t.occupied + h.occupied, vacant: t.vacant + h.vacant }), { beds: 0, occupied: 0, vacant: 0 }) : o.total
  const unallotted = await asMe((db) => listStudents(db, cid, { unallotted: true }))
  const upcoming = MODULES.filter((m) => !m.ready && college.modules.includes(m.key))

  return (
    <>
      <PageTitle label={roles.map((r) => ROLE_NAMES[r.role]).join(' · ')} light="Today at" bold={college.name} />
      <div className="mb-8 grid gap-4 sm:grid-cols-3">
        <Stat label="Beds" value={scope.beds} note={hallIds.length ? myHalls.map((h) => h.name).join(', ') : `${o.halls.length} halls`} />
        <Stat label="Occupied" value={scope.occupied} note={scope.beds ? `${Math.round((scope.occupied / scope.beds) * 100)}% full` : undefined} />
        <Stat label="Vacant" value={scope.vacant} />
      </div>
      <div className="grid gap-6 md:grid-cols-[1.4fr_1fr]">
        <Panel title="Waiting for a room">
          {unallotted.length ? (
            <ul>
              {unallotted.slice(0, 8).map((s) => (
                <li key={s.id} className="flex items-center justify-between border-t border-[var(--rule)] py-3">
                  <span>{s.name}</span>
                  <Link className="text-sm text-[var(--accent-ink)]" href={`/c/${cid}/students/${s.id}`}>Allot →</Link>
                </li>
              ))}
            </ul>
          ) : <Empty>Every admitted student has a room.</Empty>}
          {canAdmit && <div className="mt-4"><GlassButton asChild size="lg" material="tinted" className="bg-[var(--accent-ink)] text-white"><Link href={`/c/${cid}/students/new`}>Admit a student</Link></GlassButton></div>}
        </Panel>
        <Panel title="Switched on">
          {college.modules.map((k) => MODULES.find((m) => m.key === k)!).map((m) => (
            <Fact key={m.key} label={m.name}>{m.ready ? 'Live' : 'Coming'}</Fact>
          ))}
          {upcoming.length > 0 && <p className="mt-3 text-xs text-[var(--muted-ink)]">Modules marked Coming arrive in later updates; nothing is charged for them until then.</p>}
        </Panel>
      </div>
    </>
  )
}
