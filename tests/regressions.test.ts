// Regressions for bugs found in review: each test failed before its fix.
import { afterAll, beforeAll, expect, it } from 'vitest'
import { pool, withUser } from '@/lib/db'
import { migrate } from '@/lib/migrate'
import { MODULES } from '@/lib/modules'
import * as hall from '@/lib/hall'
import * as money from '@/lib/money'
import * as meals from '@/lib/meals'

const admin = { id: 'r-admin', name: 'Asha Admin', email: 'asha@example.test' }
const clerk = { id: 'r-clerk', name: 'Ravi Clerk', email: 'ravi@example.test' }
const cook = { id: 'r-cook', name: 'Kumar Mess', email: 'kumar@example.test' }
const kid = { id: 'r-kid', name: 'Anil', email: 'anil.secret@example.test' }
const now = new Date()
const month = new Date(Date.UTC(now.getFullYear(), now.getMonth() - 1, 1)).toISOString().slice(0, 10)
const day = (n: number) => `${month.slice(0, 8)}${String(n).padStart(2, '0')}`
let college = '', nilgiri = '', other = '', mess = '', anil = '', bina = ''
const as = <T>(u: { id: string }, fn: Parameters<typeof withUser<T>>[2]) => withUser(u.id, 'web', fn)

beforeAll(async () => {
  await pool.query('drop schema if exists public cascade; drop schema if exists app cascade; create schema public;')
  await migrate(pool)
  college = await hall.createCollege(admin, 'Regression College')
  await withUser(admin.id, 'web', (db) => hall.updateCollege(db, college, { modules: MODULES.map((x) => x.key) }))
  await as(admin, async (db) => {
    mess = await money.saveMess(db, college, { name: 'Central Mess', monthly_rate: 3100, payee_name: 'K' })
    nilgiri = await hall.saveHall(db, college, { name: 'Nilgiri', rent_single: 4000, rent_twin: 3000, amenity_charge: 600, mess_id: mess })
    other = await hall.saveHall(db, college, { name: 'Other', rent_single: 4000, rent_twin: 3000, amenity_charge: 600, mess_id: mess })
    await hall.addRooms(db, college, nilgiri, '101-102', 'single')
    await hall.addRooms(db, college, other, '501-502', 'single')
    anil = (await hall.admitStudent(db, college, { name: 'Anil', email: kid.email })).id
    bina = (await hall.admitStudent(db, college, { name: 'Bina', email: 'bina@example.test' })).id
  })
  const add = (u: { id: string; name: string }, role: string, hallId: string | null, messId: string | null = null) =>
    pool.query(`insert into memberships(college_id, user_id, role, hall_id, mess_id, name) values ($1,$2,$3,$4,$5,$6)`, [college, u.id, role, hallId, messId, u.name])
  await add(clerk, 'hall_clerk', nilgiri); await add(cook, 'mess_manager', null, mess); await add(kid, 'student', null)
  await pool.query(`update students set user_id = $1 where id = $2`, [kid.id, anil])
  const room = async (n: string) => (await pool.query(`select id from rooms where number = $1`, [n])).rows[0].id
  await pool.query(`insert into allotments(student_id, room_id, start_date) values ($1, $2, $3)`, [anil, await room('101'), day(1)])
  // Bina: nilgiri days 1-5, gone, back in Other from 20th; approved leave 3..14 (never marked out)
  await pool.query(`insert into allotments(student_id, room_id, start_date, end_date) values ($1, $2, $3, $4)`, [bina, await room('102'), day(1), day(5)])
  await pool.query(`insert into allotments(student_id, room_id, start_date) values ($1, $2, $3)`, [bina, await room('501'), day(20)])
  await pool.query(`insert into leaves(college_id, student_id, hall_id, from_date, to_date, reason, status) values ($1,$2,$3,$4,$5,'x','approved')`, [college, bina, other, day(3), day(14)])
})
afterAll(() => pool.end())

it('a mess manager cannot find a student by an email hidden from them', async () => {
  expect(await as(cook, (db) => hall.listStudents(db, college, { q: 'anil.secret@' }))).toEqual([])
  expect(await as(cook, (db) => hall.listStudents(db, college, { q: 'Anil' }))).toHaveLength(1)
  expect(await as(clerk, (db) => hall.listStudents(db, college, { q: 'anil.secret@' }))).toHaveLength(1)
})

it('counts rebate only for leave days the student was resident, stay by stay', async () => {
  const [bina] = (await as(cook, (db) => money.messPreview(db, mess, month))).filter((l) => l.name === 'Bina')
  expect(bina.rebate_days).toBe(2)  // leave 3rd-14th; resident 1st-4th and from the 20th
})

it('a shared scorecard link dies when its sharer stops running the mess', async () => {
  const t = await as(cook, (db) => meals.shareScorecard(db, mess))
  expect((await as(admin, (db) => meals.sharedScorecard(db, t))).length).toBeGreaterThan(0)
  await pool.query(`delete from memberships where user_id = $1`, [cook.id])
  expect(await as(admin, (db) => meals.sharedScorecard(db, t))).toEqual([])
  await pool.query(`insert into memberships(college_id, user_id, role, mess_id, name) values ($1, $2, 'mess_manager', $3, $4)`, [college, cook.id, mess, cook.name])
})

it('the hall clerk can still open a receipt after the payer moves to another hall', async () => {
  await as(clerk, (db) => money.finaliseBillRun(db, nilgiri, month))
  const p = await as(clerk, (db) => money.recordPayment(db, anil, { amount: 100, method: 'cash', received_on: day(20) }))
  await pool.query(`update allotments set end_date = current_date where student_id = $1 and end_date is null`, [anil])
  await pool.query(`insert into allotments(student_id, room_id) values ($1, (select id from rooms where number = '502'))`, [anil])
  expect((await as(clerk, (db) => money.receiptRegister(db, college, nilgiri, p.fy))).map((l) => l.payer)).toEqual(['Anil'])
  expect(await as(clerk, (db) => money.getReceipt(db, college, p.id))).toMatchObject({ student: 'Anil', amount: 100 })
})

