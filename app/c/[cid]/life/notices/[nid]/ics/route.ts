import { asMe, isUuid, loadCollege } from '@/lib/college'

// iCalendar text: escape \ ; , and newlines (RFC 5545 3.3.11).
const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n')
// shortcut: folds at 70 characters, not 75 octets, so long non-ASCII lines may exceed the limit; calendar apps accept that.
const fold = (line: string) => line.match(/.{1,70}/gu)!.join('\r\n ')
const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')

/** An event notice as a .ics file, to add to a phone calendar. Two hours long unless the notice says otherwise. */
export async function GET(_: Request, { params }: RouteContext<'/c/[cid]/life/notices/[nid]/ics'>) {
  const { cid, nid } = await params
  if (!isUuid(nid) || !(await loadCollege(cid)).on('hall_life')) return new Response('Not found', { status: 404 })
  // RLS decides who may read the notice (its hall's residents and staff, or the whole college).
  const n = await asMe(async (db) => (await db.query(`select id, title, body, event_at, place from notices where id = $1 and college_id = $2 and event_at is not null`, [nid, cid])).rows[0])
  if (!n) return new Response('Not found', { status: 404 })
  const start = new Date(n.event_at)
  const ics = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//HallDesk//Hall events//EN', 'BEGIN:VEVENT',
    `UID:${n.id}@halldesk`, `DTSTAMP:${stamp(new Date())}`, `DTSTART:${stamp(start)}`, `DTEND:${stamp(new Date(start.getTime() + 2 * 3600e3))}`,
    `SUMMARY:${esc(n.title)}`, ...(n.place ? [`LOCATION:${esc(n.place)}`] : []), ...(n.body ? [`DESCRIPTION:${esc(n.body)}`] : []),
    'END:VEVENT', 'END:VCALENDAR', '',
  ].map((l) => (l ? fold(l) : l)).join('\r\n')
  return new Response(ics, { headers: { 'content-type': 'text/calendar; charset=utf-8', 'content-disposition': 'attachment; filename="event.ics"' } })
}
