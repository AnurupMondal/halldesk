// Data functions shared by the pages and the MCP tools. Each takes a client from
// withUser(), so Postgres row-level security decides what the caller may see or change.
import type { PoolClient } from 'pg'
import { asSystem } from './db'
import { withRequirements } from './modules'
import { parseRoomRange } from './rooms'

export const ROLES = ['admin', 'controlling_warden', 'hall_warden', 'hall_clerk', 'mess_manager', 'student'] as const
export type Role = (typeof ROLES)[number]
export const ROLE_NAMES: Record<Role, string> = {
  admin: 'College admin',
  controlling_warden: 'Controlling warden',
  hall_warden: 'Hall warden',
  hall_clerk: 'Hall clerk',
  mess_manager: 'Mess manager',
  student: 'Student',
}
export const HALL_ROLES: Role[] = ['hall_warden', 'hall_clerk']

type Db = PoolClient

// Colleges and roles ----------------------------------------------------

export async function createCollege(user: { id: string; name: string; email: string }, name: string) {
  return asSystem(async (c) => {
    const { rows } = await c.query(`insert into colleges(name, modules) values ($1, $2) returning id`, [name.trim(), withRequirements([])])
    await c.query(`insert into memberships(college_id, user_id, role, name, email) values ($1, $2, 'admin', $3, $4)`,
      [rows[0].id, user.id, user.name, user.email])
    return rows[0].id as string
  }, user.id)
}

export async function myColleges(db: Db) {
  const { rows } = await db.query(`
    select c.id, c.name, c.setup_done, array_agg(distinct m.role) as roles
    from colleges c join memberships m on m.college_id = c.id and m.user_id = app.uid()
    group by c.id order by c.name`)
  return rows as { id: string; name: string; setup_done: boolean; roles: Role[] }[]
}

export async function myRoles(db: Db, collegeId: string) {
  const { rows } = await db.query(`select role, hall_id, mess_id from memberships where college_id = $1 and user_id = app.uid()`, [collegeId])
  return rows as { role: Role; hall_id: string | null; mess_id: string | null }[]
}

export async function getCollege(db: Db, collegeId: string) {
  const { rows } = await db.query(`select id, name, modules, setup_done, fy_start_month, cheque_offset_x_mm, cheque_offset_y_mm, mess_billing from colleges where id = $1`, [collegeId])
  return rows[0] as { id: string; name: string; modules: string[]; setup_done: boolean; fy_start_month: number; cheque_offset_x_mm: number; cheque_offset_y_mm: number; mess_billing: 'monthly' | 'per_meal' } | undefined
}

export async function updateCollege(db: Db, collegeId: string, patch: { name?: string; modules?: string[]; setup_done?: boolean; cheque_offset_x_mm?: number; cheque_offset_y_mm?: number }) {
  const { rowCount } = await db.query(`
    update colleges set name = coalesce($2, name), modules = coalesce($3, modules), setup_done = coalesce($4, setup_done),
      cheque_offset_x_mm = coalesce($5, cheque_offset_x_mm), cheque_offset_y_mm = coalesce($6, cheque_offset_y_mm)
    where id = $1`, [collegeId, patch.name?.trim() || null, patch.modules ? withRequirements(patch.modules) : null, patch.setup_done ?? null,
    patch.cheque_offset_x_mm ?? null, patch.cheque_offset_y_mm ?? null])
  if (!rowCount) throw new Error('Only the college admin can change settings')
}

// Halls and rooms -------------------------------------------------------

export type HallInput = { name: string; rent_single: number; rent_twin: number; amenity_charge: number; mess_id?: string | null }

export async function listHalls(db: Db, collegeId: string) {
  const { rows } = await db.query(`
    select h.id, h.name, h.rent_single::float, h.rent_twin::float, h.amenity_charge::float, h.mess_id,
           count(r.id)::int as rooms,
           coalesce(sum(case r.type when 'twin' then 2 else 1 end), 0)::int as beds,
           coalesce(sum(app.room_taken(r.id)), 0)::int as occupied,
           coalesce(sum(case when r.out_reason is not null then (case r.type when 'twin' then 2 else 1 end) - app.room_taken(r.id) else 0 end), 0)::int as out_beds
    from halls h left join rooms r on r.hall_id = h.id
    where h.college_id = $1 group by h.id order by h.name`, [collegeId])
  return rows as ({ id: string; rooms: number; beds: number; occupied: number; out_beds: number } & HallInput)[]
}

