import Link from 'next/link'
import { loadCollege } from '@/lib/college'

export async function LifeTabs({ cid, current }: { cid: string; current: string }) {
  const { isStaff, has } = await loadCollege(cid)
  const tabs = [['', 'Notices and events'], ['lost', 'Lost and found'], ['elections', 'Elections'],
    ...(isStaff || has('student') ? [['visitors', 'Visitors'], ['guests', 'Guest rooms'], ['facilities', 'Facilities'], ['parcels', 'Parcels']] : [])]
  return (
    <nav className="no-print mb-8 flex flex-wrap gap-2" aria-label="Hall life sections">
      {tabs.map(([key, name]) => (
        <Link key={key} href={`/c/${cid}/life${key ? `/${key}` : ''}`} aria-current={key === current ? 'page' : undefined}
          className={`rounded-full border px-4 py-2 text-sm ${key === current ? 'border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)]' : 'border-[var(--rule)] bg-[var(--field)] text-[var(--muted-ink)]'}`}>
          {name}
        </Link>
      ))}
    </nav>
  )
}
