import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { pool, withUser } from '@/lib/db'
import { migrate } from '@/lib/migrate'
import { MODULES } from '@/lib/modules'
import * as hall from '@/lib/hall'
import * as money from '@/lib/money'
import * as life from '@/lib/life'

const admin = { id: 'l-admin', name: 'Asha Admin', email: 'asha@example.test' }
const warden = { id: 'l-warden', name: 'Meena Warden', email: 'meena@example.test' }
const clerk = { id: 'l-clerk', name: 'Ravi Clerk', email: 'ravi@example.test' }
const kid = { id: 'l-kid', name: 'Anil', email: 'anil@example.test' }
const kid2 = { id: 'l-kid2', name: 'Bina', email: 'bina@example.test' }
const away = { id: 'l-kid3', name: 'Chetan', email: 'chetan@example.test' }

let college = '', nilgiri = '', kaveri = '', mess = '', anil = '', bina = '', chetan = ''
const as = <T>(u: { id: string }, fn: Parameters<typeof withUser<T>>[2]) => withUser(u.id, 'web', fn)

beforeAll(async () => {
  await pool.query('drop schema if exists public cascade; drop schema if exists app cascade; create schema public;')
  await migrate(pool)
  college = await hall.createCollege(admin, 'Life College')
  await withUser(admin.id, 'web', (db) => hall.updateCollege(db, college, { modules: MODULES.map((x) => x.key) }))  // every module on
  await as(admin, async (db) => {
    mess = await money.saveMess(db, college, { name: 'Central Mess', monthly_rate: 3000 })
    nilgiri = await hall.saveHall(db, college, { name: 'Nilgiri', rent_single: 0, rent_twin: 0, amenity_charge: 0, mess_id: mess })
    kaveri = await hall.saveHall(db, college, { name: 'Kaveri', rent_single: 0, rent_twin: 0, amenity_charge: 0 })
    await hall.addRooms(db, college, nilgiri, '101', 'twin')
    await hall.addRooms(db, college, kaveri, '201', 'single')
    anil = (await hall.admitStudent(db, college, { name: 'Anil', email: kid.email })).id
    bina = (await hall.admitStudent(db, college, { name: 'Bina', email: kid2.email })).id
    chetan = (await hall.admitStudent(db, college, { name: 'Chetan', email: away.email })).id
  })
  const add = (u: { id: string; name: string }, role: string, h: string | null) =>
    pool.query(`insert into memberships(college_id, user_id, role, hall_id, name) values ($1,$2,$3,$4,$5)`, [college, u.id, role, h, u.name])
  await add(warden, 'hall_warden', nilgiri); await add(clerk, 'hall_clerk', nilgiri)
  for (const [u, s] of [[kid, anil], [kid2, bina], [away, chetan]] as const) {
    await add(u, 'student', null)
    await pool.query(`update students set user_id = $1 where id = $2`, [u.id, s])
  }
  const r101 = (await pool.query(`select id from rooms where number = '101'`)).rows[0].id
  const r201 = (await pool.query(`select id from rooms where number = '201'`)).rows[0].id
  await pool.query(`insert into allotments(student_id, room_id) values ($1, $3), ($2, $3), ($4, $5)`, [anil, bina, r101, chetan, r201])
})
afterAll(() => pool.end())

describe('notices', () => {
  it('go to the whole college or one hall', async () => {
    await as(admin, (db) => life.postNotice(db, college, { title: 'Holiday on Monday', pinned: true }))
    await as(clerk, (db) => life.postNotice(db, college, { hall_id: nilgiri, title: 'Water off 10 to 12' }))
    await as(warden, (db) => life.postNotice(db, college, { hall_id: nilgiri, title: 'Hall day', event_at: '2099-01-10T18:00:00+05:30', place: 'Lawn' }))
    await expect(as(clerk, (db) => life.postNotice(db, college, { title: 'For everyone' }))).rejects.toThrow()
    await expect(as(kid, (db) => life.postNotice(db, college, { hall_id: nilgiri, title: 'Party' }))).rejects.toThrow()
    expect((await as(kid, (db) => life.listNotices(db, college))).map((n) => n.title)).toEqual(['Holiday on Monday', 'Water off 10 to 12', 'Hall day'])
    expect((await as(away, (db) => life.listNotices(db, college))).map((n) => n.title)).toEqual(['Holiday on Monday'])
  })
})

