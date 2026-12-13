import { notFound } from 'next/navigation'
import { FilterSelect } from '@/components/filters'
import { GlassButton } from '@/components/liquid-glass'
import { PrintButton } from '@/components/print-button'
import { asMe, loadCollege } from '@/lib/college'
import { listComplaints } from '@/lib/complaints'
import { listHalls } from '@/lib/hall'
import { listGuestBookings, listVisits } from '@/lib/life'
import { addDays, dayName, headcount, listLeaves, MEAL_NAMES, rollSheet } from '@/lib/meals'
import { today } from '@/lib/money'
import { listParcels } from '@/lib/parcels'
import { listUpkeep } from '@/lib/upkeep'

const time = (d: Date) => new Date(d).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })
const ageDays = (d: Date) => Math.floor((Date.now() - new Date(d).getTime()) / 864e5)

/** The hall office's morning sheet: one printable page of what needs eyes today. */
export default async function MorningReport({ params, searchParams }: PageProps<'/c/[cid]/report'>) {
  const { cid } = await params
  const sp = await searchParams
  const { college, has, hallIds, on } = await loadCollege(cid)
  const halls = (await asMe((db) => listHalls(db, cid))).filter((h) => has('admin', 'controlling_warden') || (hallIds.includes(h.id) && has('hall_warden', 'hall_clerk')))
  if (!halls.length) notFound()
  const hall = halls.find((h) => h.id === sp.hall) ?? halls[0]
  const t = today(), lastNight = addDays(t, -1)

  const data = await asMe(async (db) => ({
    roll: on('leave') ? await rollSheet(db, hall.id, lastNight) : null,
    leaves: on('leave') ? (await listLeaves(db, cid, { open: true })).filter((l) => l.hall === hall.name && l.status === 'approved' && l.out_at && !l.in_at) : [],
    visitors: on('hall_life') ? (await listVisits(db, cid, { inside: true })).filter((v) => v.hall_id === hall.id) : [],
    complaints: on('complaints') ? (await listComplaints(db, cid, { status: 'active' })).filter((c) => c.hall === hall.name) : [],
    guests: on('hall_life') ? (await listGuestBookings(db, cid)).filter((b) => b.hall_id === hall.id && b.status === 'confirmed' && b.from_date <= t && t < b.to_date) : [],
    parcels: on('hall_life') ? (await listParcels(db, cid)).filter((p) => p.hall === hall.name && !p.collected_at) : [],
    upkeep: (await listUpkeep(db, cid)).filter((u) => u.hall_id === hall.id && (u.days_left == null || u.days_left <= 7)),
    meals: on('mess') && hall.mess_id ? (await headcount(db, hall.mess_id, t, 1).catch(() => [])) : [],
  }))
  const absent = data.roll?.lines.filter((l) => l.status === 'absent') ?? []
  const overdue = data.leaves.filter((l) => l.to_date < t)
  const away = data.leaves.filter((l) => l.to_date >= t)

  return (
    <article className="mx-auto max-w-[210mm] bg-white p-10 text-[14px] leading-relaxed shadow-sm print:p-0 print:shadow-none">
      <div className="no-print mb-6 flex flex-wrap items-center justify-between gap-3">
        {halls.length > 1 ? (
          <form className="flex gap-2">
            <FilterSelect name="hall" label="Hall" value={hall.id} options={halls.map((h) => ({ value: h.id, label: h.name }))} />
            <GlassButton type="submit" size="lg">Show</GlassButton>
          </form>
        ) : <span />}
        <PrintButton />
      </div>
      <header className="mb-6 border-b border-black pb-3">
        <div className="text-xl font-semibold tracking-tight">{hall.name} · morning report</div>
        <div className="text-[var(--muted-ink)]">{college.name} · {dayName(t)} · printed {time(new Date())}</div>
      </header>

      <Section title="Rooms">{hall.occupied} of {hall.beds} beds taken · {hall.beds - hall.occupied - hall.out_beds} free{hall.out_beds ? ` · ${hall.out_beds} out of service` : ''}</Section>

      {data.roll && (
        <Section title={`Roll call, night of ${dayName(lastNight)}`}>
          {data.roll.taken
            ? <>{data.roll.lines.filter((l) => l.status === 'present').length} present · {absent.length} absent · {data.roll.lines.filter((l) => l.status === 'on_leave').length} on leave
                {absent.length > 0 && <List items={absent.map((l) => `${l.name}, room ${l.room}`)} />}</>
            : <b>Not taken.</b>}
        </Section>
      )}

      {data.roll && (
        <Section title="On leave">
          {overdue.length > 0 && <><b>Late back: {overdue.length}</b><List items={overdue.map((l) => `${l.student}${l.room ? `, room ${l.room}` : ''}: due back ${dayName(l.to_date)}`)} /></>}
          {away.length ? <>{away.length} away<List items={away.map((l) => `${l.student}${l.room ? `, room ${l.room}` : ''}: back ${dayName(l.to_date)}`)} /></> : overdue.length ? null : 'Nobody is away.'}
        </Section>
      )}

      {on('hall_life') && (
        <Section title="Guests staying tonight">
          {data.guests.length ? <List items={data.guests.map((b) => `${b.guest_name} (${b.relation} of ${b.student}), ${b.room}, leaving ${dayName(b.to_date)}${b.paid_on ? '' : ' · fee not paid'}`)} /> : 'None.'}
        </Section>
      )}
      {on('hall_life') && (
        <Section title="Visitors still signed in">
          {data.visitors.length ? <List items={data.visitors.map((v) => `${v.name}${v.student ? ` to see ${v.student}` : ''}, in since ${time(v.in_at)}`)} /> : 'None.'}
        </Section>
      )}
      {on('complaints') && (
        <Section title={`Open complaints · ${data.complaints.length}`}>
          {data.complaints.length ? <List items={data.complaints.map((c) => `${c.title} (${c.student}${c.room ? `, room ${c.room}` : ''}) · ${c.status === 'open' ? 'no action yet' : 'in progress'} · ${ageDays(c.created_at)} days`)} /> : 'None.'}
        </Section>
      )}
      {on('hall_life') && (
        <Section title={`Parcels at the desk · ${data.parcels.length}`}>
          {data.parcels.length ? <List items={data.parcels.map((p) => `${p.student}${p.room ? `, room ${p.room}` : ''}: ${[p.carrier, p.note].filter(Boolean).join(', ') || 'parcel'} · ${ageDays(p.arrived_at)} days`)} /> : 'None.'}
        </Section>
      )}
      {data.upkeep.length > 0 && (
        <Section title="Upkeep due this week">
          <List items={data.upkeep.map((u) => `${u.name}: ${u.days_left == null ? 'never recorded' : u.days_left < 0 ? `${-u.days_left} days overdue` : u.days_left === 0 ? 'due today' : `due in ${u.days_left} days`}`)} />
        </Section>
      )}
      {data.meals.length > 0 && (
        <Section title="Mess today (whole mess)">{data.meals.map((m) => `${MEAL_NAMES[m.meal]} ${m.expected}`).join(' · ')}</Section>
      )}
    </article>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return <section className="mb-5 break-inside-avoid"><h2 className="mono-label mb-1">{title}</h2><div>{children}</div></section>
}
function List({ items }: { items: string[] }) {
  return <ul className="mt-1 list-disc pl-5">{items.map((x, i) => <li key={i}>{x}</li>)}</ul>
}
