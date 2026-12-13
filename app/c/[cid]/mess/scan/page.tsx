import { notFound } from 'next/navigation'
import { Scanner } from '@/components/meal-controls'
import { Empty, PageTitle, Panel } from '@/components/shell'
import { asMe, loadCollege } from '@/lib/college'
import { getRules, servedMeals } from '@/lib/meals'
import { scanAction } from '../../meal-actions'
import { MessTabs, pickMess } from '../pick'

export default async function Counter({ params, searchParams }: PageProps<'/c/[cid]/mess/scan'>) {
  const { cid } = await params
  const sp = await searchParams
  const { on } = await loadCollege(cid)
  if (!on('mess')) notFound()
  const { mess, canEdit } = await pickMess(cid, sp.mess, false)
  if (!mess) notFound()
  const meals = servedMeals(await asMe((db) => getRules(db, cid)))
  // The meal being served now: the last one that starts within the next hour.
  const now = new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' })
  const soon = (t: string) => { const [h, m] = t.split(':').map(Number); return `${String(h - 1).padStart(2, '0')}:${String(m).padStart(2, '0')}` }
  const current = [...meals].reverse().find((m) => soon(m.at) <= now)?.meal ?? meals[0]?.meal

  return (
    <>
      <PageTitle label={mess.name} light="At the" bold="counter">
        Scan each student’s code once per meal. A student who skipped or is on leave is still let in, and the screen says so.
      </PageTitle>
      <MessTabs cid={cid} messId={mess.id} current="scan" />
      <Panel>
        {!canEdit ? <Empty>Only the mess manager scans at the counter.</Empty>
          : !meals.length ? <Empty>No meals are set up. The admin sets meal times under Settings → Rules.</Empty>
          : <Scanner meals={meals} defaultMeal={current!} action={scanAction.bind(null, cid, mess.id)} />}
      </Panel>
    </>
  )
}
