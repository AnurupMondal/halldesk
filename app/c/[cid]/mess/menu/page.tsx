import { notFound } from 'next/navigation'
import { ActionForm } from '@/components/form'
import { PageTitle, Panel } from '@/components/shell'
import { asMe, loadCollege } from '@/lib/college'
import { getMenu, getRules, servedMeals, WEEKDAYS } from '@/lib/meals'
import { saveMenuAction } from '../../meal-actions'
import { MessTabs, pickMess } from '../pick'

const cell = 'min-h-20 w-full rounded-xl border border-[var(--rule)] bg-[var(--field)] px-3 py-2 text-sm outline-none focus:border-[var(--accent-ink)] disabled:bg-transparent'

export default async function Menu({ params, searchParams }: PageProps<'/c/[cid]/mess/menu'>) {
  const { cid } = await params
  const sp = await searchParams
  const { on } = await loadCollege(cid)
  if (!on('mess')) notFound()
  const { mess, canEdit } = await pickMess(cid, sp.mess)
  if (!mess) notFound()
  const { menu, rules } = await asMe(async (db) => ({ menu: await getMenu(db, mess.id), rules: await getRules(db, cid) }))
  const meals = servedMeals(rules)
  const items = (wd: number, meal: string) => menu.find((m) => m.weekday === wd && m.meal === meal)?.items ?? ''

  const grid = (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[720px] text-left">
        <thead><tr className="mono-label"><th className="w-28 pb-2 font-normal" />{meals.map((m) => <th key={m.meal} className="pb-2 font-normal">{m.name} · {m.at}</th>)}</tr></thead>
        <tbody>
          {WEEKDAYS.map((d, i) => (
            <tr key={d} className="align-top">
              <th scope="row" className="py-1.5 pr-3 text-[15px] font-medium">{d}</th>
              {meals.map((m) => (
                <td key={m.meal} className="p-1.5">
                  <textarea name={`menu_${i + 1}_${m.meal}`} defaultValue={items(i + 1, m.meal)} disabled={!canEdit} aria-label={`${d} ${m.name}`} className={cell} />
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
      <PageTitle label={mess.name} light="Weekly" bold="menu">
        The same week repeats until you change it. Students see each day’s dishes next to their meals.
      </PageTitle>
      <MessTabs cid={cid} messId={mess.id} current="menu" />
      <Panel>
        {canEdit ? <ActionForm action={saveMenuAction.bind(null, cid, mess.id)} submit="Save menu">{grid}</ActionForm> : grid}
      </Panel>
    </>
  )
}
