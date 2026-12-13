import { notFound } from 'next/navigation'
import { num } from '@/components/filters'
import { ActionForm, TextField } from '@/components/form'
import { Empty, PageTitle, Panel } from '@/components/shell'
import { asMe, loadCollege } from '@/lib/college'
import { listExtras } from '@/lib/meals'
import { monthName, rupees, today } from '@/lib/money'
import { addExtraAction, reverseExtraAction } from '../../meal-actions'
import { MessTabs, pickMess } from '../pick'

const when = (d: Date) => new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })

export default async function Extras({ params, searchParams }: PageProps<'/c/[cid]/mess/extras'>) {
  const { cid } = await params
  const sp = await searchParams
  const { on } = await loadCollege(cid)
  if (!on('mess')) notFound()
  const { mess, canEdit } = await pickMess(cid, sp.mess)
  if (!mess) notFound()
  const month = `${today().slice(0, 7)}-01`
  const extras = await asMe((db) => listExtras(db, cid, { messId: mess.id, month }))
  const total = extras.reduce((t, x) => t + x.amount, 0)

  return (
    <>
      <PageTitle label={mess.name} light="Extras and" bold="guest meals">
        Priced items a student takes at the counter, such as an egg, a sweet or a meal for a guest. They go on that student’s mess bill for the month, or the next one if this month’s bill is already posted.
      </PageTitle>
      <MessTabs cid={cid} messId={mess.id} current="extras" />
      <div className="grid gap-6 lg:grid-cols-[1fr_1.5fr]">
        <Panel title="Add an extra">
          {canEdit ? (
            <ActionForm action={addExtraAction.bind(null, cid, mess.id)} submit="Add to bill">
              <TextField label="Student’s code" name="code" required autoComplete="off" placeholder="8 characters under their QR" className="w-full font-mono uppercase" />
              <TextField label="Item" name="item" required placeholder="e.g. Guest lunch" />
              <TextField label="Price (₹)" name="amount" inputMode="decimal" required />
            </ActionForm>
          ) : <Empty>Only the mess manager adds extras.</Empty>}
        </Panel>
        <Panel title={`On bills from ${monthName(month)} · ${rupees(total)}`}>
          {extras.length ? (
            <table className="w-full text-left text-[15px]">
              <tbody>
                {extras.map((x) => (
                  <tr key={x.id} className={`border-t border-[var(--rule)] align-top first:border-t-0 ${x.reverses || x.reversed ? 'text-[var(--muted-ink)]' : ''}`}>
                    <td className="py-2.5 pr-3">
                      {x.student} · {x.reverses ? `Reversal of ${x.item}: ${x.reason}` : x.item}
                      <div className="text-sm text-[var(--muted-ink)]">{when(x.created_at)}{x.bill_month !== month ? ` · on the ${monthName(x.bill_month)} bill` : ''}{x.reversed ? ' · reversed' : ''}</div>
                      {canEdit && !x.reverses && !x.reversed && (
                        <details className="mt-1"><summary className="cursor-pointer text-sm text-[var(--muted-ink)]">Reverse</summary>
                          <ActionForm action={reverseExtraAction.bind(null, cid, x.id)} submit="Reverse" tone="plain" className="mt-2 flex flex-wrap items-end gap-3">
                            <TextField label="Reason" name="reason" required className="w-64" />
                          </ActionForm>
                        </details>
                      )}
                    </td>
                    <td className={`${num} py-2.5`}>{rupees(x.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <Empty>No extras this month.</Empty>}
        </Panel>
      </div>
    </>
  )
}
