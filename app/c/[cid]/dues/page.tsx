import Link from 'next/link'
import { notFound } from 'next/navigation'
import { GlassButton } from '@/components/liquid-glass'
import { FilterSelect, MonthInput, num } from '@/components/filters'
import { ActionForm, TextField } from '@/components/form'
import { Empty, PageTitle, Panel, Stat } from '@/components/shell'
import { asMe, loadCollege } from '@/lib/college'
import { listHalls } from '@/lib/hall'
import { billPreview, hallDues, listBillRuns, monthName, monthStart, rupees } from '@/lib/money'
import { finaliseBillAction, reopenBillAction } from '../money-actions'

export default async function Dues({ params, searchParams }: PageProps<'/c/[cid]/dues'>) {
  const { cid } = await params
  const sp = await searchParams
  const { isStaff, has, hallIds, on } = await loadCollege(cid)
  if (!on('charges') || !isStaff) notFound()
  const thisMonth = monthStart()
  const month = monthStart(typeof sp.month === 'string' ? sp.month : undefined)

  const { halls, data } = await asMe(async (db) => {
    const all = await listHalls(db, cid)
    const halls = hallIds.length ? all.filter((h) => hallIds.includes(h.id)) : all
    const hallId = typeof sp.hall === 'string' && halls.some((h) => h.id === sp.hall) ? sp.hall : halls[0]?.id
    if (!hallId) return { halls, data: null }
    const runs = await listBillRuns(db, cid, hallId)
    const run = runs.find((r) => r.month === month && !r.reopened_at)
    return {
      halls,
      data: { hallId, runs, run, preview: run || month > thisMonth ? [] : await billPreview(db, hallId, month), balances: await hallDues(db, cid, hallId) },
    }
  })
  if (!data) return <><PageTitle bold="Dues" /><Empty>Add a hall in Settings first.</Empty></>

  const { hallId, runs, run, preview, balances } = data
  const hallName = halls.find((h) => h.id === hallId)?.name
  const canRun = has('admin') || (has('hall_clerk') && hallIds.includes(hallId))
  const totalDue = balances.reduce((t, b) => t + Math.max(b.due, 0), 0)
  const previewTotal = preview.reduce((t, l) => t + l.rent + l.amenity, 0)

  return (
    <>
      <PageTitle label={hallName} light="Dues and" bold="bill runs">
        Run each month’s bill once. Rent and amenity are charged by the day for students who arrived or left during the month.
      </PageTitle>

      <form className="mb-8 flex flex-wrap items-center gap-3">
        <FilterSelect name="hall" label="Hall" value={hallId} options={halls.map((h) => ({ value: h.id, label: h.name }))} />
        <MonthInput value={month} max={thisMonth} />
        <GlassButton type="submit" size="lg">Show</GlassButton>
        <GlassButton asChild size="lg"><Link href={`/c/${cid}/receipts?hall=${hallId}`}>Receipt register</Link></GlassButton>
      </form>

      <div className="mb-8 grid gap-4 sm:grid-cols-3">
        <Stat label="Owed by residents" value={rupees(totalDue)} />
        <Stat label="Residents owing" value={balances.filter((b) => b.due > 0).length} note={`of ${balances.length}`} />
        <Stat label={`${monthName(month)} bill`} value={run ? rupees(run.total) : 'Not run'} />
      </div>

      <div className="grid gap-6 lg:grid-cols-[3fr_2fr]">
        <Panel title={`Bill for ${monthName(month)}`}>
          {run ? (
            <>
              <p className="mb-4 text-[15px]">Posted on {new Date(run.finalised_at).toLocaleDateString('en-IN', { dateStyle: 'medium' })}: {rupees(run.total)} in rent and amenity charges.</p>
              {has('controlling_warden') && (
                <details className="rounded-2xl border border-[var(--rule)] p-4">
                  <summary className="cursor-pointer text-sm font-medium">Reopen this bill run</summary>
                  <p className="my-3 text-sm text-[var(--muted-ink)]">Every charge in it is reversed and logged. Payments already made stay on the students’ accounts.</p>
                  <ActionForm action={reopenBillAction.bind(null, cid, run.id)} submit="Reopen" tone="danger">
                    <TextField label="Reason" name="reason" required placeholder="e.g. Twin rent was entered wrongly" />
                  </ActionForm>
                </details>
              )}
            </>
          ) : month > thisMonth ? <Empty>This month has not started yet.</Empty> : preview.length ? (
            <>
              <table className="mb-6 w-full text-left text-[15px]">
                <thead><tr className="mono-label"><th className="pb-2 font-normal">Student</th><th className={`pb-2 font-normal ${num}`}>Days</th><th className={`pb-2 font-normal ${num}`}>Rent</th><th className={`pb-2 font-normal ${num}`}>Amenity</th></tr></thead>
                <tbody>
                  {preview.map((l) => (
                    <tr key={l.student_id} className="border-t border-[var(--rule)]">
                      <td className="py-2.5">{l.name}</td><td className={num}>{l.days}</td><td className={num}>{rupees(l.rent)}</td><td className={num}>{rupees(l.amenity)}</td>
                    </tr>
                  ))}
                  <tr className="border-t border-[var(--ink)] font-semibold"><td className="py-2.5">Total</td><td /><td colSpan={2} className={num}>{rupees(previewTotal)}</td></tr>
                </tbody>
              </table>
              {canRun
                ? <ActionForm action={finaliseBillAction.bind(null, cid, hallId, month)} submit={`Post ${monthName(month)} bill`} />
                : <p className="text-sm text-[var(--muted-ink)]">The hall clerk posts the bill.</p>}
            </>
          ) : <Empty>Nobody lived in {hallName} during {monthName(month)}.</Empty>}
        </Panel>

        <Panel title="Past bill runs">
          {runs.length ? runs.map((r) => (
            <div key={r.id} className="flex items-baseline justify-between gap-3 border-t border-[var(--rule)] py-2.5 text-[15px] first:border-t-0">
              <Link href={`?hall=${hallId}&month=${r.month.slice(0, 7)}`} className="hover:text-[var(--accent-ink)]">{monthName(r.month)}</Link>
              <span className={r.reopened_at ? 'text-[var(--muted-ink)] line-through' : 'tabular-nums'} title={r.reopen_reason ?? undefined}>{rupees(r.total)}</span>
            </div>
          )) : <Empty>No bills yet.</Empty>}
        </Panel>
      </div>

      <Panel title="Residents" className="mt-6">
        {balances.some((b) => b.due > 0) && <p className="mb-3 text-sm"><Link href={`/c/${cid}/dues/reminders?hall=${hallId}`} className="text-[var(--accent-ink)]">Reminder slips for everyone who owes →</Link></p>}
        {balances.length ? (
          <table className="w-full text-left text-[15px]">
            <thead><tr className="mono-label"><th className="pb-2 font-normal">Student</th><th className="pb-2 font-normal">Room</th><th className={`pb-2 font-normal ${num}`}>Charged to date</th><th className={`pb-2 font-normal ${num}`}>Owes</th></tr></thead>
            <tbody>
              {balances.map((b) => (
                <tr key={b.id} className="border-t border-[var(--rule)]">
                  <td className="py-2.5"><Link className="font-medium hover:text-[var(--accent-ink)]" href={`/c/${cid}/students/${b.id}`}>{b.name}</Link></td>
                  <td className="tabular-nums">{b.room}</td>
                  <td className={num}>{rupees(b.charged)}</td>
                  <td className={`${num} ${b.due > 0 ? 'font-semibold' : 'text-[var(--muted-ink)]'}`}>{b.due > 0 ? rupees(b.due) : b.due < 0 ? `${rupees(-b.due)} credit` : 'Paid up'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <Empty>No residents yet.</Empty>}
      </Panel>
    </>
  )
}
