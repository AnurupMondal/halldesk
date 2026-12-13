import { NavLink, TopBar } from '@/components/top-bar'
import { asMe, loadCollege } from '@/lib/college'
import { unreadUpdates } from '@/lib/updates'

export default async function CollegeLayout({ children, params }: LayoutProps<'/c/[cid]'>) {
  const { cid } = await params
  const { user, college, has, isStaff, on } = await loadCollege(cid)
  const base = `/c/${cid}`
  const unread = has('student') ? await asMe((db) => unreadUpdates(db, cid)) : 0

  return (
    <>
      <TopBar user={user} title={college.name}>
        <NavLink href={base}>Overview</NavLink>
        {has('student') && <NavLink href={`${base}/updates`}>{unread ? `Updates (${unread})` : 'Updates'}</NavLink>}
        {isStaff && <NavLink href={`${base}/students`}>Students</NavLink>}
        {isStaff && <NavLink href={`${base}/occupancy`}>Occupancy</NavLink>}
        {on('charges') && isStaff && <NavLink href={`${base}/dues`}>Dues</NavLink>}
        {on('mess') && has('student') && !isStaff && <NavLink href={`${base}/meals`}>Meals</NavLink>}
        {on('leave') && (isStaff || has('student')) && <NavLink href={`${base}/leave`}>Leave</NavLink>}
        {on('leave') && has('admin', 'controlling_warden', 'hall_warden', 'hall_clerk') && <NavLink href={`${base}/roll`}>Roll call</NavLink>}
        {on('mess') && (isStaff || has('mess_manager')) && <NavLink href={`${base}/mess/headcount`}>Mess</NavLink>}
        {on('complaints') && <NavLink href={`${base}/complaints`}>Complaints</NavLink>}
        {on('hall_life') && <NavLink href={`${base}/life`}>Hall life</NavLink>}
        {on('payouts') && has('admin', 'controlling_warden', 'hall_warden', 'hall_clerk', 'mess_manager') && <NavLink href={`${base}/payouts`}>Payouts</NavLink>}
        {on('payroll') && isStaff && <NavLink href={`${base}/payroll`}>Payroll</NavLink>}
        {on('grants') && isStaff && <NavLink href={`${base}/accounts`}>Grants</NavLink>}
        {on('reports') && isStaff && <NavLink href={`${base}/reports`}>Reports</NavLink>}
        {has('admin', 'controlling_warden') && <NavLink href={`${base}/audit`}>Audit log</NavLink>}
        {has('admin') && <NavLink href={`${base}/settings`}>Settings</NavLink>}
      </TopBar>
      <main className="mx-auto w-full max-w-6xl px-6 py-12 print:max-w-none print:p-0">{children}</main>
    </>
  )
}
