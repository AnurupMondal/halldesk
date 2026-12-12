import Link from 'next/link'
import { notFound } from 'next/navigation'
import { GlassButton } from '@/components/liquid-glass'
import { FilterSelect, MonthInput, num } from '@/components/filters'
import { ActionForm, TextField } from '@/components/form'
import { PrintButton } from '@/components/print-button'
import { Empty, Fact, PageTitle, Panel } from '@/components/shell'
import { asMe, loadCollege } from '@/lib/college'
import { collections, listMesses, listPayouts, monthName, monthStart, rupees, today } from '@/lib/money'
import { approvePayoutAction, handOverPayoutAction, preparePayoutAction } from '../money-actions'

const day = (d: Date | null) => (d ? new Date(d).toLocaleDateString('en-IN', { dateStyle: 'medium' }) : '')

export default async function Payouts({ params, searchParams }: PageProps<'/c/[cid]/payouts'>) {
  const { cid } = await params
  const sp = await searchParams
  const { college, has, hallIds, messIds, on } = await loadCollege(cid)
  if (!on('payouts') || !has('admin', 'controlling_warden', 'hall_warden', 'hall_clerk', 'mess_manager')) notFound()
  const [y, m] = today().split('-').map(Number)
  const lastMonth = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10)
  const asked = monthStart(typeof sp.month === 'string' ? sp.month : lastMonth)
  const month = asked > lastMonth ? lastMonth : asked

  const { messes, data } = await asMe(async (db) => {
    const all = await listMesses(db, cid)
    const messes = has('admin', 'controlling_warden') ? all
      : all.filter((m) => messIds.includes(m.id) || m.hall_ids.some((h) => hallIds.includes(h)))
    const messId = typeof sp.mess === 'string' && messes.some((m) => m.id === sp.mess) ? sp.mess : messes[0]?.id
    if (!messId) return { messes, data: null }
    const payouts = (await listPayouts(db, cid)).filter((p) => messes.some((m) => m.id === p.mess_id))
    return { messes, data: { messId, payouts, rows: await collections(db, messId, month) } }
  })
  if (!data) return <><PageTitle bold="Payouts" /><Empty>No mess serves your halls yet.</Empty></>

  const { messId, payouts, rows } = data
  const mess = messes.find((m) => m.id === messId)!
  const payout = payouts.find((p) => p.mess_id === messId && p.month === month)
  const servesMyHall = mess.hall_ids.some((h) => hallIds.includes(h))
  const canPrepare = has('admin') || (has('hall_clerk') && servesMyHall)
  const canApprove = has('controlling_warden') || (has('hall_warden') && servesMyHall)
  const byHall = Object.entries(Object.groupBy(rows, (r) => r.hall))
  const total = rows.reduce((t, r) => t + r.amount, 0)

  return (
    <>
      <div className="no-print">
        <PageTitle label={mess.name} light="Mess manager" bold="payouts">
          The mess is paid what residents actually paid towards their mess charges during the month. A clerk prepares the payout and a warden approves it; nobody approves their own.
        </PageTitle>
        <form className="mb-8 flex flex-wrap items-center gap-3">
          {messes.length > 1 && <FilterSelect name="mess" label="Mess" value={messId} options={messes.map((m) => ({ value: m.id, label: m.name }))} />}
          <MonthInput value={month} max={lastMonth} />
          <GlassButton type="submit" size="lg">Show</GlassButton>
        </form>
      </div>

      <div className="grid gap-6 lg:grid-cols-[3fr_2fr]">
        <Panel title={`Collection sheet · ${monthName(month)}`}>
          <p className="mono-label mb-4 hidden print:block">{college.name} · {mess.name}</p>
          {rows.length ? (
            <table className="w-full text-left text-[15px]">
              <tbody>
                {byHall.map(([hallName, list]) => (
                  <HallRows key={hallName} hall={hallName} rows={list ?? []} />
                ))}
                <tr className="border-t-2 border-[var(--ink)] font-semibold"><td className="py-2.5">Total collected</td><td className={num}>{rupees(total)}</td></tr>
              </tbody>
            </table>
          ) : <Empty>No mess charges were collected in {monthName(month)}.</Empty>}
          <div className="no-print mt-4"><PrintButton /></div>
        </Panel>

        <Panel title="Payout" className="no-print">
          {!payout ? (
            total <= 0 ? <Empty>Nothing to pay out for {monthName(month)}.</Empty> : canPrepare
              ? <ActionForm action={preparePayoutAction.bind(null, cid, messId, month)} submit={`Prepare payout of ${rupees(total)}`} />
              : <Empty>Not prepared yet. A clerk of a hall this mess serves prepares it.</Empty>
          ) : (
            <>
              <Fact label="Amount">{rupees(payout.amount)}</Fact>
              <Fact label="Payee">{payout.payee}</Fact>
              <Fact label="Prepared">{payout.prepared_by} · {day(payout.prepared_at)}</Fact>
              <Fact label="Approved">{payout.approved_at ? `${payout.approved_by} · ${day(payout.approved_at)}` : 'Waiting'}</Fact>
              <Fact label="Cheque">{payout.handed_over_on ? `No. ${payout.cheque_no}, handed over ${day(payout.handed_over_on)}` : 'Not handed over'}</Fact>
              <div className="mt-4 grid gap-3">
                {!payout.approved_at && canApprove && (payout.prepared_by_me
                  ? <p className="text-sm text-[var(--muted-ink)]">You prepared this, so another warden or the controlling warden must approve it.</p>
                  : <ActionForm action={approvePayoutAction.bind(null, cid, payout.id)} submit="Approve payout" />)}
                {payout.approved_at && (
                  <GlassButton asChild size="lg"><Link href={`/c/${cid}/payouts/${payout.id}/cheque`}>Print cheque</Link></GlassButton>
                )}
                {payout.approved_at && !payout.handed_over_on && canPrepare && (
                  <ActionForm action={handOverPayoutAction.bind(null, cid, payout.id)} submit="Mark cheque handed over" tone="plain" className="mt-2 grid gap-4 sm:grid-cols-2">
                    <TextField label="Cheque number" name="cheque_no" required />
                    <TextField label="Handed over on" name="on" type="date" required defaultValue={today()} max={today()} />
                  </ActionForm>
                )}
              </div>
            </>
          )}
        </Panel>
      </div>

      <Panel title="All payouts" className="no-print mt-6">
        {payouts.length ? payouts.map((p) => (
          <div key={p.id} className="flex flex-wrap items-baseline justify-between gap-3 border-t border-[var(--rule)] py-2.5 text-[15px] first:border-t-0">
            <Link href={`?mess=${p.mess_id}&month=${p.month.slice(0, 7)}`} className="hover:text-[var(--accent-ink)]">{p.mess} · {monthName(p.month)}</Link>
            <span className="mono-label">{p.handed_over_on ? 'Handed over' : p.approved_at ? 'Approved' : 'Waiting for approval'}</span>
            <span className="tabular-nums">{rupees(p.amount)}</span>
          </div>
        )) : <Empty>None yet.</Empty>}
      </Panel>
    </>
  )
}

function HallRows({ hall, rows }: { hall: string; rows: { student_id: string; name: string | null; amount: number }[] }) {
  return (
    <>
      <tr><td colSpan={2} className="mono-label pb-1 pt-4">{hall}</td></tr>
      {rows.map((r) => (
        <tr key={r.student_id} className="border-t border-[var(--rule)]"><td className="py-2">{r.name ?? 'Former resident'}</td><td className={num}>{rupees(r.amount)}</td></tr>
      ))}
      <tr className="border-t border-[var(--ink)]"><td className="py-2 text-sm">Subtotal, {hall}</td><td className={`${num} font-medium`}>{rupees(rows.reduce((t, r) => t + r.amount, 0))}</td></tr>
    </>
  )
}