it('a no-dues certificate sees dues owed to another hall', async () => {
  // Runs after the receipt test: Anil was billed in Nilgiri, paid ₹100, then moved to Other.
  const otherClerk = { id: 'r-clerk2', name: 'Other Clerk' }
  await pool.query(`insert into memberships(college_id, user_id, role, hall_id, name) values ($1, $2, 'hall_clerk', $3, $4)`, [college, otherClerk.id, other, otherClerk.name])
  const c = await as(otherClerk, (db) => money.clearanceOf(db, anil))
  expect(c.due).toBeGreaterThan(0)
  expect(c.stays.map((x) => x.hall)).toEqual(['Nilgiri', 'Other'])
  await expect(as(cook, (db) => money.clearanceOf(db, anil))).rejects.toThrow(/Only the hall office/)
})

it('counts plates by diet, adding up to the headcount', async () => {
  await as(kid, (db) => meals.setMyDiet(db, college, 'jain'))
  await expect(as(cook, (db) => meals.setMyDiet(db, college, 'veg'))).rejects.toThrow(/Only a student/)
  const t = (await pool.query(`select app.today()::text d`)).rows[0].d
  const counts = await as(cook, (db) => meals.dietCounts(db, mess, t))
  const heads = await as(cook, (db) => meals.headcount(db, mess, t, 1))
  for (const h of heads) {
    expect(counts.filter((c) => c.meal === h.meal).reduce((n, c) => n + c.expected, 0)).toBe(h.expected)
    expect(counts.find((c) => c.meal === h.meal && c.diet === 'jain')?.expected).toBe(1)
  }
  expect(heads.length).toBeGreaterThan(0)
})

it('erases a former student’s personal details, including from the audit log', async () => {
  const bina = (await pool.query(`select id from students where name = 'Bina'`)).rows[0].id
  await expect(as(admin, (db) => hall.eraseStudent(db, bina))).rejects.toThrow(/Vacate their room first/)
  await pool.query(`update allotments set end_date = current_date where student_id = $1 and end_date is null`, [bina])
  await expect(as(admin, (db) => hall.eraseStudent(db, bina))).rejects.toThrow(/not billed yet/)

  const { id } = await as(admin, (db) => hall.admitStudent(db, college, { name: 'Chitra', email: 'chitra.private@example.test', contact_number: '98765 12345', parent_email: 'chitra.parent@example.test' }))
  await as(admin, (db) => hall.updateStudent(db, college, id, { name: 'Chitra', contact_number: '98765 99999', permanent_address: 'Secret Street', parent_email: 'chitra.parent@example.test', admission_note_ref: 'C-9' }))
  await expect(as(clerk, (db) => hall.eraseStudent(db, id))).rejects.toThrow(/Only the college admin/)
  await as(admin, (db) => hall.eraseStudent(db, id))
  const s = (await pool.query(`select name, email, contact_number, permanent_address, parent_email, erased_at from students where id = $1`, [id])).rows[0]
  expect(s).toMatchObject({ name: 'Chitra', contact_number: null, permanent_address: null, parent_email: null })
  expect(s.email).toMatch(/^erased-.*@invalid$/)
  expect(s.erased_at).not.toBeNull()
  const leaks = (await pool.query(`select count(*)::int n from audit_log where details::text ~* '(chitra\\.private|chitra\\.parent|Secret Street|98765 99999)'`)).rows[0].n
  expect(leaks).toBe(0)
  expect((await pool.query(`select count(*)::int n from audit_log where entity = 'students' and entity_id = $1`, [id])).rows[0].n).toBeGreaterThan(2)
  expect((await pool.query(`select count(*)::int n from invites where student_id = $1`, [id])).rows[0].n).toBe(0)
  await expect(pool.query(`update audit_log set details = '{}' where entity = 'students'`)).rejects.toThrow(/cannot be changed/)
  await expect(as(admin, (db) => hall.eraseStudent(db, id))).rejects.toThrow(/Already erased/)
})

it('shares a read-only parent page by link, which the student or office can replace or withdraw', async () => {
  const parent = await import('@/lib/parent')
  await expect(as(cook, (db) => parent.makeParentLink(db, anil))).rejects.toThrow(/Only the student or the hall office/)
  const first = await as(kid, (db) => parent.makeParentLink(db, anil))
  expect(first).toMatch(/^[0-9a-f]{64}$/)
  const c = await pool.connect()
  try {
    const v = await parent.parentView(c, first)
    expect(v).toMatchObject({ student: 'Anil', room: { hall: 'Other', room: '502' } })
    expect(v!.due).toBeGreaterThan(0)
    expect(JSON.stringify(v)).not.toContain('anil.secret@')
    const otherClerk = { id: 'r-clerk2' }  // clerk of Other, added in an earlier test
    const second = await as(otherClerk, (db) => parent.makeParentLink(db, anil))
    expect(await parent.parentView(c, first)).toBeNull()
    await as(kid, (db) => parent.revokeParentLink(db, anil))
    expect(await parent.parentView(c, second)).toBeNull()
    await expect(as(kid, (db) => db.query(`select app.parent_view($1)`, [second]))).rejects.toThrow(/permission/)
  } finally { c.release() }
})

it('lets a student download their own data, without secrets or other students', async () => {
  const data = await as(kid, (db) => hall.exportMyData(db, college)) as Record<string, any>
  expect(data.student.name).toBe('Anil')
  const text = JSON.stringify(data)
  expect(text).not.toMatch(/"(photo|token|parent_token)"/)
  expect(data.allotments.length).toBeGreaterThan(0)
  expect(data.ledger.every((l: any) => l.student_id === data.student.id)).toBe(true)
  expect(await as(cook, (db) => hall.exportMyData(db, college))).toBeNull()
})

