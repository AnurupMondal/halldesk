import { notFound } from 'next/navigation'
import { num } from '@/components/filters'
import { ActionForm, SelectField, TextField } from '@/components/form'
import { Empty, PageTitle, Panel, Stat } from '@/components/shell'
import { asMe, loadCollege } from '@/lib/college'
import { rupees, today } from '@/lib/money'
import { listStock, monthCost, recentMoves, UNITS } from '@/lib/stock'
import { addStockItemAction, moveStockAction } from '../../meal-actions'
import { MessTabs, pickMess } from '../pick'

const day = (d: Date) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })
const qty = (n: number) => Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0$/, '')

/** The mess store: what is in stock, what is running low, and every receipt and issue. */
export default async function Stock({ params, searchParams }: PageProps<'/c/[cid]/mess/stock'>) {
  const { cid } = await params
  const sp = await searchParams
  const { on } = await loadCollege(cid)
  if (!on('mess')) notFound()
  const { mess, canEdit } = await pickMess(cid, sp.mess)
  if (!mess) notFound()
  const t = today()
  const { items, moves, cost } = await asMe(async (db) => ({ items: await listStock(db, mess.id), moves: await recentMoves(db, mess.id), cost: await monthCost(db, mess.id, `${t.slice(0, 7)}-01`, t) }))
  const low = items.filter((i) => i.low)

  return (
    <>
      <PageTitle label={mess.name} light="The" bold="store">
        Groceries received and issued to the kitchen. The balance is the sum of every entry, so a mistake is put right with another entry, not an edit. Items at or below their low mark are flagged.
      </PageTitle>
      <MessTabs cid={cid} messId={mess.id} current="stock" />
      {low.length > 0 && <p className="mb-6 rounded-2xl border border-[var(--warn)]/40 bg-[var(--warn-soft)] px-4 py-3 text-[15px] text-[var(--warn)]">Running low: {low.map((i) => `${i.name} (${qty(i.balance)} ${i.unit})`).join(', ')}.</p>}
      {cost.spent > 0 && (
        <div className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Stat label="Groceries this month" value={rupees(cost.spent)} />
          <Stat label={cost.counted === 'scanned' ? 'Plates served' : 'Plates expected'} value={String(cost.plates)} />
          <Stat label="Cost a plate" value={cost.perPlate != null ? rupees(Math.round(cost.perPlate * 100) / 100) : '—'} />
        </div>
      )}
      {cost.unpriced > 0 && cost.spent > 0 && <p className="-mt-3 mb-6 text-sm text-[var(--muted-ink)]">{cost.unpriced} {cost.unpriced === 1 ? 'receipt this month has' : 'receipts this month have'} no bill amount, so the cost a plate is lower than it really is.</p>}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <Panel title="In stock">
          {items.length ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[15px]">
                <thead><tr className="mono-label"><th className="pb-2 font-normal">Item</th><th className={`${num} pb-2 font-normal`}>Balance</th><th className={`${num} pb-2 font-normal`}>Issued, 7 days</th><th className={`${num} pb-2 font-normal`}>Lasts about</th></tr></thead>
                <tbody>
                  {items.map((i) => (
                    <tr key={i.id} className={`border-t border-[var(--rule)] ${i.low ? 'text-[var(--warn)]' : ''}`}>
                      <td className="py-2.5">{i.name}{i.low && <span className="ml-2 text-xs font-semibold uppercase">low</span>}</td>
                      <td className={num}>{qty(i.balance)} {i.unit}</td>
                      <td className={num}>{i.used_7d ? `${qty(i.used_7d)} ${i.unit}` : '—'}</td>
                      <td className={num}>{i.used_7d ? `${Math.floor(i.balance / (i.used_7d / 7))} days` : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <Empty>{canEdit ? 'Add the items you keep, then record what comes in and goes out.' : 'The mess manager has not set up the store yet.'}</Empty>}
        </Panel>
        {canEdit && (
          <div className="grid content-start gap-6">
            {items.length > 0 && (
              <Panel title="Record a receipt or issue">
                <ActionForm action={moveStockAction.bind(null, cid)} submit="Record" className="grid gap-3">
                  <SelectField label="Item" name="item" placeholder="Choose an item" options={items.map((i) => ({ value: i.id, label: `${i.name} (${i.unit})` }))} />
                  <div className="grid grid-cols-2 gap-3">
                    <SelectField label="What happened" name="kind" defaultValue="receipt" options={[{ value: 'receipt', label: 'Received' }, { value: 'issue', label: 'Issued to kitchen' }]} />
                    <TextField label="Quantity" name="qty" type="number" min={0.01} step="0.01" required />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <TextField label="Date" name="on" type="date" defaultValue={today()} max={today()} />
                    <TextField label="Bill amount, ₹ (receipts)" name="amount" inputMode="decimal" placeholder="optional" />
                  </div>
                  <TextField label="Note (optional)" name="note" maxLength={200} placeholder="e.g. Bill 4512, Sharma Traders" />
                </ActionForm>
              </Panel>
            )}
            <Panel title="Add an item">
              <ActionForm action={addStockItemAction.bind(null, cid, mess.id)} submit="Add item" className="grid gap-3">
                <TextField label="Name" name="name" required maxLength={60} placeholder="e.g. Basmati rice" />
                <div className="grid grid-cols-2 gap-3">
                  <SelectField label="Unit" name="unit" defaultValue="kg" options={UNITS.map((u) => ({ value: u, label: u }))} />
                  <TextField label="Warn at or below" name="low_at" type="number" min={0} step="0.01" placeholder="optional" />
                </div>
              </ActionForm>
            </Panel>
          </div>
        )}
      </div>
      <Panel title="Recent entries" className="mt-6">
        {moves.length ? moves.map((m) => (
          <div key={m.id} className="flex flex-wrap justify-between gap-2 border-t border-[var(--rule)] py-2.5 text-[15px] first:border-t-0">
            <span>{day(m.on_date)} · <b>{m.qty > 0 ? 'Received' : 'Issued'}</b> {qty(Math.abs(m.qty))} {m.unit} {m.name}{m.amount != null && ` for ${rupees(m.amount)}`}{m.note && <span className="text-[var(--muted-ink)]"> · {m.note}</span>}</span>
            <span className="text-sm text-[var(--muted-ink)]">{m.by ?? '—'}</span>
          </div>
        )) : <Empty>No entries yet.</Empty>}
      </Panel>
    </>
  )
}
