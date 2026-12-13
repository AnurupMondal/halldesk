import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ActionForm, SelectField } from '@/components/form'
import { PrintButton } from '@/components/print-button'
import { Empty, PageTitle, Panel } from '@/components/shell'
import { listStaff } from '@/lib/accounts'
import { asMe, loadCollege } from '@/lib/college'
import { addDays, dayName } from '@/lib/meals'
import { monthStart, today } from '@/lib/money'
import { SHIFTS, weekOf, weekShifts } from '@/lib/roster'
import { setRosterAction } from '../../account-actions'

const NAME: Record<string, string> = Object.fromEntries(SHIFTS)

/** Weekly duty roster for hall staff; editable by those who run the hall, printable for the notice board. */
export default async function Roster({ params, searchParams }: PageProps<'/c/[cid]/staff/roster'>) {
  const { cid } = await params
  const sp = await searchParams
  const { on, isStaff, has, hallIds } = await loadCollege(cid)
  if (!on('payroll') || !isStaff) notFound()
  const asked = String(sp.week)
  const week = weekOf(/^(19|20)\d{2}-\d{2}-\d{2}$/.test(asked) && !Number.isNaN(Date.parse(`${asked}T00:00:00Z`)) ? asked : today())
  const days = Array.from({ length: 7 }, (_, i) => addDays(week, i))
  const { staff, shifts } = await asMe(async (db) => ({ staff: await listStaff(db, cid, monthStart(week)), shifts: await weekShifts(db, cid, week) }))
  const working = staff.filter((s) => !s.left_on || s.left_on >= week)
  const runs = (h: string) => has('admin') || (has('hall_warden', 'hall_clerk') && hallIds.includes(h))
  const canEdit = working.some((s) => runs(s.hall_id))
  const at = (sid: string, d: string) => shifts.find((x) => x.staff_id === sid && x.on_date === d)?.shift ?? ''
  const halls = [...new Set(working.map((s) => s.hall))]

  const grid = (hall: string) => (
    <div className="relative overflow-x-auto">
      <table className="w-max min-w-full text-left text-sm">
        <thead><tr className="mono-label"><th className="pb-2 pr-3 font-normal">Staff</th>{days.map((d) => <th key={d} className="pb-2 pr-2 font-normal">{dayName(d)}</th>)}</tr></thead>
        <tbody>
          {working.filter((s) => s.hall === hall).map((s) => (
            <tr key={s.id} className="border-t border-[var(--rule)] align-middle">
              <td className="py-2 pr-3"><b>{s.name}</b><span className="block text-[var(--muted-ink)]">{s.job}</span></td>
              {days.map((d) => (
                <td key={d} className="min-w-[8.5rem] py-2 pr-2">
                  {canEdit && runs(s.hall_id)
                    ? <SelectField label="" name={`shift:${s.id}:${d}`} defaultValue={at(s.id, d)} options={[{ value: '', label: 'Off' }, ...SHIFTS.map(([v, l]) => ({ value: v, label: l }))]} />
                    : (NAME[at(s.id, d)] ?? 'Off')}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )

  return (
    <>
      <PageTitle label="Staff and payroll" light="Duty" bold="roster">
        Who works which shift each day this week. Save the week, then print it for the notice board.
      </PageTitle>
      <div className="no-print mb-6 flex flex-wrap items-center gap-3 text-sm">
        <Link href={`?week=${addDays(week, -7)}`} className="text-[var(--accent-ink)]">← Previous week</Link>
        <span>Week of {dayName(week)}</span>
        <Link href={`?week=${addDays(week, 7)}`} className="text-[var(--accent-ink)]">Next week →</Link>
        <PrintButton />
      </div>
      {working.length ? (
        canEdit ? (
          <ActionForm action={setRosterAction.bind(null, cid, week)} submit="Save the week" className="grid grid-cols-[minmax(0,1fr)] gap-6">
            {halls.map((h) => <Panel key={h} title={h}>{grid(h)}</Panel>)}
          </ActionForm>
        ) : <div className="grid grid-cols-[minmax(0,1fr)] gap-6">{halls.map((h) => <Panel key={h} title={h}>{grid(h)}</Panel>)}</div>
      ) : <Empty>No staff yet. Add them on the Staff page.</Empty>}
    </>
  )
}