it('an admin cannot put a guest room in another college’s hall', async () => {
  const life = await import('@/lib/life')
  const other = (await pool.query(`select id from halls where college_id <> $1 limit 1`, [college])).rows[0]
  if (!other) {
    const c2 = (await pool.query(`insert into colleges (name, modules) values ('Elsewhere', '{hall_life}') returning id`)).rows[0].id
    await pool.query(`insert into halls (college_id, name) values ($1, 'Far Hall')`, [c2])
  }
  const far = (await pool.query(`select id from halls where college_id <> $1 limit 1`, [college])).rows[0].id
  await expect(as(admin, (db) => life.addGuestRoom(db, college, far, 'G9', 500))).rejects.toThrow()
  expect((await pool.query(`select count(*)::int n from guest_rooms where hall_id = $1`, [far])).rows[0].n).toBe(0)
})

it('does not allot a room that is out of service, and stops counting it as vacant', async () => {
  const h = (await pool.query(`select id from halls where college_id = $1 and name = 'Other'`, [college])).rows[0].id
  await as(admin, (db) => hall.addRooms(db, college, h, '777', 'single'))
  const room = (await pool.query(`select id from rooms where hall_id = $1 and number = '777'`, [h])).rows[0].id
  const before = (await as(admin, (db) => hall.occupancy(db, college))).total.vacant
  await expect(as(kid, (db) => hall.setRoomService(db, room, 'Ceiling leak'))).rejects.toThrow(/Only the hall office/)
  await as(admin, (db) => hall.setRoomService(db, room, 'Ceiling leak'))
  const after = await as(admin, (db) => hall.occupancy(db, college))
  expect(after.total.vacant).toBe(before - 1)
  expect(after.total.out_beds).toBe(1)
  expect((await as(admin, (db) => hall.listRooms(db, college, { vacantOnly: true }))).some((r) => r.id === room)).toBe(false)
  const { id } = await as(admin, (db) => hall.admitStudent(db, college, { name: 'Dev', email: 'dev@example.test' }))
  await expect(as(admin, (db) => hall.allotRoom(db, id, room))).rejects.toThrow(/out of service: Ceiling leak/)
  await as(admin, (db) => hall.setRoomService(db, room, null))
  await as(admin, (db) => hall.allotRoom(db, id, room))
})

it('keeps a late-entry register the student and their parent can see', async () => {
  const meals = await import('@/lib/meals')
  const parent = await import('@/lib/parent')
  const at = new Date(Date.now() - 2 * 3600e3)
  await expect(as(kid, (db) => meals.recordLateEntry(db, anil, at, 'Bus was late'))).rejects.toThrow(/Only the hall office/)
  await expect(as(admin, (db) => meals.recordLateEntry(db, anil, new Date(Date.now() + 3600e3), ''))).rejects.toThrow(/last seven days/)
  const id = await as(admin, (db) => meals.recordLateEntry(db, anil, at, 'Bus was late'))
  const mine = await as(kid, (db) => meals.listLateEntries(db, college))
  expect(mine).toHaveLength(1)
  expect(mine[0]).toMatchObject({ student: 'Anil', reason: 'Bus was late', times_30: 1 })
  expect((await as(cook, (db) => meals.listLateEntries(db, college)))).toHaveLength(0)
  const token = await as(kid, (db) => parent.makeParentLink(db, anil))
  const c = await pool.connect()
  try { expect((await parent.parentView(c, token))!.late).toHaveLength(1) } finally { c.release() }
  const { listUpdates } = await import('@/lib/updates')
  expect((await as(kid, (db) => listUpdates(db, college))).map((u) => u.title)).toContain('Late entry recorded')
  await as(admin, (db) => meals.deleteLateEntry(db, id))
  expect(await as(kid, (db) => meals.listLateEntries(db, college))).toHaveLength(0)
})

it('takes online applications only while open, and admits an applicant linked to their account', async () => {
  const apps = await import('@/lib/applications')
  // Better Auth owns the user table; the tests' schema has only the app's tables.
  await pool.query(`create table if not exists "user" (id text primary key, name text, email text)`)
  const applicant = { id: 'r-applicant', name: 'Esha', email: 'esha@example.test' }
  await pool.query(`insert into "user" (id, name, email) values ($1, $2, $3) on conflict do nothing`, [applicant.id, applicant.name, applicant.email])
  await expect(as(clerk, (db) => apps.setApplications(db, college, true))).rejects.toThrow(/Only the college admin/)
  const token = (await as(admin, (db) => apps.setApplications(db, college, true)))!
  expect(token).toMatch(/^[0-9a-f]{64}$/)
  const form = await as(applicant, (db) => apps.applicationForm(db, token))
  expect(form).toMatchObject({ college: 'Regression College', already_student: false, application_id: null })
  const input = { name: 'Esha Verma', phone: '98765 22222', parent_email: 'esha.parent@example.test', address: 'Pune', preference: 'Single room', note: '' }
  const id = await as(applicant, (db) => apps.applyForHall(db, token, input))
  await expect(as(applicant, (db) => apps.applyForHall(db, token, input))).rejects.toThrow(/already applied/)
  expect(await as(applicant, (db) => apps.listApplications(db, college))).toHaveLength(1)
  expect(await as(cook, (db) => apps.listApplications(db, college))).toHaveLength(0)
  await expect(as(applicant, (db) => apps.decideApplication(db, id, true, ''))).rejects.toThrow(/Only the admin or a hall clerk/)
  await expect(as(clerk, (db) => apps.decideApplication(db, id, false, ''))).rejects.toThrow(/Say why/)
  const sid = (await as(clerk, (db) => apps.decideApplication(db, id, true, 'Welcome')))!
  const s = (await pool.query(`select name, email, user_id, contact_number from students where id = $1`, [sid])).rows[0]
  expect(s).toMatchObject({ name: 'Esha Verma', email: 'esha@example.test', user_id: applicant.id, contact_number: '98765 22222' })
  expect((await pool.query(`select count(*)::int n from memberships where college_id = $1 and user_id = $2 and role = 'student'`, [college, applicant.id])).rows[0].n).toBe(1)
  expect(await as(applicant, (db) => apps.applicationForm(db, token))).toMatchObject({ already_student: true, status: 'admitted' })
  await as(admin, (db) => apps.setApplications(db, college, false))
  await expect(as(applicant, (db) => apps.applyForHall(db, token, input))).rejects.toThrow(/closed/)
})