export async function saveHall(db: Db, collegeId: string, input: HallInput, hallId?: string) {
  const values = [input.name.trim(), input.rent_single, input.rent_twin, input.amenity_charge, input.mess_id || null]
  // mess_id undefined means the form had no mess field (Mess off), so the hall keeps its mess.
  const { rows } = hallId
    ? await db.query(`update halls set name=$3, rent_single=$4, rent_twin=$5, amenity_charge=$6,
        mess_id = case when $8 then $7::uuid else mess_id end where id=$2 and college_id=$1 returning id`, [collegeId, hallId, ...values, input.mess_id !== undefined])
    : await db.query(`insert into halls(college_id, name, rent_single, rent_twin, amenity_charge, mess_id) values ($1,$2,$3,$4,$5,$6) returning id`, [collegeId, ...values])
  if (!rows[0]) throw new Error('Only the college admin can change halls')
  return rows[0].id as string
}

/** Adds rooms; numbers that already exist in the hall are skipped. Returns how many were added. */
export async function addRooms(db: Db, collegeId: string, hallId: string, range: string, type: 'single' | 'twin') {
  const numbers = parseRoomRange(range)
  if (!numbers.length) throw new Error('Give at least one room number')
  const { rowCount } = await db.query(`
    insert into rooms(college_id, hall_id, number, type) select $1, $2, unnest($3::text[]), $4
    on conflict (hall_id, number) do nothing`, [collegeId, hallId, numbers, type])
  return rowCount ?? 0
}

export async function listRooms(db: Db, collegeId: string, opts: { hallId?: string; vacantOnly?: boolean } = {}) {
  const { rows } = await db.query(`
    select * from (
      select r.id, r.number, r.type, r.hall_id, h.name as hall,
             (case r.type when 'twin' then 2 else 1 end) as capacity, app.room_taken(r.id) as taken, r.out_reason, r.out_since
      from rooms r join halls h on h.id = r.hall_id
      where r.college_id = $1 and ($2::uuid is null or r.hall_id = $2)) x
    where not $3 or (taken < capacity and out_reason is null)
    order by hall, length(number), number`, [collegeId, opts.hallId ?? null, !!opts.vacantOnly])
  return rows as { id: string; number: string; type: string; hall_id: string; hall: string; capacity: number; taken: number; out_reason: string | null; out_since: Date | null }[]
}

// Students and allotment ------------------------------------------------

export type AdmissionInput = {
  name: string; email: string; contact_number?: string; permanent_address?: string
  parent_email?: string; admission_note_ref?: string; photo?: Buffer; photo_type?: string
}

/** Admits a student and creates their account invite. */
export async function admitStudent(db: Db, collegeId: string, s: AdmissionInput) {
  const { rows } = await db.query(`
    insert into students(college_id, name, email, contact_number, permanent_address, parent_email, admission_note_ref, photo, photo_type)
    values ($1, $2, lower($3), $4, $5, lower($6), $7, $8, $9) returning id`,
    [collegeId, s.name.trim(), s.email.trim(), s.contact_number || null, s.permanent_address || null,
      s.parent_email?.trim() || null, s.admission_note_ref || null, s.photo ?? null, s.photo_type ?? null])
  const id = rows[0].id as string
  const token = await createInvite(db, collegeId, s.email, 'student', { studentId: id })
  return { id, token }
}

// Contact details and the admission record go to the hall office, wardens, the admin and the
// student themselves. A mess manager also sees residents of the halls they serve, but only
// their names and rooms.
const CONTACT_OK = `(app.can_manage_student(s.college_id, s.id) or s.user_id = app.uid())`

