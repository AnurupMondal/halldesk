// Hall life: notices and events, lost and found, the visitor log and elections.
// Who may read or write each is decided in db/migrations/008_hall_life.sql.
import type { PoolClient } from 'pg'
import { friendly } from './hall'

type Db = PoolClient
const call = async <T>(p: Promise<T>) => { try { return await p } catch (e) { throw friendly(e) } }

// Notices and events ----------------------------------------------------------

export type Notice = { id: string; hall_id: string | null; hall: string | null; title: string; body: string | null; event_at: Date | null; place: string | null; pinned: boolean; expires_on: string | null; by: string | null; created_at: Date; can_edit: boolean
  needs_ack: boolean; acked: boolean; acks: number; audience: number }

/** Current notices (not expired), pinned first; events still to come, soonest first. */
export async function listNotices(db: Db, collegeId: string) {
  const { rows } = await db.query(`
    select n.id, n.hall_id, h.name as hall, n.title, n.body, n.event_at, n.place, n.pinned, n.expires_on::text,
           app.person_name(n.college_id, n.posted_by) as by, n.created_at, app.can_post_notice(n.college_id, n.hall_id) as can_edit,
           n.needs_ack, exists (select 1 from notice_acks k where k.notice_id = n.id and k.student_id = app.my_student(n.college_id)) as acked,
           -- Row-level security: a student counts only their own confirmation; those who post see all.
           -- Audience: current residents (of the hall, or the college) who have joined the app, as in app.notice_readers.
           (select count(*) from notice_acks k join allotments a on a.student_id = k.student_id and a.end_date is null join students s on s.id = a.student_id
            where k.notice_id = n.id and a.college_id = n.college_id and (n.hall_id is null or a.hall_id = n.hall_id) and s.user_id is not null)::int as acks,
           (select count(*) from allotments a join students s on s.id = a.student_id
            where a.end_date is null and a.college_id = n.college_id and (n.hall_id is null or a.hall_id = n.hall_id) and s.user_id is not null)::int as audience
    from notices n left join halls h on h.id = n.hall_id
    where n.college_id = $1 and (n.expires_on is null or n.expires_on >= app.today())
      and (n.event_at is null or n.event_at >= now() - interval '1 day')
    order by n.event_at is not null, n.pinned desc, n.event_at, n.created_at desc limit 200`, [collegeId])
  return rows as Notice[]
}

export type NoticeInput = { hall_id?: string | null; title: string; body?: string; event_at?: string | null; place?: string; pinned?: boolean; expires_on?: string | null; needs_ack?: boolean }

export async function postNotice(db: Db, collegeId: string, n: NoticeInput) {
  if (!n.title.trim()) throw new Error('Give it a title')
  const { rows } = await call(db.query(`
    insert into notices (college_id, hall_id, title, body, event_at, place, pinned, expires_on, needs_ack)
    values ($1, $2, $3, nullif($4, ''), $5::timestamptz, nullif($6, ''), $7, $8::date, $9) returning id`,
    [collegeId, n.hall_id || null, n.title.trim(), n.body?.trim() ?? '', n.event_at || null, n.place?.trim() ?? '', !!n.pinned, n.expires_on || null, !!n.needs_ack]))
  return rows[0].id as string
}

export async function removeNotice(db: Db, id: string) {
  const { rowCount } = await call(db.query(`delete from notices where id = $1`, [id]))
  if (!rowCount) throw new Error('You cannot take down this notice')
}

// Lost and found --------------------------------------------------------------

export type LostItem = { id: string; kind: 'lost' | 'found'; title: string; details: string | null; place: string | null; has_photo: boolean; resolved_at: Date | null; by: string | null; mine: boolean; created_at: Date }

export async function listLostFound(db: Db, collegeId: string) {
  const { rows } = await db.query(`
    select id, kind, title, details, place, photo is not null as has_photo, resolved_at, app.person_name(college_id, posted_by) as by,
           posted_by = app.uid() as mine, created_at
    from lost_found where college_id = $1 and (resolved_at is null or resolved_at > now() - interval '14 days')
    order by resolved_at is not null, created_at desc limit 200`, [collegeId])
  return rows as LostItem[]
}

