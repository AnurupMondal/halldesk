import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { pool, withUser } from '@/lib/db'
import { migrate } from '@/lib/migrate'
import { MODULES } from '@/lib/modules'
import * as meals from '@/lib/meals'
import * as hall from '@/lib/hall'
import * as money from '@/lib/money'
import { todo } from '@/lib/todo'
import * as complaints from '@/lib/complaints'

const admin = { id: 'c-admin', name: 'Asha Admin', email: 'asha@example.test' }
const warden = { id: 'c-warden', name: 'Meena Warden', email: 'meena@example.test' }
const clerk = { id: 'c-clerk', name: 'Ravi Clerk', email: 'ravi@example.test' }
const hmc = { id: 'c-hmc', name: 'Hari HMC', email: 'hari@example.test' }
const cook = { id: 'c-cook', name: 'Kumar Mess', email: 'kumar@example.test' }
const kid = { id: 'c-kid', name: 'Anil', email: 'anil@example.test' }
const other = { id: 'c-other', name: 'Bina', email: 'bina@example.test' }

let college = '', repair = '', staff = '', messy = ''
const as = <T>(u: { id: string }, fn: Parameters<typeof withUser<T>>[2]) => withUser(u.id, 'web', fn)

beforeAll(async () => {
  await pool.query('drop schema if exists public cascade; drop schema if exists app cascade; create schema public;')
  await migrate(pool)
  college = await hall.createCollege(admin, 'Complaints College')
  await withUser(admin.id, 'web', (db) => hall.updateCollege(db, college, { modules: MODULES.map((x) => x.key) }))  // every module on
  let nilgiri = '', anil = '', bina = '', mess = ''
  await as(admin, async (db) => {
    mess = await money.saveMess(db, college, { name: 'Central Mess', monthly_rate: 3000 })
    nilgiri = await hall.saveHall(db, college, { name: 'Nilgiri', rent_single: 0, rent_twin: 0, amenity_charge: 0, mess_id: mess })
    await hall.addRooms(db, college, nilgiri, '101', 'twin')
    anil = (await hall.admitStudent(db, college, { name: 'Anil', email: kid.email })).id
    bina = (await hall.admitStudent(db, college, { name: 'Bina', email: other.email })).id
  })
  {
    const add = (u: { id: string; name: string }, role: string, h: string | null, m: string | null = null) =>
      pool.query(`insert into memberships(college_id, user_id, role, hall_id, mess_id, name) values ($1,$2,$3,$4,$5,$6)`, [college, u.id, role, h, m, u.name])
    await add(warden, 'hall_warden', nilgiri); await add(clerk, 'hall_clerk', nilgiri); await add(hmc, 'controlling_warden', null)
    await add(cook, 'mess_manager', null, mess); await add(kid, 'student', null); await add(other, 'student', null)
  }
  await pool.query(`update students set user_id = $1 where id = $2`, [kid.id, anil])
  await pool.query(`update students set user_id = $1 where id = $2`, [other.id, bina])
  const room = (await pool.query(`select id from rooms where number = '101'`)).rows[0].id
  await pool.query(`insert into allotments(student_id, room_id) values ($1, $3), ($2, $3)`, [anil, bina, room])
})
afterAll(() => pool.end())

describe('filing', () => {
  it('lets a student file with an optional photo', async () => {
    repair = await as(kid, (db) => complaints.fileComplaint(db, college, { category: 'repair', title: 'Tap leaking', details: 'Bathroom, first floor', photo: Buffer.from([0xff, 0xd8, 0xff]), photo_type: 'image/jpeg' }))
    staff = await as(kid, (db) => complaints.fileComplaint(db, college, { category: 'staff', title: 'Rude attendant at night' }))
    messy = await as(kid, (db) => complaints.fileComplaint(db, college, { category: 'mess', title: 'Cold rice at dinner' }))
    await expect(as(kid, (db) => complaints.fileComplaint(db, college, { category: 'repair', title: ' ' }))).rejects.toThrow(/few words/)
    await expect(as(kid, (db) => complaints.fileComplaint(db, college, { category: 'repair', title: 'x', photo: Buffer.from('x'), photo_type: 'text/html' }))).rejects.toThrow(/JPEG/)
    await expect(as(warden, (db) => complaints.fileComplaint(db, college, { category: 'repair', title: 'x' }))).rejects.toThrow(/Only a student/)
  })
})