export async function listStudents(db: Db, collegeId: string, opts: { hallId?: string; q?: string; unallotted?: boolean } = {}) {
  const { rows } = await db.query(`
    select s.id, s.name, case when ${CONTACT_OK} then s.email end as email, case when ${CONTACT_OK} then s.contact_number end as contact_number,
           s.user_id is not null as has_account, a.hall_id, h.name as hall, r.number as room
    from students s
    left join allotments a on a.student_id = s.id and a.end_date is null
    left join rooms r on r.id = a.room_id
    left join halls h on h.id = a.hall_id
    where s.college_id = $1
      and ($2::uuid is null or a.hall_id = $2)
      and ($3::text is null or s.name ilike '%' || $3 || '%' or (${CONTACT_OK} and s.email ilike '%' || $3 || '%'))
      and (not $4 or a.id is null)
    order by s.name limit 500`, [collegeId, opts.hallId ?? null, opts.q?.trim() || null, !!opts.unallotted])
  return rows as { id: string; name: string; email: string | null; contact_number: string | null; has_account: boolean; hall_id: string | null; hall: string | null; room: string | null }[]
}

export async function getStudent(db: Db, collegeId: string, studentId: string) {
  const { rows } = await db.query(`
    select s.id, s.name, s.admitted_on, s.user_id is not null as has_account, ${CONTACT_OK} as full_record,
           case when ${CONTACT_OK} then s.email end as email, case when ${CONTACT_OK} then s.contact_number end as contact_number,
           case when ${CONTACT_OK} then s.permanent_address end as permanent_address, case when ${CONTACT_OK} then s.parent_email end as parent_email,
           case when ${CONTACT_OK} then s.admission_note_ref end as admission_note_ref,
           case when ${CONTACT_OK} then s.blood_group end as blood_group, case when ${CONTACT_OK} then s.emergency_contact end as emergency_contact, ${CONTACT_OK} and s.photo is not null as has_photo, s.erased_at
    from students s where s.id = $1 and s.college_id = $2`, [studentId, collegeId])
  if (!rows[0]) return undefined
  const history = await db.query(`
    select a.id, a.start_date, a.end_date, r.number as room, r.type, h.name as hall, h.id as hall_id, a.out_note
    from allotments a join rooms r on r.id = a.room_id join halls h on h.id = a.hall_id
    where a.student_id = $1 order by a.start_date desc, a.end_date desc nulls first`, [studentId])
  const invite = await db.query(`select token, accepted_at from invites where student_id = $1 order by created_at desc limit 1`, [studentId])
  return {
    ...rows[0],
    allotments: history.rows,
    current: history.rows.find((a) => !a.end_date) as { room: string; type: string; hall: string; hall_id: string; start_date: Date } | undefined,
    invite: invite.rows[0] as { token: string; accepted_at: Date | null } | undefined,
  } as {
    id: string; name: string; email: string | null; contact_number: string | null; permanent_address: string | null; full_record: boolean; erased_at: Date | null
    parent_email: string | null; admission_note_ref: string | null; blood_group: string | null; emergency_contact: string | null; admitted_on: Date; has_photo: boolean; has_account: boolean
    allotments: { id: string; start_date: Date; end_date: Date | null; room: string; type: string; hall: string; hall_id: string; out_note: string | null }[]
    current?: { room: string; type: string; hall: string; hall_id: string; start_date: Date }
    invite?: { token: string; accepted_at: Date | null }
  }
}

/** Allots a room. If the student already has one, it is ended today first (a room change). */
export async function allotRoom(db: Db, studentId: string, roomId: string) {
  try {
    await db.query(`update allotments set end_date = current_date where student_id = $1 and end_date is null`, [studentId])
    await db.query(`insert into allotments(student_id, room_id) values ($1, $2)`, [studentId, roomId])
  } catch (e) {
    throw friendly(e) // withUser rolls the whole change back
  }
}

export async function vacateRoom(db: Db, studentId: string, note = '') {
  const { rowCount } = await db.query(`update allotments set end_date = current_date, out_note = nullif(trim($2), '') where student_id = $1 and end_date is null`, [studentId, note.slice(0, 500)])
  if (!rowCount) throw new Error('This student has no room, or you cannot change their allotment')
}

