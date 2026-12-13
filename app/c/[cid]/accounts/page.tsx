import type { ReactNode } from 'react'
import { notFound } from 'next/navigation'
import { GlassButton } from '@/components/liquid-glass'
import { DownloadButton } from '@/components/download-button'
import { FilterSelect, num } from '@/components/filters'
import { ActionForm, FileField, SelectField, TextField, type FormAction } from '@/components/form'
import { Empty, PageTitle, Panel, Stat } from '@/components/shell'
import { EXPENSE_CATEGORIES, grantYear, listExpenses, recentYears } from '@/lib/accounts'
import { asMe, loadCollege } from '@/lib/college'
import { rupees, today } from '@/lib/money'
import { recordExpenseAction, recordGrantAction, reverseExpenseAction, setSharesAction } from '../account-actions'

const dayLabel = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { dateStyle: 'medium' })

export default async function Accounts({ params, searchParams }: PageProps<'/c/[cid]/accounts'>) {
  const { cid } = await params
  const sp = await searchParams
  const { college, on, has, hallIds } = await loadCollege(cid)
  if (!on('grants') || !has('admin', 'controlling_warden', 'hall_warden', 'hall_clerk')) notFound()
  const years = recentYears(today(), college.fy_start_month)
  const fy = typeof sp.fy === 'string' && years.includes(sp.fy) ? sp.fy : years[0]
  const collegeWide = has('admin', 'controlling_warden')
  const { year, expenses } = await asMe(async (db) => ({ year: await grantYear(db, cid, fy), expenses: await listExpenses(db, cid, fy) }))
  const halls = collegeWide ? year.halls : year.halls.filter((h) => hallIds.includes(h.id))
  const entryHalls = halls.filter((h) => has('admin') || hallIds.includes(h.id))
  const hmc = has('controlling_warden')
  const canReverse = (h: string) => collegeWide || (has('hall_warden') && hallIds.includes(h))

  return (
    <>
      <PageTitle label={`Financial year ${fy}`} light="Grants and" bold="expenses">
        The controlling warden records the grant and shares it among the halls. Each hall records what it spends, with the bill. Spending past a hall’s share is flagged, not blocked.
      </PageTitle>
      <form className="mb-8 flex flex-wrap items-center gap-3">
        <FilterSelect name="fy" label="Financial year" value={fy} options={years.map((y) => ({ value: y, label: y }))} />
        <GlassButton type="submit" size="lg">Show</GlassButton>
        <DownloadButton href={`/c/${cid}/accounts/csv?fy=${fy}`}>Expenses CSV</DownloadButton>
      </form>

      {collegeWide && (
        <div className="mb-6 grid grid-cols-2 gap-4 md:grid-cols-3">
          <Stat label="Grant received" value={rupees(year.received)} />
          <Stat label="Shared among halls" value={rupees(year.shared)} />
          <Stat label="Not yet shared" value={rupees(year.unshared)} />
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="Each hall’s share">
          {halls.length ? (
            <SharesForm hmc={hmc} action={setSharesAction.bind(null, cid, fy, halls.map((h) => h.id))}>
              <table className="w-full text-left text-[15px]">
                <thead><tr className="mono-label"><th className="pb-2 font-normal">Hall</th><th className={`${num} pb-2 font-normal`}>Share</th><th className={`${num} pb-2 font-normal`}>Spent</th><th className={`${num} pb-2 font-normal`}>Left</th></tr></thead>
                <tbody>
                  {halls.map((h) => (
                    <tr key={h.id} className="border-t border-[var(--rule)]">
                      <td className="py-2">{h.name}</td>
                      <td className={`${num} py-2`}>{hmc
                        ? <input name={`share_${h.id}`} defaultValue={String(h.share)} inputMode="decimal" aria-label={`Share for ${h.name}`} className="w-28 rounded-lg border border-[var(--rule)] bg-[var(--field)] px-2 py-1 text-right" />
                        : rupees(h.share)}</td>
                      <td className={`${num} py-2`}>{rupees(h.spent)}</td>
                      <td className={`${num} py-2 ${h.spent > h.share ? 'font-semibold text-[var(--danger)]' : ''}`}>{h.spent > h.share ? `Over by ${rupees(h.spent - h.share)}` : rupees(h.share - h.spent)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </SharesForm>
          ) : <Empty>No halls yet.</Empty>}
        </Panel>

        {hmc && (
          <Panel title="Record grant received">
            <ActionForm action={recordGrantAction.bind(null, cid)} submit="Record grant">
              <TextField label="Amount (₹)" name="amount" inputMode="decimal" required />
              <TextField label="Received on" name="received_on" type="date" required defaultValue={today()} max={today()} />
              <TextField label="Note" name="note" placeholder="e.g. State grant, first instalment" />
              <p className="text-xs text-[var(--muted-ink)]">To correct an earlier entry, record a negative amount with a note.</p>
            </ActionForm>
            {year.grants.length > 0 && year.grants.map((g) => (
              <p key={g.id} className="mt-3 flex justify-between border-t border-[var(--rule)] pt-2 text-sm"><span>{dayLabel(g.received_on)}{g.note ? ` · ${g.note}` : ''}</span><span className="tabular-nums">{rupees(g.amount)}</span></p>
            ))}
          </Panel>
        )}

        {entryHalls.length > 0 && (
          <Panel title="Record an expense">
            <ActionForm action={recordExpenseAction.bind(null, cid)} submit="Record expense">
              <SelectField label="Hall" name="hall_id" defaultValue={entryHalls[0].id} options={entryHalls.map((h) => ({ value: h.id, label: h.name }))} />
              <SelectField label="Kind" name="category" defaultValue="repair" options={Object.entries(EXPENSE_CATEGORIES).map(([value, label]) => ({ value, label }))} />
              <TextField label="What for" name="description" required placeholder="e.g. Replaced 4 tube lights, ground floor" />
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField label="Amount (₹)" name="amount" inputMode="decimal" required />
                <TextField label="Spent on" name="spent_on" type="date" required defaultValue={today()} max={today()} />
              </div>
              <FileField label="Bill (photo or PDF)" name="bill" accept="image/jpeg,image/png,image/webp,application/pdf" hint="Up to 2 MB." />
            </ActionForm>
          </Panel>
        )}
      </div>

      <Panel title={`Spending in ${fy}`} className="mt-6">
        {expenses.length ? (
          <table className="w-full text-left text-[15px]">
            <tbody>
              {expenses.map((e) => (
                <tr key={e.id} className={`border-t border-[var(--rule)] align-top first:border-t-0 ${e.reversed || e.reverses ? 'text-[var(--muted-ink)]' : ''}`}>
                  <td className="py-2.5 pr-3 whitespace-nowrap">{dayLabel(e.spent_on)}</td>
                  <td className="py-2.5 pr-3">
                    {e.reverses ? `Reversal: ${e.description} · ${e.reason}` : e.description}
                    <div className="text-sm text-[var(--muted-ink)]">{e.hall} · {EXPENSE_CATEGORIES[e.category]}{e.by ? ` · ${e.by}` : ''}{e.reversed ? ' · reversed' : ''}
                      {e.has_bill && <> · <a className="underline" href={`/c/${cid}/accounts/bill/${e.id}`} target="_blank" rel="noreferrer">bill</a></>}
                    </div>
                    {!e.reverses && !e.reversed && canReverse(e.hall_id) && (
                      <details className="mt-1"><summary className="cursor-pointer text-sm text-[var(--muted-ink)]">Reverse</summary>
                        <ActionForm action={reverseExpenseAction.bind(null, cid, e.id)} submit="Reverse expense" tone="plain" className="mt-2 flex flex-wrap items-end gap-3">
                          <TextField label="Reason" name="reason" required className="w-72" />
                        </ActionForm>
                      </details>
                    )}
                  </td>
                  <td className={`${num} py-2.5`}>{rupees(e.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <Empty>Nothing recorded for {fy}.</Empty>}
      </Panel>
    </>
  )
}

function SharesForm({ hmc, action, children }: { hmc: boolean; action: FormAction; children: ReactNode }) {
  return hmc ? <ActionForm action={action} submit="Save shares" tone="plain" className="grid gap-2">{children}</ActionForm> : <>{children}</>
}