describe('lost and found', () => {
  it('is open to everyone and closed by the poster or staff', async () => {
    const id = await as(kid, (db) => life.postLostFound(db, college, { kind: 'lost', title: 'Blue water bottle', place: 'Library' }))
    await expect(as(away, (db) => life.resolveLostFound(db, id))).rejects.toThrow(/Only whoever posted/)
    expect((await as(away, (db) => life.listLostFound(db, college))).map((i) => [i.title, i.mine])).toEqual([['Blue water bottle', false]])
    await as(kid, (db) => life.resolveLostFound(db, id))
    await expect(as(kid, (db) => db.query(`update lost_found set title = 'x' where id = $1`, [id]))).rejects.toThrow(/permission/)
  })
})

describe('visitor log', () => {
  it('is kept by the hall office; a student sees visits to them', async () => {
    const v = await as(clerk, (db) => life.logVisit(db, college, { hall_id: nilgiri, name: 'Mr Rao', student_id: anil, purpose: 'Father' }))
    await expect(as(clerk, (db) => life.logVisit(db, college, { hall_id: kaveri, name: 'X' }))).rejects.toThrow()
    expect((await as(kid, (db) => life.listVisits(db, college))).map((x) => x.name)).toEqual(['Mr Rao'])
    expect(await as(kid2, (db) => life.listVisits(db, college))).toEqual([])
    expect((await as(clerk, (db) => life.listVisits(db, college, { inside: true }))).length).toBe(1)
    await as(clerk, (db) => life.signOutVisit(db, v))
    expect((await as(clerk, (db) => life.listVisits(db, college, { inside: true }))).length).toBe(0)
  })
})

describe('elections', () => {
  it('lets each voter vote once per post, secretly, with results after closing', async () => {
    const soon = new Date(Date.now() + 3600e3).toISOString(), later = new Date(Date.now() + 7200e3).toISOString()
    await expect(as(clerk, (db) => life.createElection(db, college, { hall_id: nilgiri, title: 'x', opens_at: soon, closes_at: later }))).rejects.toThrow(/Only the hall warden/)
    const e = await as(warden, (db) => life.createElection(db, college, { hall_id: nilgiri, title: 'Hall council 2026', opens_at: soon, closes_at: later }))
    const a = await as(warden, (db) => life.addCandidate(db, e, 'General secretary', anil, 'Better wifi'))
    await as(warden, (db) => life.addCandidate(db, e, 'General secretary', bina))
    await expect(as(warden, (db) => life.addCandidate(db, e, 'General secretary', chetan))).rejects.toThrow(/one of the voters/)
    await expect(as(kid, (db) => life.castVote(db, a))).rejects.toThrow(/not opened/)

    await pool.query(`update elections set opens_at = now() - interval '1 minute' where id = $1`, [e])
    await expect(as(warden, (db) => life.addCandidate(db, e, 'Treasurer', bina))).rejects.toThrow(/fixed/)
    await as(kid, (db) => life.castVote(db, a))
    await as(kid2, (db) => life.castVote(db, a))
    await expect(as(kid, (db) => life.castVote(db, a))).rejects.toThrow(/already voted for General secretary/)
    await expect(as(away, (db) => life.castVote(db, a))).rejects.toThrow(/not a voter/)
    await expect(as(kid, (db) => db.query(`select * from votes`))).rejects.toThrow(/permission/)
    await expect(as(kid, (db) => db.query(`select student_id from candidates`))).rejects.toThrow(/permission/)
    await expect(as(clerk, (db) => db.query(`update notices set posted_by = 'someone'`))).rejects.toThrow(/permission/)
    const open = (await as(kid, (db) => life.getElection(db, e)))!
    expect(open).toMatchObject({ state: 'open', voted: ['General secretary'], turnout: { voters: 2, voted: 2 } })
    expect(open.candidates.every((k) => k.votes === null)).toBe(true)

    await pool.query(`update elections set closes_at = now() where id = $1`, [e])
    const done = (await as(away, (db) => life.getElection(db, e)))!
    expect(done.candidates.map((k) => [k.name, k.votes])).toEqual([['Anil', 2], ['Bina', 0]])
  })

  it('runs a mess committee election among the halls the mess serves', async () => {
    const past = new Date(Date.now() - 60e3).toISOString(), later = new Date(Date.now() + 7200e3).toISOString()
    const e = await as(admin, (db) => life.createElection(db, college, { mess_id: mess, title: 'Mess committee', opens_at: past, closes_at: later }))
    const el = (await as(away, (db) => life.getElection(db, e)))!
    expect([el.scope, el.can_vote, el.turnout.voters]).toEqual(['Central Mess committee', false, 2])
  })
})