export async function postLostFound(db: Db, collegeId: string, i: { kind: string; title: string; details?: string; place?: string; photo?: Buffer; photo_type?: string }) {
  if (!['lost', 'found'].includes(i.kind)) throw new Error('Say whether it was lost or found')
  if (!i.title.trim()) throw new Error('Say what it is')
  if (i.photo && !['image/jpeg', 'image/png', 'image/webp'].includes(i.photo_type ?? '')) throw new Error('The photo must be a JPEG, PNG or WebP image')
  const { rows } = await call(db.query(`
    insert into lost_found (college_id, kind, title, details, place, photo, photo_type) values ($1, $2, $3, nullif($4, ''), nullif($5, ''), $6, $7) returning id`,
    [collegeId, i.kind, i.title.trim(), i.details?.trim() ?? '', i.place?.trim() ?? '', i.photo ?? null, i.photo ? i.photo_type : null]))
  return rows[0].id as string
}

export async function resolveLostFound(db: Db, id: string) {
  const { rowCount } = await call(db.query(`update lost_found set resolved_at = now() where id = $1 and resolved_at is null`, [id]))
  if (!rowCount) throw new Error('Only whoever posted it, or the hall office, can mark it returned')
}

export async function lostFoundPhoto(db: Db, id: string) {
  const { rows } = await db.query(`select photo, photo_type from lost_found where id = $1 and photo is not null`, [id])
  return rows[0] as { photo: Buffer; photo_type: string } | undefined
}

// Visitor log -----------------------------------------------------------------

export type Visit = { id: string; hall_id: string; hall: string; name: string; phone: string | null; student: string | null; purpose: string | null; in_at: Date; out_at: Date | null; by: string | null }

export async function listVisits(db: Db, collegeId: string, opts: { inside?: boolean; day?: string } = {}) {
  const { rows } = await db.query(`
    select v.id, v.hall_id, h.name as hall, v.name, v.phone, s.name as student, v.purpose, v.in_at, v.out_at, app.person_name(v.college_id, v.recorded_by) as by
    from visitors v join halls h on h.id = v.hall_id left join students s on s.id = v.student_id
    where v.college_id = $1 and ($2::boolean is not true or v.out_at is null)
      and ($3::date is null or (v.in_at at time zone 'Asia/Kolkata')::date = $3::date)
    order by v.in_at desc limit 300`, [collegeId, opts.inside ?? null, opts.day ?? null])
  return rows as Visit[]
}

export async function logVisit(db: Db, collegeId: string, v: { hall_id: string; name: string; phone?: string; student_id?: string | null; purpose?: string }) {
  if (!v.name.trim()) throw new Error('Give the visitor’s name')
  const { rows } = await call(db.query(`
    insert into visitors (college_id, hall_id, name, phone, student_id, purpose) values ($1, $2, $3, nullif($4, ''), $5, nullif($6, '')) returning id`,
    [collegeId, v.hall_id, v.name.trim(), v.phone?.trim() ?? '', v.student_id || null, v.purpose?.trim() ?? '']))
  return rows[0].id as string
}

export async function signOutVisit(db: Db, id: string) {
  const { rowCount } = await call(db.query(`update visitors set out_at = now() where id = $1 and out_at is null`, [id]))
  if (!rowCount) throw new Error('Already signed out, or not a visitor to your hall')
}

// Elections -------------------------------------------------------------------

export type Election = { id: string; title: string; scope: string; hall_id: string | null; mess_id: string | null; opens_at: Date; closes_at: Date; state: 'upcoming' | 'open' | 'closed'; can_run: boolean; can_vote: boolean }