it('erasing a student clears late-entry reasons, in the table and the audit log', async () => {
  const meals = await import('@/lib/meals')
  const { id } = await as(admin, (db) => hall.admitStudent(db, college, { name: 'Farah', email: 'farah@example.test' }))
  const h = (await pool.query(`select id from halls where college_id = $1 and name = 'Other'`, [college])).rows[0].id
  await as(admin, (db) => hall.addRooms(db, college, h, '888', 'single'))
  const room = (await pool.query(`select id from rooms where hall_id = $1 and number = '888'`, [h])).rows[0].id
  await as(admin, (db) => hall.allotRoom(db, id, room))
  await as(admin, (db) => meals.recordLateEntry(db, id, new Date(Date.now() - 3600e3), 'Was at the clinic'))
  await pool.query(`update allotments set end_date = current_date where student_id = $1 and end_date is null`, [id])
  // No bills here: pretend the month is billed so the erase is allowed.
  await pool.query(`insert into bill_runs (college_id, hall_id, month, finalised_by) values ($1, $2, date_trunc('month', current_date)::date, 'r-admin') on conflict do nothing`, [college, h]).catch(() => {})
  await as(admin, (db) => hall.eraseStudent(db, id))
  expect((await pool.query(`select reason from late_entries where student_id = $1`, [id])).rows[0].reason).toBeNull()
  expect((await pool.query(`select count(*)::int n from audit_log where details::text like '%Was at the clinic%'`)).rows[0].n).toBe(0)
})

it('keeps the room’s condition noted when a student leaves', async () => {
  const { id } = await as(admin, (db) => hall.admitStudent(db, college, { name: 'Gita', email: 'gita@example.test' }))
  const h = (await pool.query(`select id from halls where college_id = $1 and name = 'Other'`, [college])).rows[0].id
  await as(admin, (db) => hall.addRooms(db, college, h, '889', 'single'))
  const room = (await pool.query(`select id from rooms where hall_id = $1 and number = '889'`, [h])).rows[0].id
  await as(admin, (db) => hall.allotRoom(db, id, room))
  await as(admin, (db) => hall.vacateRoom(db, id, '  Keys returned; chair broken  '))
  const s = await as(admin, (db) => hall.getStudent(db, college, id))
  expect(s!.allotments[0].out_note).toBe('Keys returned; chair broken')
})

it('counts a month’s leave nights and moves per hall, clipping leave at the month edges', async () => {
  const { monthActivity } = await import('@/lib/month')
  const h = (await pool.query(`select id from halls where college_id = $1 and name = 'Other'`, [college])).rows[0].id
  const { id } = await as(admin, (db) => hall.admitStudent(db, college, { name: 'Hari', email: 'hari@example.test' }))
  await as(admin, (db) => hall.addRooms(db, college, h, '890', 'single'))
  const room = (await pool.query(`select id from rooms where hall_id = $1 and number = '890'`, [h])).rows[0].id
  await pool.query(`insert into allotments (student_id, room_id, start_date) values ($1, $2, '2025-03-10')`, [id, room])
  // 28 Feb to 3 Mar inclusive: 3 of its 4 nights fall in March.
  await pool.query(`insert into leaves (college_id, student_id, hall_id, from_date, to_date, reason, status) values ($1, $2, $3, '2025-02-28', '2025-03-03', 'Home', 'approved')`, [college, id, h])
  const before = (await as(admin, (db) => monthActivity(db, college, '2025-03-01', [h])))[0]
  expect([before.moved_in, before.nights_away, before.leave_approved]).toEqual([1, 3, 1])
})

it('keeps room items to the hall office and the students living in the room', async () => {
  const h = (await pool.query(`select id from halls where college_id = $1 and name = 'Other'`, [college])).rows[0].id
  await as(admin, (db) => hall.addRooms(db, college, h, '891', 'single'))
  const room = (await pool.query(`select id from rooms where hall_id = $1 and number = '891'`, [h])).rows[0].id
  const item = await as(admin, (db) => hall.addRoomItem(db, room, ' Study table ', 1, 'Top scratched'))
  await expect(as(admin, (db) => hall.addRoomItem(db, room, 'Chair', 99, ''))).rejects.toThrow()
  const room2 = await as(admin, (db) => hall.getRoom(db, college, room))
  expect(room2!.items.map((i) => i.item)).toEqual(['Study table'])
  // A user with no role in the college sees nothing and cannot remove it.
  await pool.query(`insert into "user" (id, name, email) values ('r-stranger', 'Stranger', 'stranger@example.test') on conflict do nothing`)
  expect(await as({ id: 'r-stranger' } as never, (db) => hall.listRoomItems(db, room))).toEqual([])
  await expect(as({ id: 'r-stranger' } as never, (db) => hall.removeRoomItem(db, item))).rejects.toThrow(/warden or clerk/)
})

it('limits applications, keeps applicants from deciding their own, and drops contact details on decline', async () => {
  const apps = await import('@/lib/applications')
  await pool.query(`insert into "user" (id, name, email) values ('r-appl', 'Ira', 'ira@example.test') on conflict do nothing`)
  await pool.query(`update colleges set apply_token = 'tok-five' where id = $1`, [college])
  const ira = { id: 'r-appl' } as never
  const send = () => as(ira, (db) => apps.applyForHall(db, 'tok-five', { name: 'Ira', phone: '98765 43210', parent_email: '', address: 'Pune', preference: '', note: '' }))
  for (let i = 0; i < 3; i++) { const id = await send(); if (i < 2) await as(ira, (db) => apps.withdrawApplication(db, id)) }
  await expect(send()).rejects.toThrow(/three times this week/)
  const pending = (await pool.query(`select id from applications where user_id = 'r-appl' and status = 'pending'`)).rows[0].id
  // Made a clerk after applying: may not decide it, and the admission is refused.
  await pool.query(`insert into memberships (college_id, user_id, role, name, hall_id) select $1, 'r-appl', 'hall_clerk', 'Ira', id from halls where college_id = $1 and name = 'Other'`, [college])
  await expect(as(ira, (db) => apps.decideApplication(db, pending, true, ''))).rejects.toThrow(/your own/)
  await expect(as(admin, (db) => apps.decideApplication(db, pending, true, ''))).rejects.toThrow(/works at the college/)
  await as(admin, (db) => apps.decideApplication(db, pending, false, 'Staff cannot live in'))
  const row = (await pool.query(`select contact_number, permanent_address, decision_note from applications where id = $1`, [pending])).rows[0]
  expect(row).toEqual({ contact_number: null, permanent_address: null, decision_note: 'Staff cannot live in' })
  await pool.query(`delete from memberships where user_id = 'r-appl'`)
})