describe('who sees what', () => {
  const titles = async (u: { id: string }) => (await as(u, (db) => complaints.listComplaints(db, college))).map((c) => c.title).sort()
  it('keeps staff complaints to wardens', async () => {
    expect(await titles(kid)).toEqual(['Cold rice at dinner', 'Rude attendant at night', 'Tap leaking'])
    expect(await titles(warden)).toEqual(['Cold rice at dinner', 'Rude attendant at night', 'Tap leaking'])
    expect(await titles(hmc)).toEqual(['Cold rice at dinner', 'Rude attendant at night', 'Tap leaking'])
    expect(await titles(clerk)).toEqual(['Cold rice at dinner', 'Tap leaking'])
    expect(await titles(admin)).toEqual(['Cold rice at dinner', 'Tap leaking'])
    expect(await titles(cook)).toEqual(['Cold rice at dinner'])
    expect(await titles(other)).toEqual([])
  })
})

describe('action taken reports', () => {
  it('are posted by wardens and move the status', async () => {
    await expect(as(clerk, (db) => complaints.postAtr(db, repair, 'Plumber called', 'in_progress'))).rejects.toThrow(/Only the hall warden/)
    await expect(as(cook, (db) => complaints.postAtr(db, staff, 'x', 'closed'))).rejects.toThrow(/No such complaint/)
    await as(warden, (db) => complaints.postAtr(db, repair, 'Plumber booked for tomorrow', 'in_progress'))
    await as(warden, (db) => complaints.postAtr(db, repair, 'Washer replaced', 'closed'))
    await as(cook, (db) => complaints.postAtr(db, messy, 'Rice now kept in the hot case', 'closed'))
    const c = (await as(kid, (db) => complaints.getComplaint(db, repair)))!
    expect(c).toMatchObject({ status: 'closed', can_answer: false, has_photo: true })
    expect(c.reports.map((r) => [r.body, r.by])).toEqual([['Plumber booked for tomorrow', 'Meena Warden'], ['Washer replaced', 'Meena Warden']])
    await expect(pool.query(`update atrs set body = 'edited'`)).rejects.toThrow(/append-only|cannot/i)
  })
})

describe('review fixes', () => {
  it('stops staff from re-pointing a student record at their own account', async () => {
    await expect(as(clerk, (db) => db.query(`update students set user_id = $1 where user_id = $2`, [clerk.id, kid.id]))).rejects.toThrow(/cannot be changed/)
    expect((await as(clerk, (db) => complaints.listComplaints(db, college))).map((c) => c.category)).not.toContain('staff')
  })
  it('refuses a photo with no type', async () => {
    await expect(as(kid, (db) => complaints.fileComplaint(db, college, { category: 'repair', title: 'x', photo: Buffer.from('x') }))).rejects.toThrow()
  })
  it('keeps unchecked helpers away from app_user', async () => {
    for (const q of [`select * from app.residents(gen_random_uuid(), current_date)`, `select app.student_hall(gen_random_uuid())`, `select app.is_away(gen_random_uuid(), current_date)`, `select app.rebate_days(gen_random_uuid(), current_date)`])
      await expect(as(kid, (db) => db.query(q))).rejects.toThrow(/permission denied/)
  })
})

describe('admin and wardens', () => {
  it('stops the admin making themselves a warden', async () => {
    const hall = (await pool.query(`select id from halls where college_id = $1 limit 1`, [college])).rows[0].id
    await expect(as(admin, (db) => db.query(`insert into memberships (college_id, user_id, role, hall_id, name, email) values ($1, $2, 'hall_warden', $3, 'A', 'a@x.test')`, [college, admin.id, hall]))).rejects.toThrow(/row-level security/)
  })
})

describe('internal functions', () => {
  it('are not reachable through PUBLIC', async () => {
    const { rows } = await pool.query(`
      select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'app' and p.proname in ('finalise_mess_bill_unlocked', 'lock_mess', 'mess_lines_raw', 'scorecard_of', 'headcount_of', 'residents')
        and has_function_privilege('app_user', p.oid, 'execute')`)
    expect(rows).toEqual([])
  })
})

describe('needs attention', () => {
  it('counts what the caller may see, so staff complaints stay with wardens', async () => {
    const all = () => true
    const count = (t: { label: string; count: number }[]) => t.find((x) => x.label === 'New complaints')?.count ?? 0
    const [w, a, c] = await Promise.all([warden, admin, cook].map((u) => as(u, (db) => todo(db, college, all))))
    expect(count(w)).toBe(1)
    expect(count(a)).toBe(0)
    expect(count(c)).toBe(0)
    expect(count(await as(warden, (db) => todo(db, college, (k) => k !== 'complaints')))).toBe(0)
  })
})

