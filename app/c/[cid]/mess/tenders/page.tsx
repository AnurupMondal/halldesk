import { notFound } from 'next/navigation'
import { num } from '@/components/filters'
import { ActionForm, TextArea, TextField } from '@/components/form'
import { Empty, PageTitle, Panel } from '@/components/shell'
import { asMe, loadCollege } from '@/lib/college'
import { rupees, today } from '@/lib/money'
import { listTenders, type Tender } from '@/lib/tenders'
import { decideTenderAction, openTenderAction, recordBidAction } from '../../meal-actions'
import { MessTabs, pickMess } from '../pick'

const day = (d: Date) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })
const STATUS = { open: 'Open', awarded: 'Awarded', cancelled: 'Cancelled' } as const

/** Catering tenders for a mess: open one, record the bids received, compare, award. */
export default async function Tenders({ params, searchParams }: PageProps<'/c/[cid]/mess/tenders'>) {
  const { cid } = await params
  const sp = await searchParams
  const { on, has } = await loadCollege(cid)
  if (!on('mess') || !has('admin', 'controlling_warden')) notFound()
  const { mess } = await pickMess(cid, sp.mess)
  if (!mess) notFound()
  const canRun = has('admin')
  const tenders = (await asMe((db) => listTenders(db, cid))).filter((t) => t.mess_id === mess.id)

  return (
    <>
      <PageTitle label={mess.name} light="Catering" bold="tenders">
        Open a tender for this mess’s catering contract, record each bid as it arrives, and compare them side by side. A caterer already on HallDesk elsewhere can give its shared scorecard link, so its ratings, complaints and cost a plate are one click away.
      </PageTitle>
      <MessTabs cid={cid} messId={mess.id} current="tenders" />
      <div className="grid gap-6">
        {tenders.map((t) => <TenderPanel key={t.id} cid={cid} t={t} canRun={canRun} />)}
        {!tenders.length && <Empty>No tenders for {mess.name} yet.</Empty>}
        {canRun && (
          <Panel title="Open a tender">
            <ActionForm action={openTenderAction.bind(null, cid)} submit="Open tender" className="grid gap-3 md:grid-cols-2">
              <input type="hidden" name="mess" value={mess.id} />
              <TextField label="Title" name="title" required maxLength={120} placeholder={`e.g. ${mess.name} catering, 2027–28`} />
              <TextField label="Bids close on" name="closes_on" type="date" required min={today()} />
              <div className="md:col-span-2"><TextArea label="What is asked (optional)" name="details" maxLength={2000} placeholder="Meals a day, residents, menu rules, hygiene standards, payment terms" /></div>
            </ActionForm>
          </Panel>
        )}
      </div>
    </>
  )
}

function TenderPanel({ cid, t, canRun }: { cid: string; t: Tender; canRun: boolean }) {
  const open = t.status === 'open'
  return (
    <Panel title={`${t.title} · ${STATUS[t.status]}`}>
      <p className="mb-3 text-sm text-[var(--muted-ink)]">Bids close {day(t.closes_on)}{t.details ? ` · ${t.details}` : ''}</p>
      {t.bids.length ? (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[15px]">
            <thead><tr className="mono-label"><th className="pb-2 font-normal">Caterer</th><th className={`${num} pb-2 font-normal`}>A month</th><th className={`${num} pb-2 font-normal`}>A plate</th><th className="pb-2 font-normal">Record</th><th /></tr></thead>
            <tbody>
              {t.bids.map((b) => (
                <tr key={b.id} className={`border-t border-[var(--rule)] align-top ${t.awarded_bid === b.id ? 'bg-indigo-50' : ''}`}>
                  <td className="py-2.5">
                    <b>{b.caterer}</b>{t.awarded_bid === b.id && <span className="mono-label ml-2 text-[var(--accent-ink)]">Awarded</span>}
                    {b.contact && <span className="block text-sm text-[var(--muted-ink)]">{b.contact}</span>}
                    {b.note && <span className="block text-sm text-[var(--muted-ink)]">{b.note}</span>}
                  </td>
                  <td className={num}>{b.rate_month != null ? rupees(b.rate_month) : '—'}</td>
                  <td className={num}>{b.rate_plate != null ? rupees(b.rate_plate) : '—'}</td>
                  <td className="text-sm">{b.scorecard_url ? <a href={b.scorecard_url} target="_blank" rel="noopener noreferrer" className="text-[var(--accent-ink)]">Scorecard</a> : '—'}</td>
                  <td className="text-right">{canRun && open && <ActionForm action={decideTenderAction.bind(null, cid, t.id, b.id)} submit="Award" tone="plain" />}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <Empty>No bids recorded yet.</Empty>}
      {canRun && open && (
        <div className="mt-5 grid gap-4 border-t border-[var(--rule)] pt-4">
          <ActionForm action={recordBidAction.bind(null, cid, t.id)} submit="Record bid" className="grid gap-3 md:grid-cols-3">
            <TextField label="Caterer" name="caterer" required maxLength={120} />
            <TextField label="Monthly rate a student, ₹" name="rate_month" inputMode="decimal" />
            <TextField label="Rate a plate, ₹" name="rate_plate" inputMode="decimal" />
            <TextField label="Contact (optional)" name="contact" maxLength={120} />
            <TextField label="Shared scorecard link (optional)" name="scorecard_url" maxLength={300} placeholder="https://…/scorecard/…" />
            <TextField label="Note (optional)" name="note" maxLength={1000} />
          </ActionForm>
          <ActionForm action={decideTenderAction.bind(null, cid, t.id, null)} submit="Cancel this tender" tone="plain" />
        </div>
      )}
    </Panel>
  )
}