// People and invites ----------------------------------------------------

export async function createInvite(db: Db, collegeId: string, email: string, role: Role, opts: { hallId?: string; studentId?: string; messId?: string } = {}) {
  const { rows } = await db.query(`
    insert into invites(college_id, email, role, hall_id, student_id, mess_id) values ($1, lower($2), $3, $4, $5, $6) returning token`,
    [collegeId, email.trim(), role, opts.hallId ?? null, opts.studentId ?? null, opts.messId ?? null])
  return rows[0].token as string
}

export async function listPeople(db: Db, collegeId: string) {
  const members = await db.query(`
    select m.id, m.name, m.email, m.role, coalesce(h.name, x.name) as hall from memberships m left join halls h on h.id = m.hall_id left join messes x on x.id = m.mess_id
    where m.college_id = $1 and m.role <> 'student' order by m.role, m.name`, [collegeId])
  const invites = await db.query(`
    select i.id, i.email, i.role, i.token, coalesce(h.name, x.name) as hall from invites i left join halls h on h.id = i.hall_id left join messes x on x.id = i.mess_id
    where i.college_id = $1 and i.accepted_at is null and i.role <> 'student' order by i.created_at desc`, [collegeId])
  return { members: members.rows, invites: invites.rows } as {
    members: { id: string; name: string | null; email: string | null; role: Role; hall: string | null }[]
    invites: { id: string; email: string; role: Role; token: string; hall: string | null }[]
  }
}

export async function removeMember(db: Db, collegeId: string, membershipId: string) {
  const { rowCount } = await db.query(`delete from memberships where id = $1 and college_id = $2 and user_id <> app.uid()`, [membershipId, collegeId])
  if (!rowCount) throw new Error('Could not remove that person (you cannot remove yourself)')
}

/** Accepting needs no membership yet, so it runs as the system after checking the email matches. */
export async function acceptInvite(token: string, user: { id: string; name: string; email: string }) {
  return asSystem(async (c) => {
    const { rows } = await c.query(`select * from invites where token = $1 for update`, [token])
    const inv = rows[0]
    if (!inv) throw new Error('This invite link is not valid')
    if (inv.accepted_at) throw new Error('This invite has already been used')
    if (inv.email.toLowerCase() !== user.email.toLowerCase()) throw new Error(`This invite is for ${inv.email}. Sign in with that email address.`)
    await c.query(`
      insert into memberships(college_id, user_id, role, hall_id, mess_id, name, email) values ($1, $2, $3, $4, $5, $6, $7)
      on conflict do nothing`, [inv.college_id, user.id, inv.role, inv.hall_id, inv.mess_id, user.name, user.email])
    if (inv.student_id) await c.query(`update students set user_id = $1 where id = $2`, [user.id, inv.student_id])
    await c.query(`update invites set accepted_at = now() where id = $1`, [inv.id])
    return inv.college_id as string
  }, user.id)
}

export async function getInvite(token: string) {
  return asSystem(async (c) => {
    const { rows } = await c.query(`
      select i.email, i.role, i.accepted_at, c.name as college, coalesce(h.name, x.name) as hall
      from invites i join colleges c on c.id = i.college_id left join halls h on h.id = i.hall_id
      left join messes x on x.id = i.mess_id where i.token = $1`, [token])
    return rows[0] as { email: string; role: Role; accepted_at: Date | null; college: string; hall: string | null } | undefined
  })
}

// Occupancy and audit ---------------------------------------------------

export async function occupancy(db: Db, collegeId: string) {
  const halls = await listHalls(db, collegeId)
  // Vacant means can be allotted now: free beds in rooms that are out of service are counted apart.
  const total = halls.reduce((t, h) => ({ rooms: t.rooms + h.rooms, beds: t.beds + h.beds, occupied: t.occupied + h.occupied, out_beds: t.out_beds + h.out_beds }), { rooms: 0, beds: 0, occupied: 0, out_beds: 0 })
  return {
    halls: halls.map(({ id, name, rooms, beds, occupied, out_beds }) => ({ id, name, rooms, beds, occupied, out_beds, vacant: beds - occupied - out_beds })),
    total: { ...total, vacant: total.beds - total.occupied - total.out_beds },
  }
}

