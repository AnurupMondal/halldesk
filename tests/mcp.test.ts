import { afterAll, beforeAll, expect, it } from 'vitest'
import { createMcpHandler } from '@modelcontextprotocol/server'
import { pool, withUser } from '@/lib/db'
import { migrate } from '@/lib/migrate'
import * as hall from '@/lib/hall'
import { buildServer } from '@/lib/mcp-tools'

const admin = { id: 'u-admin', name: 'Asha Admin', email: 'asha@example.test' }
const outsider = { id: 'u-out', name: 'Out Sider', email: 'out@example.test' }
let college = '', roomId = ''

// The same handler the route uses, minus the token check (requireMcpAuth is tested by the 401 probe).
const call = async (userId: string, method: string, params: object = {}) => {
  const handler = createMcpHandler(() => buildServer(userId))
  const res = await handler.fetch(new Request('http://localhost/api/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-11-25' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  }))
  const text = await res.text()
  const json = text.startsWith('{') ? JSON.parse(text) : JSON.parse(text.split('\n').find((l) => l.startsWith('data:'))!.slice(5))
  return json.result ?? json.error
}
const tool = async (userId: string, name: string, args: object) => {
  const r = await call(userId, 'tools/call', { name, arguments: args })
  return { error: !!r.isError, data: r.isError ? r.content[0].text : JSON.parse(r.content[0].text) }
}

beforeAll(async () => {
  await pool.query('drop schema if exists public cascade; drop schema if exists app cascade; create schema public;')
  await migrate(pool)
  college = await hall.createCollege(admin, 'Agent College')
  await withUser(admin.id, 'web', async (db) => {
    const h = await hall.saveHall(db, college, { name: 'Nilgiri', rent_single: 2000, rent_twin: 1500, amenity_charge: 300 })
    await hall.addRooms(db, college, h, '101', 'single')
    roomId = (await hall.listRooms(db, college))[0].id
  })
})
afterAll(() => pool.end())

it('lists the tools', async () => {
  const r = await call(admin.id, 'tools/list')
  expect(r.tools.map((t: { name: string }) => t.name)).toEqual(expect.arrayContaining(['list_colleges', 'admit_student', 'allot_room', 'occupancy', 'audit_log']))
})

it('lets an agent admit and allot as the person, logged as agent', async () => {
  const colleges = await tool(admin.id, 'list_colleges', {})
  expect(colleges.data[0].id).toBe(college)
  const admitted = await tool(admin.id, 'admit_student', { college_id: college, name: 'Kavya Iyer', email: 'kavya@example.test', room_id: roomId })
  expect(admitted.error).toBe(false)
  expect(admitted.data.invite_link).toMatch(/\/invite\//)
  expect((await tool(admin.id, 'occupancy', { college_id: college })).data.total.occupied).toBe(1)
  const second = await tool(admin.id, 'admit_student', { college_id: college, name: 'Second', email: 'second@example.test', room_id: roomId })
  expect(second).toMatchObject({ error: true, data: expect.stringMatching(/full/) })
  const log = await tool(admin.id, 'audit_log', { college_id: college })
  expect(log.data.filter((e: { via: string }) => e.via === 'agent').length).toBeGreaterThan(0)
})

it('gives an outsider nothing and rejects bad ids with a readable error', async () => {
  expect((await tool(outsider.id, 'list_students', { college_id: college })).data).toEqual([])
  expect(await tool(admin.id, 'get_student', { college_id: college, student_id: 'nope' })).toMatchObject({ error: true })
})

it('hides charges tools behind the module switch', async () => {
  const off = await tool(admin.id, 'list_hall_dues', { college_id: college })
  expect(off).toMatchObject({ error: true, data: expect.stringMatching(/switched off/) })
  await withUser(admin.id, 'web', (db) => hall.updateCollege(db, college, { modules: ['charges'] }))
  const on = await tool(admin.id, 'list_hall_dues', { college_id: college })
  expect(on.error).toBe(false)
  expect(on.data[0]).toMatchObject({ name: 'Kavya Iyer', due: 0 })
})

it('lists mess and leave tools, gated by their modules', async () => {
  const off = await tool(admin.id, 'list_leaves', { college_id: college })
  expect(off).toMatchObject({ error: true, data: expect.stringMatching(/switched off/) })
  await withUser(admin.id, 'web', (db) => hall.updateCollege(db, college, { modules: ['charges', 'leave'] }))
  const on = await tool(admin.id, 'list_leaves', { college_id: college })
  expect(on).toMatchObject({ error: false, data: [] })
})

it("refuses another college's mess, hall or student, even with a module on here", async () => {
  // The admin runs a second college whose mess module is off.
  const other = await hall.createCollege(admin, 'Second College')
  const { messId, hallId } = await withUser(admin.id, 'web', async (db) => ({
    messId: await (await import('@/lib/money')).saveMess(db, other, { name: 'Off Mess', monthly_rate: 3000 }),
    hallId: await hall.saveHall(db, other, { name: 'Kaveri', rent_single: 2000, rent_twin: 1500, amenity_charge: 300 }),
  }))
  await withUser(admin.id, 'web', (db) => hall.updateCollege(db, college, { modules: ['charges', 'leave', 'mess'] }))
  const menu = await tool(admin.id, 'set_menu', { college_id: college, mess_id: messId, weekday: 1, meal: 'lunch', items: 'Rice' })
  expect(menu).toMatchObject({ error: true, data: 'No such mess in this college' })
  expect(await tool(admin.id, 'list_hall_dues', { college_id: college, hall_id: hallId })).toMatchObject({ error: true, data: 'No such hall in this college' })
})

it('refuses dates that do not exist, in words', async () => {
  const r = await tool(admin.id, 'skip_meal', { college_id: college, day: '2026-02-30', meal: 'lunch', skip: true })
  expect(r.error).toBe(true)
  expect(r.data).toMatch(/real date/)
  expect(r.data).not.toMatch(/out of range/)
})

it('takes no new records for a switched-off module, by any route', async () => {
  const { postNotice } = await import('@/lib/life')
  await expect(withUser(admin.id, 'web', (db) => postNotice(db, college, { title: 'Water cut on Sunday' }))).rejects.toThrow(/hall life module is switched off/)
  const viaAgent = await tool(admin.id, 'post_notice', { college_id: college, title: 'Water cut on Sunday' })
  expect(viaAgent).toMatchObject({ error: true, data: expect.stringMatching(/switched off/) })
})

it('tells an agent what needs attention, and makes a parent link only for those allowed', async () => {
  const todo = await tool(admin.id, 'needs_attention', { college_id: college })
  expect(todo.error).toBe(false)
  expect(Array.isArray(todo.data)).toBe(true)
  expect((await tool(outsider.id, 'needs_attention', { college_id: college })).error).toBe(true)

  const { id } = await withUser(admin.id, 'web', (db) => hall.admitStudent(db, college, { name: 'Meera', email: 'meera@example.test' }))
  const first = await tool(admin.id, 'parent_link', { college_id: college, student_id: id })
  expect(first.data.url).toMatch(/\/parent\/view\/[0-9a-f]{64}$/)
  expect((await tool(admin.id, 'parent_link', { college_id: college, student_id: id })).data.url).toBe(first.data.url)
  expect((await tool(admin.id, 'parent_link', { college_id: college, student_id: id, renew: true })).data.url).not.toBe(first.data.url)
  expect((await tool(outsider.id, 'parent_link', { college_id: college, student_id: id })).error).toBe(true)
})
