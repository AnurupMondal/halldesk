import Link from 'next/link'
import { asMe, loadCollege } from '@/lib/college'
import { listMesses } from '@/lib/money'

/** The messes this person can work with, and the one chosen with ?mess=. */
export async function pickMess(cid: string, asked: string | string[] | undefined, staffToo = true) {
  const { has, messIds, hallIds } = await loadCollege(cid)
  const all = await asMe((db) => listMesses(db, cid))
  const messes = has('admin', 'controlling_warden') ? all
    : all.filter((m) => messIds.includes(m.id) || (staffToo && m.hall_ids.some((h) => hallIds.includes(h))))
  const mess = messes.find((m) => m.id === asked) ?? messes[0]
  return { messes, mess, canEdit: !!mess && (has('admin') || messIds.includes(mess.id)) }
}

const TABS = [['headcount', 'Headcount'], ['menu', 'Menu'], ['scan', 'Counter'], ['extras', 'Extras'], ['stock', 'Store'], ['scorecard', 'Scorecard'], ['tenders', 'Tenders'], ['', 'Monthly bill']] as const

export async function MessTabs({ cid, messId, current }: { cid: string; messId?: string; current: string }) {
  const { has, on } = await loadCollege(cid)
  const q = messId ? `?mess=${messId}` : ''
  const tabs = TABS.filter(([key]) => (key !== '' || has('admin', 'controlling_warden', 'mess_manager')) && (key !== 'scorecard' || on('scorecard')) && (key !== 'tenders' || has('admin', 'controlling_warden')))
  return (
    <nav className="no-print mb-8 flex flex-wrap gap-2" aria-label="Mess sections">
      {tabs.map(([key, name]) => (
        <Link key={key} href={`/c/${cid}/mess${key ? `/${key}` : ''}${q}`} aria-current={key === current ? 'page' : undefined}
          className={`rounded-full border px-4 py-2 text-sm ${key === current ? 'border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)]' : 'border-[var(--rule)] bg-[var(--field)] text-[var(--muted-ink)]'}`}>
          {name}
        </Link>
      ))}
    </nav>
  )
}