export async function auditLog(db: Db, collegeId: string, limit = 100) {
  const { rows } = await db.query(`
    select a.id, a.at, a.via, a.action, a.entity, a.entity_id, a.details, coalesce(m.name, m.email, a.actor) as actor
    from audit_log a
    left join lateral (select name, email from memberships where user_id = a.actor and college_id = a.college_id limit 1) m on true
    where a.college_id = $1 order by a.id desc limit $2`, [collegeId, Math.min(limit, 500)])
  return rows as { id: string; at: Date; via: string; action: string; entity: string; entity_id: string; details: unknown; actor: string | null }[]
}

// Errors ----------------------------------------------------------------

/** Turns database errors into sentences a person can act on. */
export function friendly(e: unknown): Error {
  const err = e as { code?: string; message?: string; constraint?: string }
  // Our own checks raise 42501 with a sentence; Postgres's own permission errors are not for people.
  if (err.code === '42501') return new Error(err.message && !/permission denied|row-level security/.test(err.message) ? err.message : 'You do not have permission to do that')
  if (err.code === '23505') {
    if (err.constraint === 'one_active_allotment') return new Error('This student already has a room')
    if (err.constraint === 'one_bill_run') return new Error('This month’s bill has already been run for this hall')
    if (err.constraint === 'one_mess_bill') return new Error('This month’s mess bill has already been finalised')
    if (err.constraint === 'one_payout') return new Error('This month’s payout has already been prepared')
    if (err.constraint === 'one_payroll') return new Error('This month’s payroll has already been prepared')
    if (err.constraint === 'staff_leave_pkey') return new Error('That day is already marked as leave')
    if (err.constraint === 'payment_reversals_pkey') return new Error('This payment has already been reversed')
    return new Error('That already exists')
  }
  // Postgres's own check failures name the constraint; ours (raise ... check_violation) are sentences.
  if (err.code === '23514' && err.constraint) return new Error('That value is not allowed')
  if (err.code === '23514' || err.code === 'P0001') return new Error(err.message ?? 'Not allowed')
  if (err.code === '22P02') return new Error('Not found')
  if (err.code === '22007' || err.code === '22008') return new Error('That is not a valid date')
  if (err.code === '23503') return new Error('That refers to something that does not exist')
  if (err.code === '23502') return new Error('Something required is missing')
  // Any other database error would show table and column names: log it, say something plain.
  if (err.code) {
    console.error(e)
    return new Error('Something went wrong and nothing was saved')
  }
  return e instanceof Error ? e : new Error(String(e))
}

// Room change requests ------------------------------------------------------------------

export type RoomRequest = {
  id: string; student_id: string; student: string; hall: string; room: string | null; wants: string; reason: string
  status: 'pending' | 'approved' | 'declined' | 'withdrawn' | 'done'; note: string | null; created_at: Date; decided_at: Date | null; can_decide: boolean
}
/** Room change requests the caller may see; open ones (pending, approved) unless `all`. */
export async function listRoomRequests(db: Db, collegeId: string, opts: { all?: boolean } = {}) {
  const { rows } = await db.query(`
    select q.id, q.student_id, s.name as student, h.name as hall, r.number as room, q.wants, q.reason, q.status, q.note, q.created_at, q.decided_at,
           q.status = 'pending' and (app.has_role(q.college_id, array['admin', 'controlling_warden']) or app.has_hall_role(q.college_id, q.hall_id, array['hall_warden'])) as can_decide
    from room_requests q join students s on s.id = q.student_id join halls h on h.id = q.hall_id
    left join allotments a on a.student_id = q.student_id and a.end_date is null left join rooms r on r.id = a.room_id
    where q.college_id = $1 and ($2 or q.status in ('pending', 'approved'))
    order by q.status = 'pending' desc, q.created_at desc limit 200`, [collegeId, !!opts.all])
  return rows as RoomRequest[]
}
const callH = async <T>(p: Promise<T>) => { try { return await p } catch (e) { throw friendly(e) } }
export const requestRoomChange = async (db: Db, collegeId: string, wants: string, reason: string) =>
  (await callH(db.query(`select app.request_room_change($1, $2, $3) as id`, [collegeId, wants, reason]))).rows[0].id as string