describe('room change requests', () => {
  it('go from the student to the warden, and close when the office moves them', async () => {
    const id = await as(kid, (db) => hall.requestRoomChange(db, college, 'A single room', 'Exams; my roommate keeps late hours'))
    await expect(as(kid, (db) => hall.requestRoomChange(db, college, 'Anything', 'Again'))).rejects.toThrow(/already have a request/)
    expect(await as(other, (db) => hall.listRoomRequests(db, college))).toEqual([])
    const [seen] = await as(clerk, (db) => hall.listRoomRequests(db, college))
    expect(seen).toMatchObject({ student: 'Anil', wants: 'A single room', can_decide: false })
    await expect(as(clerk, (db) => hall.decideRoomRequest(db, id, true, ''))).rejects.toThrow(/Only a warden/)
    await expect(as(warden, (db) => hall.decideRoomRequest(db, id, false, ''))).rejects.toThrow(/Say why/)
    await as(warden, (db) => hall.decideRoomRequest(db, id, true, 'Room 102 frees up on Monday'))
    const h = (await pool.query(`select hall_id from rooms where number = '101'`)).rows[0].hall_id
    await as(admin, (db) => hall.addRooms(db, college, h, '102', 'single'))
    const single = (await pool.query(`select id from rooms where number = '102'`)).rows[0].id
    const anil = (await pool.query(`select id from students where user_id = $1`, [kid.id])).rows[0].id
    await as(clerk, (db) => hall.allotRoom(db, anil, single))
    expect((await as(kid, (db) => hall.listRoomRequests(db, college, { all: true })))[0]).toMatchObject({ status: 'done', room: '102' })
  })
})

describe('night roll call', () => {
  it('marks the ticked absent, excuses approved leave, and lets the office correct it', async () => {
    const h = (await pool.query(`select id from halls where name = 'Nilgiri'`)).rows[0].id
    const [anil, bina] = (await pool.query(`select id from students order by name`)).rows.map((r) => r.id)
    const t = (await pool.query(`select app.today()::text d`)).rows[0].d
    await pool.query(`insert into leaves(college_id, student_id, hall_id, from_date, to_date, reason, status) values ($1,$2,$3,$4,$4,'home','approved')`, [college, bina, h, t])
    await expect(as(cook, (db) => meals.rollSheet(db, h, t))).rejects.toThrow(/Only the hall office/)
    const { lines } = await as(clerk, (db) => meals.rollSheet(db, h, t))
    expect(lines.map((l) => [l.name, l.on_leave])).toEqual(expect.arrayContaining([['Anil', false], ['Bina', true]]))
    expect(await as(clerk, (db) => meals.takeRoll(db, h, t, [anil, bina]))).toEqual({ present: 0, absent_n: 1, on_leave: 1 })
    expect((await as(clerk, (db) => meals.absentees(db, h))).map((a) => a.name)).toEqual(['Anil'])
    expect(await as(warden, (db) => meals.takeRoll(db, h, t, []))).toEqual({ present: 1, absent_n: 0, on_leave: 1 })
    await expect(as(clerk, (db) => meals.takeRoll(db, h, meals.addDays(t, 1), []))).rejects.toThrow(/future night/)
    expect(await as(kid, (db) => db.query(`select status from roll_marks`).then((r) => r.rows))).toEqual([{ status: 'present' }])
  })
})

describe('updates', () => {
  it('tell a student about decisions on their things, and only them', async () => {
    const { listUpdates, unreadUpdates, markUpdatesRead } = await import('@/lib/updates')
    const mine = await as(kid, (db) => listUpdates(db, college))
    expect(mine.map((u) => u.title)).toContain('Room change approved')
    expect((await as(other, (db) => listUpdates(db, college))).map((u) => u.title)).not.toContain('Room change approved')
    expect(await as(warden, (db) => listUpdates(db, college))).toEqual([])
    await as(kid, (db) => markUpdatesRead(db, college))
    expect(await as(kid, (db) => unreadUpdates(db, college))).toBe(0)
    await expect(as(kid, (db) => db.query(`update updates set title = 'x'`))).rejects.toThrow(/permission/)
  })
})