it('keeps blood group and emergency contact unless sent, and erasing clears them', async () => {
  const { id } = await as(admin, (db) => hall.admitStudent(db, college, { name: 'Jaya', email: 'jaya@example.test' }))
  const base = { name: 'Jaya', contact_number: '', permanent_address: '', parent_email: '', admission_note_ref: '' }
  await as(admin, (db) => hall.updateStudent(db, college, id, { ...base, blood_group: 'O+', emergency_contact: ' Ravi (father), 98765 43210 ' }))
  await as(admin, (db) => hall.updateStudent(db, college, id, base))  // e.g. the agent tool, which does not send them
  const s = await as(admin, (db) => hall.getStudent(db, college, id))
  expect([s!.blood_group, s!.emergency_contact]).toEqual(['O+', 'Ravi (father), 98765 43210'])
  await expect(as(admin, (db) => hall.updateStudent(db, college, id, { ...base, blood_group: 'Z' }))).rejects.toThrow()
  await as(admin, (db) => hall.eraseStudent(db, id))
  expect((await pool.query(`select blood_group, emergency_contact from students where id = $1`, [id])).rows[0]).toEqual({ blood_group: null, emergency_contact: null })
})

it('keeps the mess store balance as the sum of entries, never below zero, for its manager only', async () => {
  const st = await import('@/lib/stock')
  const money = await import('@/lib/money')
  const mess = await as(admin, (db) => money.saveMess(db, college, { name: 'Store Mess', monthly_rate: 3000 }))
  const rice = await as(admin, (db) => st.addStockItem(db, mess, 'Rice', 'kg', 20))
  const t = (await pool.query(`select app.today()::text d`)).rows[0].d as string
  await as(admin, (db) => st.moveStock(db, rice, 50, 'Bill 1', t))
  await as(admin, (db) => st.moveStock(db, rice, -35, '', t))
  await expect(as(admin, (db) => st.moveStock(db, rice, -20, '', t))).rejects.toThrow(/Only 15 kg/)
  const [item] = await as(admin, (db) => st.listStock(db, mess))
  expect([item.balance, item.used_7d, item.low]).toEqual([15, 35, true])
  await pool.query(`insert into "user" (id, name, email) values ('r-cook', 'Cook', 'cook@example.test') on conflict do nothing`)
  await expect(as({ id: 'r-cook' } as never, (db) => st.moveStock(db, rice, 5, '', t))).rejects.toThrow(/mess manager/)
})

it('tells an applicant up front when the office already has their record', async () => {
  const apps = await import('@/lib/applications')
  await pool.query(`insert into "user" (id, name, email) values ('r-kavi', 'Kavi', 'kavi@example.test') on conflict do nothing`)
  await pool.query(`update colleges set apply_token = 'tok-six' where id = $1`, [college])
  expect((await as({ id: 'r-kavi' } as never, (db) => apps.applicationForm(db, 'tok-six')))!.blocked).toBeNull()
  await as(admin, (db) => hall.admitStudent(db, college, { name: 'Kavi', email: 'KAVI@example.test' }))
  expect((await as({ id: 'r-kavi' } as never, (db) => apps.applicationForm(db, 'tok-six')))!.blocked).toBe('record')
  expect((await as(admin, (db) => apps.applicationForm(db, 'tok-six')))!.blocked).toBe('staff')
})

it('does not count a same-hall move as a move in and out, and erasing redacts emergency details from the audit log', async () => {
  const { monthActivity } = await import('@/lib/month')
  const h = (await pool.query(`select id from halls where college_id = $1 and name = 'Other'`, [college])).rows[0].id
  const { id } = await as(admin, (db) => hall.admitStudent(db, college, { name: 'Lata', email: 'lata@example.test' }))
  await as(admin, (db) => hall.addRooms(db, college, h, '892-893', 'single'))
  const rooms = (await pool.query(`select id, number from rooms where hall_id = $1 and number in ('892', '893') order by number`, [h])).rows
  const first = (await pool.query(`select to_char(date_trunc('month', current_date), 'YYYY-MM-DD') d`)).rows[0].d
  const before = (await as(admin, (db) => monthActivity(db, college, first, [h])))[0]
  await as(admin, (db) => hall.allotRoom(db, id, rooms[0].id))
  await as(admin, (db) => hall.allotRoom(db, id, rooms[1].id))
  const after = (await as(admin, (db) => monthActivity(db, college, first, [h])))[0]
  expect([after.moved_in! - before.moved_in!, after.moved_out! - before.moved_out!]).toEqual([1, 0])
  const base = { name: 'Lata', contact_number: '', permanent_address: '', parent_email: '', admission_note_ref: '' }
  await as(admin, (db) => hall.updateStudent(db, college, id, { ...base, blood_group: 'AB-', emergency_contact: 'Uncle Mohan 99999 11111' }))
  await as(admin, (db) => hall.vacateRoom(db, id))
  await pool.query(`insert into bill_runs (college_id, hall_id, month, finalised_by) values ($1, $2, date_trunc('month', current_date)::date, 'r-admin') on conflict do nothing`, [college, h]).catch(() => {})
  await as(admin, (db) => hall.eraseStudent(db, id))
  expect((await pool.query(`select count(*)::int n from audit_log where details::text like '%Uncle Mohan%' or details::text like '%AB-%'`)).rows[0].n).toBe(0)
})