export const decideRoomRequest = (db: Db, id: string, approve: boolean, note: string) => callH(db.query(`select app.decide_room_request($1, $2, $3)`, [id, approve, note]))
export const withdrawRoomRequest = (db: Db, id: string) => callH(db.query(`select app.withdraw_room_request($1)`, [id]))

// Editing a student's details -------------------------------------------------------------

export type StudentEdit = { name: string; contact_number: string; permanent_address: string; parent_email: string; admission_note_ref: string; blood_group?: string; emergency_contact?: string }
/** The hall office or admin corrects a student's record. The email stays: it is how their account was linked. */
export async function updateStudent(db: Db, collegeId: string, studentId: string, s: StudentEdit) {
  const { rowCount } = await callH(db.query(`
    update students set name = $3, contact_number = nullif($4, ''), permanent_address = nullif($5, ''), parent_email = nullif(lower($6), ''), admission_note_ref = nullif($7, ''),
        -- Left out (null) means unchanged: older callers, such as the agent tool, do not send these.
        blood_group = case when $8::text is null then blood_group else nullif($8, '') end,
        emergency_contact = case when $9::text is null then emergency_contact else nullif($9, '') end
    where id = $1 and college_id = $2`,
    [studentId, collegeId, s.name.trim(), s.contact_number.trim(), s.permanent_address.trim(), s.parent_email.trim(), s.admission_note_ref.trim(), s.blood_group ?? null, s.emergency_contact?.trim() ?? null]))
  if (!rowCount) throw new Error('You cannot change this student’s details')
}
export const updateMyContact = (db: Db, collegeId: string, phone: string, address: string) =>
  callH(db.query(`select app.update_my_contact($1, $2, $3)`, [collegeId, phone.trim() || null, address]))

/** Students in the import's column order, so an export can be imported elsewhere. Contact details follow the same masking as the list. */
export async function exportStudents(db: Db, collegeId: string) {
  const masked = (col: string) => `case when ${CONTACT_OK} then s.${col} end as ${col}`
  const { rows } = await db.query(`
    select s.name, ${['email', 'contact_number', 'permanent_address', 'parent_email', 'admission_note_ref'].map(masked).join(', ')},
           h.name as hall, r.number as room, s.user_id is not null as has_account, to_char(s.admitted_on, 'YYYY-MM-DD') as admitted_on
    from students s left join allotments a on a.student_id = s.id and a.end_date is null
    left join rooms r on r.id = a.room_id left join halls h on h.id = a.hall_id
    where s.college_id = $1 and s.erased_at is null order by h.name nulls last, length(r.number), r.number, s.name`, [collegeId])
  return rows as { name: string; email: string | null; contact_number: string | null; permanent_address: string | null; parent_email: string | null;
    admission_note_ref: string | null; hall: string | null; room: string | null; has_account: boolean; admitted_on: string }[]
}
export const eraseStudent = (db: Db, studentId: string) => callH(db.query(`select app.erase_student($1)`, [studentId]))

