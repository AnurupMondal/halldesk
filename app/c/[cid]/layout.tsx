import { NavLink, TopBar } from '@/components/top-bar'
import { loadCollege } from '@/lib/college'

export default async function CollegeLayout({ children, params }: LayoutProps<'/c/[cid]'>) {
  const { cid } = await params
  const { user, college, has, isStaff } = await loadCollege(cid)
  const base = `/c/${cid}`

  return (
    <>
      <TopBar user={user}>
        <span className="mr-2 hidden font-medium lg:block">{college.name}</span>
        <NavLink href={base}>Overview</NavLink>
        {isStaff && <NavLink href={`${base}/students`}>Students</NavLink>}
        {isStaff && <NavLink href={`${base}/occupancy`}>Occupancy</NavLink>}
        {has('admin', 'controlling_warden') && <NavLink href={`${base}/audit`}>Audit log</NavLink>}
        {has('admin') && <NavLink href={`${base}/settings`}>Settings</NavLink>}
      </TopBar>
      <main className="mx-auto w-full max-w-6xl px-6 py-12">{children}</main>
    </>
  )
}