it('works out the cost a plate from priced receipts and the headcount', async () => {
  const st = await import('@/lib/stock')
  const money = await import('@/lib/money')
  const mess = await as(admin, (db) => money.saveMess(db, college, { name: 'Cost Mess', monthly_rate: 3000 }))
  const dal = await as(admin, (db) => st.addStockItem(db, mess, 'Dal', 'kg', null))
  const t = (await pool.query(`select app.today()::text d`)).rows[0].d as string
  await as(admin, (db) => st.moveStock(db, dal, 10, '', t, 1200))
  await as(admin, (db) => st.moveStock(db, dal, 5, '', t))
  await expect(as(admin, (db) => st.moveStock(db, dal, -1, '', t, 10))).rejects.toThrow(/Only a receipt/)
  await expect(as(admin, (db) => st.moveStock(db, dal, 0.001, '', t))).rejects.toThrow(/at least 0.01/)
  const c = await as(admin, (db) => st.monthCost(db, mess, `${t.slice(0, 7)}-01`, t))
  expect([c.spent, c.unpriced, c.plates, c.perPlate]).toEqual([1200, 1, 0, null])  // no hall eats here, so no plates
})

it('runs a catering tender: admin only, bids need a rate, award once', async () => {
  const td = await import('@/lib/tenders')
  const money = await import('@/lib/money')
  const mess = await as(admin, (db) => money.saveMess(db, college, { name: 'Tender Mess', monthly_rate: 3000 }))
  const t0 = (await pool.query(`select app.today()::text d`)).rows[0].d as string
  const t = await as(admin, (db) => td.openTender(db, mess, 'Catering 2027', '', t0))
  await expect(as(admin, (db) => td.recordBid(db, t, { caterer: 'No Rate Foods' }))).rejects.toThrow()
  await expect(as(admin, (db) => td.recordBid(db, t, { caterer: 'Bad Link', rate_month: 3000, scorecard_url: 'javascript:alert(1)' }))).rejects.toThrow()
  const cheap = await as(admin, (db) => td.recordBid(db, t, { caterer: 'Annapurna Caterers', rate_month: 2900, scorecard_url: 'https://halldesk.example/scorecard/abc123' }))
  await as(admin, (db) => td.recordBid(db, t, { caterer: 'Shree Foods', rate_month: 3100, rate_plate: 45 }))
  const [listed] = (await as(admin, (db) => td.listTenders(db, college))).filter((x) => x.id === t)
  expect(listed.bids.map((b) => b.caterer)).toEqual(['Annapurna Caterers', 'Shree Foods'])
  await pool.query(`insert into "user" (id, name, email) values ('r-nobody', 'Nobody', 'nobody@example.test') on conflict do nothing`)
  expect(await as({ id: 'r-nobody' } as never, (db) => td.listTenders(db, college))).toEqual([])
  await expect(as({ id: 'r-nobody' } as never, (db) => td.decideTender(db, t, cheap))).rejects.toThrow(/admin/)
  await as(admin, (db) => td.decideTender(db, t, cheap))
  await expect(as(admin, (db) => td.decideTender(db, t, null))).rejects.toThrow(/already decided/)
  await expect(as(admin, (db) => td.recordBid(db, t, { caterer: 'Late', rate_month: 1 }))).rejects.toThrow(/closed/)
})

it('flags any student record with the applicant’s email, linked to another account or not', async () => {
  const apps = await import('@/lib/applications')
  await pool.query(`insert into "user" (id, name, email) values ('r-mira', 'Mira', 'mira@example.test'), ('r-mira2', 'Mira Two', 'mira2@example.test') on conflict do nothing`)
  await pool.query(`update colleges set apply_token = 'tok-seven' where id = $1`, [college])
  const { id } = await as(admin, (db) => hall.admitStudent(db, college, { name: 'Mira', email: 'mira@example.test' }))
  await pool.query(`update students set user_id = 'r-mira2' where id = $1`, [id])
  expect((await as({ id: 'r-mira' } as never, (db) => apps.applicationForm(db, 'tok-seven')))!.blocked).toBe('record')
})

it('keeps a hall upkeep schedule: hall staff only, due dates, done moves it on', async () => {
  const up = await import('@/lib/upkeep')
  const t0 = (await pool.query(`select app.today()::text d`)).rows[0].d as string
  const ago = (await pool.query(`select (app.today() - 100)::text d`)).rows[0].d as string
  const tank = await as(admin, (db) => up.addUpkeep(db, nilgiri, 'Clean water tank', 90, ago))
  await expect(as(admin, (db) => up.addUpkeep(db, nilgiri, 'Future', 30, '2999-01-01'))).rejects.toThrow(/future/)
  await expect(as({ id: 'r-nobody' } as never, (db) => up.addUpkeep(db, nilgiri, 'Sneaky', 30, null))).rejects.toThrow(/warden or clerk/)
  let [t] = (await as(admin, (db) => up.listUpkeep(db, college))).filter((x) => x.id === tank)
  expect(t.days_left).toBe(-10)
  await as(admin, (db) => up.logUpkeep(db, tank, t0, 'Done by the plumber'))
  ;[t] = (await as(admin, (db) => up.listUpkeep(db, college))).filter((x) => x.id === tank)
  expect([t.last_done, t.days_left]).toEqual([t0, 90])
  expect(await as({ id: 'r-nobody' } as never, (db) => up.listUpkeep(db, college))).toEqual([])
})

