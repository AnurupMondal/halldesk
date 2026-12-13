import Link from 'next/link'
import { notFound } from 'next/navigation'
import { GlassButton } from '@/components/liquid-glass'
import { FilterSelect, MonthInput, num } from '@/components/filters'
import { ActionForm, TextField } from '@/components/form'
import { Empty, PageTitle, Panel } from '@/components/shell'
import { asMe, loadCollege } from '@/lib/college'
import { listMessBills, listMesses, messPreview, monthName, monthStart, rupees } from '@/lib/money'
import { finaliseMessBillAction, reopenMessBillAction } from '../money-actions'
import { MessTabs } from './pick'

const cell = 'h-10 w-full rounded-xl border border-[var(--rule)] bg-[var(--field)] px-3 text-[15px] outline-none focus:border-[var(--accent-ink)]'

export default async function MessBill({ params, searchParams }: PageProps<'/c/[cid]/mess'>) {
  const { cid } = await params
  const sp = await searchParams
  const { has, messIds, on } = await loadCollege(cid)
  if (!on('mess') || !has('admin', 'controlling_warden', 'mess_manager')) notFound()
  const thisMonth = monthStart()
  const month = monthStart(typeof sp.month === 'string' ? sp.month : undefined)

  const { messes, data } = await asMe(async (db) => {
    const all = await listMesses(db, cid)
    const messes = has('admin', 'controlling_warden') ? all : all.filter((m) => messIds.includes(m.id))
    const messId = typeof sp.mess === 'string' && messes.some((m) => m.id === sp.mess) ? sp.mess : messes[0]?.id
    if (!messId) return { messes, data: null }
    const bills = await listMessBills(db, cid, messId)
    const bill = bills.find((b) => b.month === month && !b.reopened_at)
    return { messes, data: { messId, bills, bill, lines: bill || month > thisMonth ? [] : await messPreview(db, messId, month) } }
  })
  if (!data) return <><PageTitle bold="Mess bill" /><Empty>{has('admin') ? 'Add a mess under Settings → Halls and rooms, and choose it for each hall.' : 'No mess is assigned to you yet.'}</Empty></>

  const { messId, bills, bill, lines } = data
  const mess = messes.find((m) => m.id === messId)!
  const canFinalise = has('admin') || messIds.includes(messId)

  const table = (
    <table className="w-full text-left text-[15px]">
                  <thead><tr className="mono-label"><th className="pb-2 font-normal">Student</th><th className={`pb-2 font-normal ${num}`}>Days</th><th className="w-36 pb-2 font-normal">Amount (₹)</th><th className="pb-2 font-normal">Reason, if changed</th></tr></thead>
                  <tbody>
                    {lines.map((l) => (
                      <tr key={l.student_id} className="border-t border-[var(--rule)] align-middle">
                        <td className="py-2 pr-3">{l.name}<div className="text-xs text-[var(--muted-ink)]">{l.hall}</div></td>
                        <td className={`${num} pr-3`}>{l.days}{l.rebate_days > 0 && <div className="text-xs text-[var(--muted-ink)]">{l.rebate_days} on leave</div>}{l.extras !== 0 && <div className="text-xs text-[var(--muted-ink)]">+{rupees(l.extras)} extras</div>}</td>
                        <td className="py-2 pr-3">
                          <input type="hidden" name="student" value={l.student_id} />
                          <input name={`amount_${l.student_id}`} type="number" min={0} step="0.01" defaultValue={l.amount} aria-label={`Mess charge for ${l.name}`} className={`${cell} text-right tabular-nums`} disabled={!canFinalise} />
                        </td>
                        <td className="py-2"><input name={`reason_${l.student_id}`} aria-label={`Reason for ${l.name}`} className={cell} disabled={!canFinalise} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
  )

  return (
    <>
      <PageTitle label={`${mess.name} · serves ${mess.halls.join(', ') || 'no hall yet'}`} light="Monthly" bold="mess bill">
        Each resident starts at {rupees(mess.monthly_rate)} a month, by the day for part months, less any leave rebate. Change any figure with a reason, then post the bill to dues.
      </PageTitle>
      <MessTabs cid={cid} messId={messId} current="" />

      <form className="mb-8 flex flex-wrap items-center gap-3">
        {messes.length > 1 && <FilterSelect name="mess" label="Mess" value={messId} options={messes.map((m) => ({ value: m.id, label: m.name }))} />}
        <MonthInput value={month} max={thisMonth} />
        <GlassButton type="submit" size="lg">Show</GlassButton>
      </form>

      <div className="grid gap-6 lg:grid-cols-[3fr_1fr]">
        <Panel title={monthName(month)}>
          {bill ? (
            <>
              <p className="mb-4 text-[15px]">Posted on {new Date(bill.finalised_at).toLocaleDateString('en-IN', { dateStyle: 'medium' })}: {rupees(bill.total)} in mess charges.</p>
              {has('controlling_warden') && (
                <details className="rounded-2xl border border-[var(--rule)] p-4">
                  <summary className="cursor-pointer text-sm font-medium">Reopen this mess bill</summary>
                  <ActionForm action={reopenMessBillAction.bind(null, cid, bill.id)} submit="Reopen" tone="danger" className="mt-3 grid gap-4">
                    <TextField label="Reason" name="reason" required />
                  </ActionForm>
                </details>
              )}
            </>
          ) : month > thisMonth ? <Empty>This month has not started yet.</Empty> : lines.length ? (
            canFinalise
              ? <ActionForm action={finaliseMessBillAction.bind(null, cid, messId, month)} submit={`Post ${monthName(month)} mess bill`}>{table}</ActionForm>
              : <>{table}<p className="mt-4 text-sm text-[var(--muted-ink)]">The mess manager posts this bill.</p></>
          ) : <Empty>Nobody ate at {mess.name} during {monthName(month)}.</Empty>}
        </Panel>

        <Panel title="Past bills">
          {bills.length ? bills.map((b) => (
            <div key={b.id} className="flex items-baseline justify-between gap-3 border-t border-[var(--rule)] py-2.5 text-[15px] first:border-t-0">
              <Link href={`?mess=${messId}&month=${b.month.slice(0, 7)}`} className="hover:text-[var(--accent-ink)]">{monthName(b.month)}</Link>
              <span className={b.reopened_at ? 'text-[var(--muted-ink)] line-through' : 'tabular-nums'} title={b.reopen_reason ?? undefined}>{rupees(b.total)}</span>
            </div>
          )) : <Empty>No bills yet.</Empty>}
        </Panel>
      </div>
    </>
  )
}