describe('notices to confirm', () => {
  it('lets residents confirm they have read a notice, and its poster see who has not', async () => {
    const id = await as(clerk, (db) => life.postNotice(db, college, { hall_id: nilgiri, title: 'New gate time: 10 pm', needs_ack: true }))
    const plain = await as(clerk, (db) => life.postNotice(db, college, { hall_id: nilgiri, title: 'Tea at five' }))
    await expect(as(kid, (db) => life.ackNotice(db, plain))).rejects.toThrow(/does not ask/)
    await expect(as(away, (db) => life.ackNotice(db, id))).rejects.toThrow(/No such notice/)  // lives in Kaveri
    await as(kid, (db) => life.ackNotice(db, id))
    await as(kid, (db) => life.ackNotice(db, id))  // twice is fine
    const mine = (await as(kid, (db) => life.listNotices(db, college))).find((n) => n.id === id)!
    expect(mine).toMatchObject({ needs_ack: true, acked: true })
    const office = (await as(clerk, (db) => life.listNotices(db, college))).find((n) => n.id === id)!
    expect([office.acks, office.audience]).toEqual([1, 2])
    const readers = await as(clerk, (db) => life.noticeReaders(db, id))
    expect(readers.map((r) => [r.name, !!r.acked_at])).toEqual([['Bina', false], ['Anil', true]])
    await expect(as(kid, (db) => life.noticeReaders(db, id))).rejects.toThrow(/Only whoever can post/)
  })
})

describe('expected visitors', () => {
  it('lets a resident tell the gate whom to expect, and the gate sign them in with one click', async () => {
    const t = (await pool.query(`select app.today()::text d`)).rows[0].d as string
    await expect(as(clerk, (db) => life.expectVisitor(db, college, { name: 'X', phone: '', on: t, note: '' }))).rejects.toThrow(/Only a resident/)
    await expect(as(kid, (db) => life.expectVisitor(db, college, { name: 'Mr Rao', phone: '', on: '2020-01-01', note: '' }))).rejects.toThrow(/today to two weeks/)
    const e = await as(kid, (db) => life.expectVisitor(db, college, { name: 'Mr Rao', phone: '98765 11111', on: t, note: 'Father' }))
    expect((await as(away, (db) => life.listExpected(db, college))).map((x) => x.id)).not.toContain(e)
    const gate = await as(clerk, (db) => life.listExpected(db, college, { day: t }))
    expect(gate.find((x) => x.id === e)).toMatchObject({ name: 'Mr Rao', student: 'Anil', arrived: false })
    await expect(as(kid, (db) => life.arriveExpected(db, e))).rejects.toThrow(/Only the hall office/)
    const v = await as(clerk, (db) => life.arriveExpected(db, e))
    await expect(as(clerk, (db) => life.arriveExpected(db, e))).rejects.toThrow(/Already signed in/)
    await expect(as(kid, (db) => life.cancelExpected(db, e))).rejects.toThrow(/already arrived/)
    expect((await as(kid, (db) => life.listVisits(db, college))).find((x) => x.id === v)).toMatchObject({ name: 'Mr Rao', purpose: 'Father' })
  })
})

describe('after a student moves hall', () => {
  it('drops their confirmation from the old hall’s count and cancels the visitors they expected there', async () => {
    const t = (await pool.query(`select app.today()::text d`)).rows[0].d as string
    const n = await as(clerk, (db) => life.postNotice(db, college, { hall_id: nilgiri, title: 'Fire drill on Friday', needs_ack: true }))
    await as(kid, (db) => life.ackNotice(db, n))
    const e = await as(kid, (db) => life.expectVisitor(db, college, { name: 'Mrs Rao', phone: '', on: t, note: '' }))
    await pool.query(`insert into rooms (college_id, hall_id, number, type) values ($1, $2, '202', 'single')`, [college, kaveri])
    const r202 = (await pool.query(`select id from rooms where number = '202'`)).rows[0].id
    await pool.query(`update allotments set end_date = current_date where student_id = $1 and end_date is null`, [anil])
    await pool.query(`insert into allotments (student_id, room_id) values ($1, $2)`, [anil, r202])
    const office = (await as(clerk, (db) => life.listNotices(db, college))).find((x) => x.id === n)!
    expect([office.acks, office.audience]).toEqual([0, 1])
    await expect(as(clerk, (db) => life.arriveExpected(db, e))).rejects.toThrow(/cancelled/)
  })
})

it('keeps expected visitors when a student moves to another room in the same hall', async () => {
  const t = (await pool.query(`select app.today()::text d`)).rows[0].d as string
  const e = await as(kid2, (db) => life.expectVisitor(db, college, { name: 'Mr Sen', phone: '', on: t, note: '' }))
  await pool.query(`insert into rooms (college_id, hall_id, number, type) values ($1, $2, '102', 'single')`, [college, nilgiri])
  const r102 = (await pool.query(`select id from rooms where number = '102'`)).rows[0].id
  await as(admin, (db) => hall.allotRoom(db, bina, r102))
  await as(clerk, (db) => life.arriveExpected(db, e))
})
