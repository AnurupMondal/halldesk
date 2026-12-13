import { afterAll, beforeAll, expect, it } from 'vitest'
import { pool, withUser } from '@/lib/db'
import { migrate } from '@/lib/migrate'
import * as hall from '@/lib/hall'

const admin = { id: 'u-admin', name: 'Asha Admin', email: 'asha@example.test' }
const clerk = { id: 'u-clerk', name: 'Ravi Clerk', email: 'ravi@example.test' }
const kid = { id: 'u-kid', name: 'Priya Nair', email: 'priya@example.test' }
let college = '', nilgiri = '', studentId = '', token = ''

beforeAll(async () => {
  await pool.query('drop schema if exists public cascade; drop schema if exists app cascade; create schema public;')
  await migrate(pool)
})
afterAll(() => pool.end())

it('lets an admin create a college, add halls and rooms, and invite a clerk', async () => {
  college = await hall.createCollege(admin, 'Test College')
  const clerkToken = await withUser(admin.id, 'web', async (db) => {
    nilgiri = await hall.saveHall(db, college, { name: 'Nilgiri', rent_single: 2000, rent_twin: 1500, amenity_charge: 300 })
    expect(await hall.addRooms(db, college, nilgiri, '101-102', 'twin')).toBe(2)
    expect(await hall.addRooms(db, college, nilgiri, '101-103', 'single')).toBe(1) // 101, 102 already exist
    return hall.createInvite(db, college, clerk.email, 'hall_clerk', { hallId: nilgiri })
  })
  await expect(hall.acceptInvite(clerkToken, kid)).rejects.toThrow(/for ravi@example.test/)
  expect(await hall.acceptInvite(clerkToken, clerk)).toBe(college)
  await expect(hall.acceptInvite(clerkToken, clerk)).rejects.toThrow(/already been used/)
})

it('lets the clerk admit and allot, and the student see only their own record', async () => {
  await withUser(clerk.id, 'web', async (db) => {
    ;({ id: studentId, token } = await hall.admitStudent(db, college, { name: 'Priya Nair', email: 'Priya@Example.test' }))
    const [room] = await hall.listRooms(db, college, { vacantOnly: true })
    await hall.allotRoom(db, studentId, room.id)
  })
  await hall.acceptInvite(token, kid)
  const seen = await withUser(kid.id, 'web', (db) => hall.listStudents(db, college))
  expect(seen.map((s) => s.name)).toEqual(['Priya Nair'])
  expect(seen[0].room).toBe('101')
})

it('moves a student to another room, keeping history, and counts occupancy', async () => {
  await withUser(clerk.id, 'agent', async (db) => {
    const rooms = await hall.listRooms(db, college, { hallId: nilgiri })
    await hall.allotRoom(db, studentId, rooms.find((r) => r.number === '103')!.id)
    const s = await hall.getStudent(db, college, studentId)
    expect(s?.current?.room).toBe('103')
    expect(s?.allotments).toHaveLength(2)
    const o = await hall.occupancy(db, college)
    expect(o.total).toEqual({ rooms: 3, beds: 5, occupied: 1, out_beds: 0, vacant: 4 })
  })
})

it('refuses a full single room with a readable message', async () => {
  await withUser(admin.id, 'web', async (db) => {
    const other = await hall.admitStudent(db, college, { name: 'Aarav Sharma', email: 'aarav@example.test' })
    const room103 = (await hall.listRooms(db, college)).find((r) => r.number === '103')!
    await expect(hall.allotRoom(db, other.id, room103.id)).rejects.toThrow('Room 103 is full')
  })
})

it('keeps settings to the admin', async () => {
  await expect(withUser(clerk.id, 'web', (db) => hall.updateCollege(db, college, { name: 'X' }))).rejects.toThrow(/Only the college admin/)
  await withUser(admin.id, 'web', (db) => hall.updateCollege(db, college, { modules: ['payouts'] }))
  const c = await withUser(admin.id, 'web', (db) => hall.getCollege(db, college))
  expect(c?.modules).toEqual(['admission', 'charges', 'mess', 'payouts'])
})
