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
