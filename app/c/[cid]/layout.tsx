import { NavLink, TopBar } from '@/components/top-bar'
import { loadCollege } from '@/lib/college'

export default async function CollegeLayout({ children, params }: LayoutProps<'/c/[cid]'>) {
  const { cid } = await params
  const { user, college, has, isStaff, on } = await loadCollege(cid)
  const base = `/c/${cid}`

  return (
    <>
      <TopBar user={user}>
        <span className="mr-2 hidden max-w-44 truncate font-medium xl:block" title={college.name}>{college.name}</span>
        <NavLink href={base}>Overview</NavLink>
        {isStaff && <NavLink href={`${base}/students`}>Students</NavLink>}
        {isStaff && <NavLink href={`${base}/occupancy`}>Occupancy</NavLink>}
        {on('charges') && isStaff && <NavLink href={`${base}/dues`}>Dues</NavLink>}
        {on('mess') && has('admin', 'controlling_warden', 'mess_manager') && <NavLink href={`${base}/mess`}>Mess bill</NavLink>}
        {on('payouts') && has('admin', 'controlling_warden', 'hall_warden', 'hall_clerk', 'mess_manager') && <NavLink href={`${base}/payouts`}>Payouts</NavLink>}
        {has('admin', 'controlling_warden') && <NavLink href={`${base}/audit`}>Audit log</NavLink>}
        {has('admin') && <NavLink href={`${base}/settings`}>Settings</NavLink>}
      </TopBar>
      <main className="mx-auto w-full max-w-6xl px-6 py-12 print:max-w-none print:p-0">{children}</main>
    </>
  )
}