it('books hall facilities by the slot: residents only, one a day, slots aligned, no double booking', async () => {
  const fa = await import('@/lib/facilities')
  const hallOf = (await pool.query(`select hall_id from allotments where student_id = $1 and end_date is null`, [anil])).rows[0]?.hall_id as string
  expect(hallOf).toBeTruthy()
  const tomorrow = (await pool.query(`select (app.today() + 1)::text d`)).rows[0].d as string
  const court = await as(admin, (db) => fa.addFacility(db, hallOf, 'Badminton court', '06:00', '09:00', 60))
  await expect(as(kid, (db) => fa.addFacility(db, hallOf, 'Mine', '06:00', '07:00', 60))).rejects.toThrow(/warden or clerk/)
  expect((await as(kid, (db) => fa.slots(db, court, tomorrow))).map((s) => s.starts)).toEqual(['06:00', '07:00', '08:00'])
  await expect(as(kid, (db) => fa.bookFacility(db, court, tomorrow, '06:30'))).rejects.toThrow(/not one of the slots/)
  await expect(as(kid, (db) => fa.bookFacility(db, court, tomorrow, '08:30'))).rejects.toThrow(/not one of the slots/)
  const b = await as(kid, (db) => fa.bookFacility(db, court, tomorrow, '07:00'))
  await expect(as(kid, (db) => fa.bookFacility(db, court, tomorrow, '08:00'))).rejects.toThrow(/already have a slot/)
  // Someone with no room in this hall cannot book; the slot shows taken to others, without a name.
  await pool.query(`insert into "user" (id, name, email) values ('r-outsider', 'Out', 'out@example.test') on conflict do nothing`)
  await expect(as({ id: 'r-outsider' } as never, (db) => fa.bookFacility(db, court, tomorrow, '06:00'))).rejects.toThrow()
  const seen = await as(clerk, (db) => fa.slots(db, court, tomorrow))
  expect(seen.find((s) => s.starts === '07:00')).toMatchObject({ taken: true, mine: false, booking_id: null })
  expect((await as(kid, (db) => fa.slots(db, court, tomorrow))).find((s) => s.starts === '07:00')).toMatchObject({ mine: true, booking_id: b })
  await expect(as(cook, (db) => fa.cancelBooking(db, b))).rejects.toThrow(/Only the student/)
  await as(kid, (db) => fa.cancelBooking(db, b))
  await as(kid, (db) => fa.bookFacility(db, court, tomorrow, '08:00'))
  await as(admin, (db) => fa.closeFacility(db, court))
  expect(await as(kid, (db) => fa.upcomingBookings(db, college))).toEqual([])
})

it('records room inspections: hall staff write, the room’s residents read, others do not', async () => {
  const rm = (await pool.query(`select room_id, hall_id from allotments where student_id = $1 and end_date is null`, [anil])).rows[0]
  await as(admin, (db) => hall.inspectRoom(db, rm.room_id, 4, 'Tidy'))
  await expect(as(kid, (db) => hall.inspectRoom(db, rm.room_id, 5, 'Self-graded'))).rejects.toThrow(/warden or clerk/)
  await expect(as(admin, (db) => hall.inspectRoom(db, rm.room_id, 6, ''))).rejects.toThrow()
  expect((await as(kid, (db) => hall.listInspections(db, rm.room_id))).map((i) => [i.score, i.note])).toEqual([[4, 'Tidy']])
  expect(await as(cook, (db) => hall.listInspections(db, rm.room_id))).toEqual([])
})

it('refuses a facility slot past closing that wraps midnight, and cancels bookings on leaving the hall', async () => {
  const fa = await import('@/lib/facilities')
  const rm = (await pool.query(`select room_id, hall_id from allotments where student_id = $1 and end_date is null`, [anil])).rows[0]
  const tomorrow = (await pool.query(`select (app.today() + 1)::text d`)).rows[0].d as string
  const gym = await as(admin, (db) => fa.addFacility(db, rm.hall_id, 'Gym', '06:00', '22:00', 60))
  await expect(as(kid, (db) => fa.bookFacility(db, gym, tomorrow, '23:00'))).rejects.toThrow(/not one of the slots/)
  await as(kid, (db) => fa.bookFacility(db, gym, tomorrow, '21:00'))
  // Moving to a room in another hall cancels it; has_room tells staff the student is housed.
  const free = (await pool.query(`select r.id from rooms r where r.college_id = $1 and r.hall_id <> $2 and not exists (select 1 from allotments a where a.room_id = r.id and a.end_date is null) limit 1`, [college, rm.hall_id])).rows[0].id
  await as(admin, (db) => hall.allotRoom(db, anil, free))
  expect((await as(clerk, (db) => db.query(`select app.has_room($1) as yes`, [anil]))).rows[0].yes).toBe(true)
  expect((await pool.query(`select count(*)::int n from facility_bookings where facility_id = $1 and cancelled_at is null`, [gym])).rows[0].n).toBe(0)
  await as(admin, (db) => hall.allotRoom(db, anil, rm.room_id))
})

it('logs parcels at the hall desk: staff of the hall log and hand over, the student sees their own', async () => {
  const pc = await import('@/lib/parcels')
  const p = await as(admin, (db) => pc.logParcel(db, anil, 'India Post', 'Small box'))
  await expect(as(kid, (db) => pc.logParcel(db, anil, 'Me', ''))).rejects.toThrow(/warden or clerk/)
  expect((await as(kid, (db) => pc.listParcels(db, college))).map((x) => [x.carrier, x.collected_at])).toEqual([['India Post', null]])
  expect(await as(cook, (db) => pc.listParcels(db, college))).toEqual([])
  await expect(as(kid, (db) => pc.handOverParcel(db, p))).rejects.toThrow(/warden or clerk/)
  await as(admin, (db) => pc.handOverParcel(db, p))
  await expect(as(admin, (db) => pc.handOverParcel(db, p))).rejects.toThrow(/already handed over/)
})