const ELECTION = `
  e.id, e.title, e.hall_id, e.mess_id, e.opens_at, e.closes_at,
  coalesce(h.name, m.name || ' committee', 'Whole college') as scope,
  case when now() < e.opens_at then 'upcoming' when now() < e.closes_at then 'open' else 'closed' end as state,
  app.can_run_election(e.college_id, e.hall_id) as can_run, app.can_i_vote(e.id) as can_vote`

export async function listElections(db: Db, collegeId: string) {
  const { rows } = await db.query(`
    select ${ELECTION} from elections e left join halls h on h.id = e.hall_id left join messes m on m.id = e.mess_id
    where e.college_id = $1 order by e.closes_at < now(), e.opens_at desc limit 50`, [collegeId])
  return rows as Election[]
}

export async function getElection(db: Db, id: string) {
  const { rows } = await db.query(`
    select ${ELECTION}, e.college_id from elections e left join halls h on h.id = e.hall_id left join messes m on m.id = e.mess_id where e.id = $1`, [id])
  const e = rows[0] as (Election & { college_id: string }) | undefined
  if (!e) return undefined
  const { rows: candidates } = await db.query(`
    select k.id, k.post, k.statement, k.name from candidates k where k.election_id = $1 order by k.post, k.name`, [id])
  const voted = (await db.query(`select app.my_votes($1) as post`, [id])).rows.map((r) => r.post as string)
  const { rows: [turnout] } = await db.query(`select * from app.turnout($1)`, [id])
  const results = e.state === 'closed'
    ? new Map((await db.query(`select candidate_id, votes from app.election_results($1)`, [id])).rows.map((r) => [r.candidate_id as string, r.votes as number]))
    : null
  return {
    ...e, voted, turnout: turnout as { voters: number; voted: number },
    candidates: candidates.map((k) => ({ ...k, votes: results?.get(k.id) ?? null })) as { id: string; post: string; statement: string | null; name: string; votes: number | null }[],
  }
}

export async function createElection(db: Db, collegeId: string, e: { hall_id?: string | null; mess_id?: string | null; title: string; opens_at: string; closes_at: string }) {
  const { rows } = await call(db.query(`select app.create_election($1, $2, $3, $4, $5::timestamptz, $6::timestamptz) as id`,
    [collegeId, e.hall_id || null, e.mess_id || null, e.title, e.opens_at || null, e.closes_at || null]))
  return rows[0].id as string
}

export const addCandidate = async (db: Db, electionId: string, post: string, studentId: string, statement?: string) =>
  (await call(db.query(`select app.add_candidate($1, $2, $3, $4) as id`, [electionId, post, studentId, statement ?? null]))).rows[0].id as string

export const castVote = (db: Db, candidateId: string) => call(db.query(`select app.cast_vote($1)`, [candidateId]))

// Guest rooms -------------------------------------------------------------------------------