// Everything the college holds about the signed-in student (India's DPDP Act gives them the right
// to a summary of their personal data). Row-level security limits each table to rows this student
// may already see; secrets and photo bytes are left out.
const MY_TABLES = ['allotments', 'ledger', 'payments', 'leaves', 'skips', 'scans', 'meal_ratings', 'roll_marks', 'late_entries', 'complaints', 'room_requests', 'guest_bookings', 'visitors', 'expected_visits', 'notice_acks', 'parent_links'] as const
// leaves is granted column by column (the parent's token stays hidden), so name its columns.
const LEAVE_COLS = `(select id, student_id, hall_id, from_date, to_date, reason, status, parent_decided_at, decided_by, decided_at, decision_note, out_at, out_by, in_at, in_by, created_at from leaves)`
const HIDE = `- 'photo' - 'token' - 'parent_token' - 'college_id'`
export async function exportMyData(db: Db, collegeId: string) {
  const me = (await db.query(`select to_jsonb(s) ${HIDE} as row from students s where s.id = app.my_student($1)`, [collegeId])).rows[0]?.row
  if (!me) return null
  const out: Record<string, unknown> = { exported_at: new Date().toISOString(), college: (await db.query(`select name from colleges where id = $1`, [collegeId])).rows[0]?.name, student: me }
  for (const t of MY_TABLES) out[t] = (await db.query(`select coalesce(jsonb_agg(to_jsonb(t) ${HIDE}), '[]') as rows from ${t === 'leaves' ? LEAVE_COLS : t} t where t.student_id = $1`, [me.id])).rows[0].rows
  out.updates = (await db.query(`select coalesce(jsonb_agg(to_jsonb(u) ${HIDE} order by u.created_at), '[]') as rows from updates u where u.college_id = $1 and u.user_id = app.uid()`, [collegeId])).rows[0].rows
  return out
}

/** Take a room out of service with a reason, or put it back with reason null. */
export const setRoomService = (db: Db, roomId: string, reason: string | null) => callH(db.query(`select app.set_room_service($1, $2)`, [roomId, reason]))

// Rooms: one room's page ------------------------------------------------

/** A room with who lives there now, who lived there before (and the condition they left it in), and its items. */
export async function getRoom(db: Db, collegeId: string, roomId: string) {
  const { rows } = await db.query(`
    select r.id, r.number, r.type, r.hall_id, h.name as hall, r.out_reason, r.out_since,
           (case r.type when 'twin' then 2 else 1 end) as capacity
    from rooms r join halls h on h.id = r.hall_id where r.college_id = $1 and r.id = $2`, [collegeId, roomId])
  if (!rows[0]) return undefined
  const { rows: stays } = await db.query(`
    select a.id, a.student_id, s.name, a.start_date, a.end_date, a.out_note
    from allotments a join students s on s.id = a.student_id where a.room_id = $1
    order by a.end_date is null desc, a.end_date desc, a.start_date desc limit 50`, [roomId])
  return {
    ...(rows[0] as { id: string; number: string; type: string; hall_id: string; hall: string; out_reason: string | null; out_since: Date | null; capacity: number }),
    stays: stays as { id: string; student_id: string; name: string; start_date: Date; end_date: Date | null; out_note: string | null }[],
    items: await listRoomItems(db, roomId),
  }
}

export async function listRoomItems(db: Db, roomId: string) {
  const { rows } = await db.query(`select id, item, qty, note from room_items where room_id = $1 order by created_at`, [roomId])
  return rows as { id: string; item: string; qty: number; note: string | null }[]
}

export async function addRoomItem(db: Db, roomId: string, item: string, qty: number, note: string) {
  const { rows } = await callH(db.query(`select app.add_room_item($1, $2, $3, $4) as id`, [roomId, item, qty, note]))
  return rows[0].id as string
}

export async function removeRoomItem(db: Db, id: string) {
  await callH(db.query(`select app.remove_room_item($1)`, [id]))
}

export const SCORES = ['', 'Poor', 'Needs work', 'Fair', 'Good', 'Spotless']
export type Inspection = { id: string; on_date: string; score: number; note: string | null; by: string | null }
/** A room's inspections, newest first; RLS limits them to hall staff and the room's residents. */
export async function listInspections(db: Db, roomId: string, limit = 12) {
  const { rows } = await db.query(`select i.id, i.on_date::text, i.score, i.note, app.person_name(i.college_id, i.inspected_by) as by
    from room_inspections i where i.room_id = $1 order by i.on_date desc, i.created_at desc limit $2`, [roomId, limit])
  return rows as Inspection[]
}
export async function inspectRoom(db: Db, roomId: string, score: number, note: string) {
  await callH(db.query(`select app.inspect_room($1, $2, $3)`, [roomId, score, note]))
}
