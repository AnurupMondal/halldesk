import Link from 'next/link'
import { notFound } from 'next/navigation'
import { PrintButton } from '@/components/print-button'
import { Empty, PageTitle } from '@/components/shell'
import { asMe, loadCollege } from '@/lib/college'
import { listHalls, listStudents } from '@/lib/hall'
import { hallDues, rupees, today } from '@/lib/money'
import { rupeesInWords } from '@/lib/words'

/** Reminder slips for everyone in a hall who owes, to print and hand out, or to send by email from the office's own mail. */
export default async function Reminders({ params, searchParams }: PageProps<'/c/[cid]/dues/reminders'>) {
  const { cid } = await params
  const sp = await searchParams
  const { college, isStaff, hallIds, on } = await loadCollege(cid)
  if (!on('charges') || !isStaff) notFound()
  const data = await asMe(async (db) => {
    const all = await listHalls(db, cid)
    const halls = hallIds.length ? all.filter((h) => hallIds.includes(h.id)) : all
    const hall = halls.find((h) => h.id === sp.hall) ?? halls[0]
    if (!hall) return null
    const owing = (await hallDues(db, cid, hall.id)).filter((b) => b.due > 0)
    const emails = new Map((await listStudents(db, cid, { hallId: hall.id })).map((s) => [s.id, s.email as string | null]))
    return { hall, owing: owing.map((b) => ({ ...b, email: emails.get(b.id) ?? null })) }
  })
  if (!data) notFound()
  const asOf = new Date(`${today()}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
  const message = (name: string, due: number) =>
    `Dear ${name},\n\nAs of ${asOf}, your hall dues at ${data.hall.name} are ${rupees(due)}. Please pay at the hall office by cash, cheque or bank transfer; you will get a numbered receipt in HallDesk.\n\nIf you have already paid, please ignore this.\n\nHall office, ${college.name}`

  return (
    <>
      <div className="no-print">
        <Link href={`/c/${cid}/dues?hall=${data.hall.id}`} className="mb-6 inline-block text-sm text-[var(--muted-ink)]">← Dues</Link>
        <PageTitle label={data.hall.name} light="Dues" bold="reminders">
          One slip for each resident who owes, as of today. Print and hand them out, or use Email to open a reminder in your own mail. Amounts update as payments are recorded.
        </PageTitle>
        {data.owing.length > 0 && <div className="mb-6"><PrintButton /></div>}
      </div>
      {data.owing.length ? (
        <div className="grid gap-4 md:grid-cols-2 print:block">
          {data.owing.map((b) => (
            <article key={b.id} className="paper break-inside-avoid rounded-2xl border border-[var(--rule)] bg-white p-5 print:mb-4 print:rounded-none print:border-black/40">
              <p className="mono-label">{college.name} · {data.hall.name} · Dues reminder</p>
              <p className="mt-3 text-[15px]">To <b>{b.name}</b>, room {b.room}</p>
              <p className="mt-2 text-2xl font-semibold tabular-nums">{rupees(b.due)}</p>
              <p className="text-sm text-[var(--muted-ink)]">{rupeesInWords(b.due)} · as of {asOf}</p>
              <p className="mt-3 text-sm">Please pay at the hall office by cash, cheque or bank transfer. Ignore this if you have already paid.</p>
              {b.email && (
                <a className="no-print mt-3 inline-block text-sm text-[var(--accent-ink)]"
                  href={`mailto:${encodeURIComponent(b.email)}?subject=${encodeURIComponent(`Hall dues: ${rupees(b.due)}`)}&body=${encodeURIComponent(message(b.name, b.due))}`}>Email</a>
              )}
            </article>
          ))}
        </div>
      ) : <Empty>Nobody in {data.hall.name} owes anything.</Empty>}
    </>
  )
}