export type GuestRoom = { id: string; hall_id: string; hall: string; name: string; nightly_rate: number; active: boolean }
export async function listGuestRooms(db: Db, collegeId: string) {
  const { rows } = await db.query(`
    select g.id, g.hall_id, h.name as hall, g.name, g.nightly_rate::float, g.active
    from guest_rooms g join halls h on h.id = g.hall_id where g.college_id = $1 order by h.name, g.name`, [collegeId])
  return rows as GuestRoom[]
}
export async function addGuestRoom(db: Db, collegeId: string, hallId: string, name: string, rate: number) {
  return (await call(db.query(`insert into guest_rooms (college_id, hall_id, name, nightly_rate) values ($1, $2, $3, $4) returning id`, [collegeId, hallId, name.trim(), rate]))).rows[0].id as string
}
export type GuestBooking = {
  id: string; room: string; hall: string; hall_id: string; student: string; student_id: string; guest_name: string; relation: string; guest_phone: string | null
  from_date: string; to_date: string; fee: number; status: 'requested' | 'confirmed' | 'declined' | 'cancelled'; note: string | null; paid_on: string | null; paid_ref: string | null
}
/** Bookings the caller can see: the hall office sees its halls', a student their own. Open ones (not ended, not declined or cancelled) unless `all`. */
export async function listGuestBookings(db: Db, collegeId: string, opts: { all?: boolean } = {}) {
  const { rows } = await db.query(`
    select b.id, g.name as room, h.name as hall, b.hall_id, s.name as student, b.student_id, b.guest_name, b.relation, b.guest_phone,
           to_char(b.from_date, 'YYYY-MM-DD') as from_date, to_char(b.to_date, 'YYYY-MM-DD') as to_date, b.fee::float, b.status, b.note,
           to_char(b.paid_on, 'YYYY-MM-DD') as paid_on, b.paid_ref
    from guest_bookings b join guest_rooms g on g.id = b.guest_room_id join halls h on h.id = b.hall_id join students s on s.id = b.student_id
    where b.college_id = $1 and ($2 or (b.status in ('requested', 'confirmed') and b.to_date >= app.today()))
    order by b.from_date, b.created_at limit 300`, [collegeId, !!opts.all])
  return rows as GuestBooking[]
}
export const requestGuestRoom = async (db: Db, b: { room: string; guest: string; relation: string; phone: string; from: string; to: string }) =>
  (await call(db.query(`select app.request_guest_room($1, $2, $3, $4, $5, $6) as id`, [b.room, b.guest, b.relation, b.phone, b.from, b.to]))).rows[0].id as string
export const decideGuestBooking = (db: Db, id: string, confirm: boolean, note: string) => call(db.query(`select app.decide_guest_booking($1, $2, $3)`, [id, confirm, note]))
export const cancelGuestBooking = (db: Db, id: string) => call(db.query(`select app.cancel_guest_booking($1)`, [id]))
export const markGuestPaid = (db: Db, id: string, ref: string) => call(db.query(`select app.mark_guest_paid($1, $2)`, [id, ref]))

export const ackNotice = (db: Db, id: string) => call(db.query(`select app.ack_notice($1)`, [id]))
export async function noticeReaders(db: Db, id: string) {
  const { rows } = await call(db.query(`select * from app.notice_readers($1)`, [id]))
  return rows as { student_id: string; name: string; hall: string; room: string; acked_at: Date | null }[]
}

// Expected visitors ---------------------------------------------------------------------------

export type ExpectedVisit = { id: string; student_id: string; student: string; room: string | null; hall_id: string; name: string; phone: string | null; on_date: string; note: string | null; arrived: boolean; cancelled: boolean }

/** Expected visits the caller can see: the hall office for its halls, a student their own. From today on unless a day is given. */
export async function listExpected(db: Db, collegeId: string, opts: { day?: string } = {}) {
  const { rows } = await db.query(`
    select e.id, e.student_id, s.name as student, e.hall_id, e.name, e.phone, to_char(e.on_date, 'YYYY-MM-DD') as on_date, e.note,
           e.visit_id is not null as arrived, e.cancelled_at is not null as cancelled,
           (select r.number from allotments a join rooms r on r.id = a.room_id where a.student_id = e.student_id and a.end_date is null) as room
    from expected_visits e join students s on s.id = e.student_id
    where e.college_id = $1 and (case when $2::date is null then e.on_date >= app.today() else e.on_date = $2::date end)
    order by e.on_date, e.created_at`, [collegeId, opts.day ?? null])
  return rows as ExpectedVisit[]
}
export const expectVisitor = async (db: Db, collegeId: string, v: { name: string; phone: string; on: string; note: string }) =>
  (await call(db.query(`select app.expect_visitor($1, $2, $3, $4, $5) as id`, [collegeId, v.name, v.phone, v.on, v.note]))).rows[0].id as string
export const cancelExpected = (db: Db, id: string) => call(db.query(`select app.cancel_expected_visit($1)`, [id]))
export const arriveExpected = async (db: Db, id: string) => (await call(db.query(`select app.arrive_expected_visit($1) as id`, [id]))).rows[0].id as string