describe('editing student details', () => {
  it('lets the hall office correct a record and a student only their phone and address', async () => {
    const anil = (await pool.query(`select id from students where user_id = $1`, [kid.id])).rows[0].id
    const edit = { name: 'Anil Kumar', contact_number: '+91 90000 11111', permanent_address: 'Pune', parent_email: 'Dad@Example.test', admission_note_ref: 'A-1' }
    await as(clerk, (db) => hall.updateStudent(db, college, anil, edit))
    expect(await as(clerk, (db) => hall.getStudent(db, college, anil))).toMatchObject({ name: 'Anil Kumar', parent_email: 'dad@example.test' })
    await expect(as(warden, (db) => hall.updateStudent(db, college, anil, edit))).rejects.toThrow(/cannot change/)
    await expect(as(kid, (db) => hall.updateStudent(db, college, anil, { ...edit, parent_email: 'me@example.test' }))).rejects.toThrow(/cannot change/)
    await as(kid, (db) => hall.updateMyContact(db, college, '98765 43210', 'Room 4, Hostel Road'))
    expect(await as(clerk, (db) => hall.getStudent(db, college, anil))).toMatchObject({ contact_number: '98765 43210', permanent_address: 'Room 4, Hostel Road', parent_email: 'dad@example.test' })
    await expect(as(kid, (db) => hall.updateMyContact(db, college, 'call me', ''))).rejects.toThrow(/does not look right/)
    await expect(as(clerk, (db) => hall.updateMyContact(db, college, '98765 43210', ''))).rejects.toThrow(/Only a student/)
  })
})

describe('student export', () => {
  it('uses the import columns and hides contact details from the mess manager', async () => {
    const office = await as(clerk, (db) => hall.exportStudents(db, college))
    expect(office.find((s) => s.name === 'Anil Kumar')).toMatchObject({ email: kid.email, hall: 'Nilgiri', room: '102', has_account: true })
    const mess = await as(cook, (db) => hall.exportStudents(db, college))
    expect(mess.length).toBeGreaterThan(0)
    expect(mess.every((s) => s.email === null && s.contact_number === null && s.parent_email === null)).toBe(true)
  })
})

describe('review fixes', () => {
  it('roll call marks a student overdue from leave as absent, not excused', async () => {
    const h = (await pool.query(`select id from halls where name = 'Nilgiri'`)).rows[0].id
    const anil = (await pool.query(`select id from students where user_id = $1`, [kid.id])).rows[0].id
    const t = (await pool.query(`select app.today()::text d`)).rows[0].d
    await pool.query(`insert into leaves(college_id, student_id, hall_id, from_date, to_date, reason, status, out_at)
                      values ($1, $2, $3, $4::date - 5, $4::date - 2, 'home', 'approved', ($4::date - 5)::timestamptz)`, [college, anil, h, t])
    const { lines } = await as(clerk, (db) => meals.rollSheet(db, h, t))
    expect(lines.find((l) => l.student_id === anil)?.on_leave).toBe(false)
    const r = await as(clerk, (db) => meals.takeRoll(db, h, t, [anil]))
    expect(r.absent_n).toBe(1)
    expect((await as(clerk, (db) => meals.absentees(db, h))).map((a) => a.name)).toContain('Anil Kumar')
    expect((await as(clerk, (db) => meals.rollSheet(db, h, t))).taken?.taken_by).toBe(clerk.name)
  })

  it('closes a room request when the student moves without approval, and withdraws it when they leave', async () => {
    const anil = (await pool.query(`select id from students where user_id = $1`, [kid.id])).rows[0].id
    const id = await as(kid, (db) => hall.requestRoomChange(db, college, 'Back to a twin', 'Missing my friends'))
    const twin = (await pool.query(`select id from rooms where number = '101'`)).rows[0].id
    await as(clerk, (db) => hall.allotRoom(db, anil, twin))
    expect((await pool.query(`select status from room_requests where id = $1`, [id])).rows[0].status).toBe('done')
    const id2 = await as(kid, (db) => hall.requestRoomChange(db, college, 'A single again', 'Changed my mind'))
    await as(clerk, (db) => hall.vacateRoom(db, anil))
    expect((await pool.query(`select status, note from room_requests where id = $1`, [id2])).rows[0]).toEqual({ status: 'withdrawn', note: 'Moved out of the hall' })
  })
})