const _m = { addDays: (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10) }
it('sets a weekly duty roster for the halls you run, within the week', async () => {
  const ro = await import('@/lib/roster')
  const accounts = await import('@/lib/accounts')
  const week = ro.weekOf((await pool.query(`select app.today()::text d`)).rows[0].d)
  const g = await as(admin, (db) => accounts.addStaff(db, college, { hall_id: nilgiri, name: 'Gopal', job: 'Guard', daily_pay: 600, joined_on: week }))
  const guard = typeof g === 'string' ? g : (await pool.query(`select id from staff where name = 'Gopal' and college_id = $1`, [college])).rows[0].id
  expect(new Date(`${week}T00:00:00Z`).getUTCDay()).toBe(1)
  await as(clerk, (db) => ro.setRoster(db, week, [{ staff: guard, date: week, shift: 'night' }, { staff: guard, date: _m.addDays(week, 1), shift: 'morning' }]))
  await expect(as(clerk, (db) => ro.setRoster(db, week, [{ staff: guard, date: _m.addDays(week, 7), shift: 'night' }]))).rejects.toThrow(/outside the week/)
  await expect(as(cook, (db) => ro.setRoster(db, week, [{ staff: guard, date: week, shift: 'evening' }]))).rejects.toThrow(/warden or clerk/)
  await as(clerk, (db) => ro.setRoster(db, week, [{ staff: guard, date: _m.addDays(week, 1), shift: '' }]))
  expect((await as(clerk, (db) => ro.weekShifts(db, college, week))).filter((x) => x.staff_id === guard)).toEqual([{ staff_id: guard, on_date: week, shift: 'night' }])
})

it('keeps a parcel visible to the desk holding it after the student moves halls, and erases its details from the audit log', async () => {
  const pc = await import('@/lib/parcels')
  const st = (await as(admin, (db) => hall.admitStudent(db, college, { name: 'Parcel Pia', email: 'pia@example.test' }))).id
  const freeIn = async (h: string) => (await pool.query(`select r.id from rooms r where r.hall_id = $1 and not exists (select 1 from allotments a where a.room_id = r.id and a.end_date is null) limit 1`, [h])).rows[0].id
  const r1 = await freeIn(nilgiri), r2 = await freeIn(other)
  await as(admin, (db) => hall.allotRoom(db, st, r1))
  const p = await as(clerk, (db) => pc.logParcel(db, st, 'BlueDart', 'Medicine from the doctor'))
  await as(admin, (db) => hall.allotRoom(db, st, r2))
  const seen = (await as(clerk, (db) => pc.listParcels(db, college))).find((x) => x.id === p)
  expect(seen).toMatchObject({ student: 'Parcel Pia', room: null })
  await as(clerk, (db) => pc.handOverParcel(db, p))
  // Erasing stamps erased_at (erase_student also needs the last month billed); the trigger does the rest.
  await pool.query(`update students set erased_at = now() where id = $1`, [st])
  const { rows } = await pool.query(`select details::text d from audit_log where entity = 'parcels' and details::text like '%' || $1 || '%'`, [st])
  expect(rows.length).toBeGreaterThan(0)
  expect(rows.filter((r) => /BlueDart|Medicine/.test(r.d))).toEqual([])
})

it('shows a resident only the inspections made since they moved into the room', async () => {
  const st = (await as(admin, (db) => hall.admitStudent(db, college, { name: 'New Nia', email: 'nia@example.test' }))).id
  await pool.query(`insert into "user" (id, name, email) values ('r-nia', 'Nia', 'nia@example.test') on conflict do nothing`)
  await pool.query(`update students set user_id = 'r-nia' where id = $1`, [st])
  const room = (await pool.query(`select r.id from rooms r where r.hall_id = $1 and not exists (select 1 from allotments a where a.room_id = r.id and a.end_date is null) limit 1`, [nilgiri])).rows[0].id
  await as(clerk, (db) => hall.inspectRoom(db, room, 2, 'Heater under the previous occupant’s bed'))
  await pool.query(`update room_inspections set on_date = app.today() - 3 where room_id = $1`, [room])
  await as(admin, (db) => hall.allotRoom(db, st, room))
  expect(await as({ id: 'r-nia' } as never, (db) => hall.listInspections(db, room))).toEqual([])
  await as(clerk, (db) => hall.inspectRoom(db, room, 5, 'Spotless'))
  expect((await as({ id: 'r-nia' } as never, (db) => hall.listInspections(db, room))).map((i) => i.note)).toEqual(['Spotless'])
})

it('hides a move-in-day inspection about the previous occupant, refuses off-grid slots, and keeps bill photos out of the audit log', async () => {
  const fa = await import('@/lib/facilities')
  // Inspection written today, before the new resident's allotment row.
  const st = (await as(admin, (db) => hall.admitStudent(db, college, { name: 'Same Day Sam', email: 'sam@example.test' }))).id
  await pool.query(`insert into "user" (id, name, email) values ('r-sam', 'Sam', 'sam@example.test') on conflict do nothing`)
  await pool.query(`update students set user_id = 'r-sam' where id = $1`, [st])
  const room = (await pool.query(`select r.id from rooms r where r.hall_id = $1 and not exists (select 1 from allotments a where a.room_id = r.id and a.end_date is null) limit 1`, [nilgiri])).rows[0].id
  await as(clerk, (db) => hall.inspectRoom(db, room, 1, 'Previous occupant hid a hot plate'))
  await as(admin, (db) => hall.allotRoom(db, st, room))
  expect(await as({ id: 'r-sam' } as never, (db) => hall.listInspections(db, room))).toEqual([])
  // Slots: fractional seconds are off the grid; hours must fit a slot.
  const tomorrow = (await pool.query(`select (app.today() + 1)::text d`)).rows[0].d as string
  const f = await as(admin, (db) => fa.addFacility(db, nilgiri, 'Music room', '10:00', '12:00', 60))
  await expect(as({ id: 'r-sam' } as never, (db) => fa.bookFacility(db, f, tomorrow, '10:00:00.4'))).rejects.toThrow(/not one of the slots/)
  await expect(as(admin, (db) => fa.addFacility(db, nilgiri, 'Tiny', '10:00', '10:30', 60))).rejects.toThrow(/fit at least one slot/)
  // Audit rows never carry a bill photo.
  const { rows } = await pool.query(`select count(*)::int n from audit_log where details::text like '%bill_photo%'`)
  expect(rows[0].n).toBe(0)
})
