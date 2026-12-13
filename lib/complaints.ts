// Complaints and Action Taken Reports. Writes call the checked functions in
// db/migrations/005_complaints.sql; who sees what is decided there, not here.
import type { PoolClient } from 'pg'
import { friendly } from './hall'

type Db = PoolClient
const call = async <T>(p: Promise<T>) => { try { return await p } catch (e) { throw friendly(e) } }

export const CATEGORIES = { repair: 'Repair', mess: 'Mess food or hygiene', staff: 'Staff behaviour', other: 'Something else' } as const
export type Category = keyof typeof CATEGORIES
export const STATUSES = { open: 'Open', in_progress: 'In progress', closed: 'Closed' } as const
export type Status = keyof typeof STATUSES

export type Complaint = {
  id: string; student: string; student_id: string; hall: string; room: string | null; category: Category; title: string; details: string | null
  has_photo: boolean; status: Status; created_at: Date; closed_at: Date | null; assigned_to: string | null; atrs: number; mine: boolean
}

const COLUMNS = `
  x.id, coalesce(s.name, 'Former resident') as student, x.student_id, h.name as hall, x.category, x.title, x.details, x.photo is not null as has_photo,
  x.status, x.created_at, x.closed_at, x.assigned_to, (s.user_id is not distinct from app.uid()) as mine,
  (select r.number from allotments a join rooms r on r.id = a.room_id where a.student_id = x.student_id and a.end_date is null) as room,
  (select count(*)::int from atrs t where t.complaint_id = x.id) as atrs`

export async function listComplaints(db: Db, collegeId: string, opts: { status?: Status | 'active' } = {}) {
  const { rows } = await db.query(`
    select ${COLUMNS} from complaints x left join students s on s.id = x.student_id join halls h on h.id = x.hall_id
    where x.college_id = $1 and ($2::text is null or ($2 = 'active' and x.status <> 'closed') or x.status = $2)
    order by (x.status = 'closed'), x.created_at desc limit 300`, [collegeId, opts.status ?? null])
  return rows as Complaint[]
}

export async function getComplaint(db: Db, id: string) {
  const { rows } = await db.query(`
    select ${COLUMNS}, x.college_id, app.can_answer_complaint(x) as can_answer
    from complaints x left join students s on s.id = x.student_id join halls h on h.id = x.hall_id where x.id = $1`, [id])
  if (!rows[0]) return undefined
  const { rows: atrs } = await db.query(`
    select id, body, status_after, created_at, app.person_name(college_id, created_by) as by
    from atrs where complaint_id = $1 order by created_at`, [id])
  return { ...(rows[0] as Complaint & { college_id: string; can_answer: boolean }), reports: atrs as { id: string; body: string; status_after: Status; created_at: Date; by: string | null }[] }
}

export async function fileComplaint(db: Db, collegeId: string, c: { category: string; title: string; details?: string; photo?: Buffer; photo_type?: string }) {
  const { rows } = await call(db.query(`select app.file_complaint($1, $2, $3, $4, $5, $6) as id`,
    [collegeId, c.category, c.title, c.details ?? null, c.photo ?? null, c.photo_type ?? null]))
  return rows[0].id as string
}

export async function postAtr(db: Db, complaintId: string, body: string, status: string) {
  const { rows } = await call(db.query(`select app.post_atr($1, $2, $3) as id`, [complaintId, body, status]))
  return rows[0].id as string
}

export async function assignComplaint(db: Db, complaintId: string, who: string) {
  await call(db.query(`select app.assign_complaint($1, $2)`, [complaintId, who]))
}

export async function complaintPhoto(db: Db, id: string) {
  const { rows } = await db.query(`select photo, photo_type from complaints where id = $1 and photo is not null`, [id])
  return rows[0] as { photo: Buffer; photo_type: string } | undefined
}