describe('guest rooms', () => {
  it('lets a student ask, the hall office confirm without double-booking, and take the fee', async () => {
    const life = await import('@/lib/life')
    const h = (await pool.query(`select id from halls where name = 'Nilgiri'`)).rows[0].id
    const t = (await pool.query(`select app.today()::text d`)).rows[0].d
    const day = (n: number) => meals.addDays(t, n)
    await expect(as(kid, (db) => life.addGuestRoom(db, college, h, 'G1', 800))).rejects.toThrow()
    const room = await as(clerk, (db) => life.addGuestRoom(db, college, h, 'G1', 800))
    const a = await as(kid, (db) => life.requestGuestRoom(db, { room, guest: 'Mrs Kumar', relation: 'Mother', phone: '98765 00000', from: day(3), to: day(5) }))
    const b = await as(other, (db) => life.requestGuestRoom(db, { room, guest: 'Mr Rao', relation: 'Father', phone: '', from: day(4), to: day(6) }))
    await expect(as(kid, (db) => life.requestGuestRoom(db, { room, guest: 'X', relation: 'Aunt', phone: '', from: day(-1), to: day(1) }))).rejects.toThrow(/past/)
    expect((await as(kid, (db) => life.listGuestBookings(db, college))).map((x) => x.guest_name)).toEqual(['Mrs Kumar'])
    await expect(as(kid, (db) => life.decideGuestBooking(db, a, true, ''))).rejects.toThrow(/Only the hall office/)
    await as(clerk, (db) => life.decideGuestBooking(db, a, true, ''))
    await expect(as(warden, (db) => life.decideGuestBooking(db, b, true, ''))).rejects.toThrow(/already taken/)
    await as(warden, (db) => life.decideGuestBooking(db, b, false, 'Taken those nights'))
    expect((await as(clerk, (db) => life.listGuestBookings(db, college))).find((x) => x.id === a)).toMatchObject({ status: 'confirmed', fee: 1600 })
    await as(clerk, (db) => life.markGuestPaid(db, a, 'R-17'))
    await expect(as(kid, (db) => life.cancelGuestBooking(db, a))).rejects.toThrow(/refund/)
    const { listUpdates } = await import('@/lib/updates')
    expect((await as(other, (db) => listUpdates(db, college))).map((u) => u.title)).toContain('Guest room not available')

    // Once the stay has started, only the office may cancel an unpaid booking (the fee is not in the ledger).
    const c = await as(kid, (db) => life.requestGuestRoom(db, { room, guest: 'Mrs Kumar', relation: 'Mother', phone: '', from: day(10), to: day(12) }))
    await as(clerk, (db) => life.decideGuestBooking(db, c, true, ''))
    await pool.query(`update guest_bookings set from_date = $2, to_date = $3 where id = $1`, [c, day(-1), day(1)])
    await expect(as(kid, (db) => life.cancelGuestBooking(db, c))).rejects.toThrow(/stay has started/)
    await as(clerk, (db) => life.cancelGuestBooking(db, c))
    // A withdrawn request cannot be confirmed afterwards.
    const d = await as(kid, (db) => life.requestGuestRoom(db, { room, guest: 'Mr Kumar', relation: 'Father', phone: '', from: day(20), to: day(21) }))
    await as(kid, (db) => life.cancelGuestBooking(db, d))
    await expect(as(clerk, (db) => life.decideGuestBooking(db, d, true, ''))).rejects.toThrow(/withdrawn/)
  })
})

describe('assigning a worker', () => {
  it('lets the warden name who is fixing it, records it, and refuses others', async () => {
    await expect(as(kid, (db) => complaints.assignComplaint(db, messy, 'Ramesh'))).rejects.toThrow(/Only the hall warden|No such complaint/)
    await expect(as(warden, (db) => complaints.assignComplaint(db, repair, 'Ramesh'))).rejects.toThrow(/closed/)
    // The student's room was vacated by an earlier test, so file this one directly.
    const other = (await pool.query(`insert into complaints (college_id, student_id, hall_id, category, title)
      select college_id, student_id, hall_id, 'repair', 'Fan not working' from complaints where id = $1 returning id`, [repair])).rows[0].id
    await expect(as(warden, (db) => complaints.assignComplaint(db, other, '  '))).rejects.toThrow(/worker/)
    await as(warden, (db) => complaints.assignComplaint(db, other, '  Ramesh, electrician '))
    const c = (await as(kid, (db) => complaints.getComplaint(db, other)))!
    expect([c.assigned_to, c.status, c.reports.at(-1)?.body]).toEqual(['Ramesh, electrician', 'in_progress', 'Assigned to Ramesh, electrician'])
  })
})
