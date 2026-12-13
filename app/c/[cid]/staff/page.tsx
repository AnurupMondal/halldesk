import Link from 'next/link'
import { notFound } from 'next/navigation'
import { GlassButton } from '@/components/liquid-glass'
import { MonthInput, num } from '@/components/filters'
import { ActionForm, SelectField, TextField } from '@/components/form'
import { Empty, PageTitle, Panel } from '@/components/shell'
import { leaveDays, listStaff } from '@/lib/accounts'
import { asMe, loadCollege } from '@/lib/college'
import { listHalls } from '@/lib/hall'
import { monthName, monthStart, rupees, today } from '@/lib/money'
import { addStaffAction, staffLeaveAction, updateStaffAction } from '../account-actions'

const dayLabel = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })

export default async function StaffPage({ params, searchParams }: PageProps<'/c/[cid]/staff'>) {
  const { cid } = await params
  const sp = await searchParams
  const { on, isStaff, has, hallIds } = await loadCollege(cid)
  if (!on('payroll') || !isStaff) notFound()
  const month = monthStart(typeof sp.month === 'string' ? sp.month : undefined)
  const { staff, leave, halls } = await asMe(async (db) => ({
    staff: await listStaff(db, cid, month), leave: await leaveDays(db, cid, month), halls: await listHalls(db, cid),
  }))
  const collegeWide = has('admin')
  const runs = (h: string) => collegeWide || (has('hall_warden', 'hall_clerk') && hallIds.includes(h))
  const myHalls = halls.filter((h) => runs(h.id))
  const monthEnd = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10)

  return (
    <>
      <PageTitle label="Staff and payroll" light="Hall" bold="staff">
        Attendants, cooks and guards on a daily wage. Mark the days each person was on leave; the payroll pays the days in the month less those days.
        {' '}<Link href={`/c/${cid}/staff/roster`} className="text-[var(--accent-ink)]">Weekly duty roster →</Link>
      </PageTitle>
      <form className="mb-8 flex flex-wrap items-center gap-3">
        <MonthInput value={month} />
        <GlassButton type="submit" size="lg">Show</GlassButton>
      </form>

      <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
        <Panel title={`Staff · leave in ${monthName(month)}`}>
          {staff.length ? (
            <table className="w-full text-left text-[15px]">
              <thead><tr className="mono-label"><th className="pb-2 font-normal">Name</th><th className="pb-2 font-normal">Hall</th><th className={`${num} pb-2 font-normal`}>Per day</th><th className={`${num} pb-2 font-normal`}>Leave</th></tr></thead>
              <tbody>
                {staff.map((s) => (
                  <tr key={s.id} className="border-t border-[var(--rule)] align-top">
                    <td className="py-2.5">
                      <details>
                        <summary className="cursor-pointer"><span className="font-medium">{s.name}</span> <span className="text-[var(--muted-ink)]">· {s.job}{s.left_on ? ` · left ${dayLabel(s.left_on)}` : ''}</span></summary>
                        {runs(s.hall_id) ? (
                          <div className="mt-3 grid gap-4 pb-2">
                            <ActionForm action={updateStaffAction.bind(null, cid, s.id)} submit="Save" tone="plain" className="grid gap-3 sm:grid-cols-3">
                              <TextField label="Job" name="job" defaultValue={s.job} required />
                              <TextField label="Daily pay (₹)" name="daily_pay" inputMode="decimal" defaultValue={String(s.daily_pay)} required />
                              <TextField label="Left on" name="left_on" type="date" defaultValue={s.left_on ?? ''} />
                            </ActionForm>
                            <ActionForm action={staffLeaveAction.bind(null, cid, s.id, true)} submit="Mark leave" tone="plain" className="flex flex-wrap items-end gap-3">
                              <TextField label="Day on leave" name="day" type="date" required min={month} max={monthEnd} className="w-48" />
                            </ActionForm>
                            {(leave[s.id] ?? []).map((d) => (
                              <ActionForm key={d} action={staffLeaveAction.bind(null, cid, s.id, false)} submit={`Remove leave on ${dayLabel(d)}`} tone="plain" className="flex">
                                <input type="hidden" name="day" value={d} />
                              </ActionForm>
                            ))}
                          </div>
                        ) : <p className="mt-2 text-sm text-[var(--muted-ink)]">Only this hall’s office can change this record.</p>}
                      </details>
                    </td>
                    <td className="py-2.5">{s.hall}</td>
                    <td className={`${num} py-2.5`}>{rupees(s.daily_pay)}</td>
                    <td className={`${num} py-2.5`}>{s.leave_this_month || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <Empty>No staff yet.</Empty>}
        </Panel>

        {myHalls.length > 0 && (
          <Panel title="Add a staff member">
            <ActionForm action={addStaffAction.bind(null, cid)} submit="Add">
              <SelectField label="Hall" name="hall_id" defaultValue={myHalls[0].id} options={myHalls.map((h) => ({ value: h.id, label: h.name }))} />
              <TextField label="Name" name="name" required />
              <TextField label="Job" name="job" required placeholder="e.g. Attendant" />
              <TextField label="Daily pay (₹)" name="daily_pay" inputMode="decimal" required />
              <TextField label="Joined on" name="joined_on" type="date" defaultValue={today()} max={today()} />
            </ActionForm>
          </Panel>
        )}
      </div>
    </>
  )
}
