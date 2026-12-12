import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { PoolClient } from 'pg'
import { asSystem, pool, withUser } from '@/lib/db'
import { migrate } from '@/lib/migrate'

const ids: Record<string, string> = {}

async function insert(c: PoolClient, sql: string, params: unknown[]) {
  return (await c.query(sql, params)).rows[0].id as string
}

beforeAll(async () => {
  await pool.query('drop schema if exists public cascade; drop schema if exists app cascade; create schema public;')
  await migrate(pool)
  await asSystem(async (c) => {
    ids.X = await insert(c, `insert into colleges(name) values ($1) returning id`, ['College X'])
    ids.Y = await insert(c, `insert into colleges(name) values ($1) returning id`, ['College Y'])
    const hall = (college: string, name: string) =>
      insert(c, `insert into halls(college_id, name) values ($1, $2) returning id`, [college, name])
    ids.A = await hall(ids.X, 'Hall A')
    ids.B = await hall(ids.X, 'Hall B')
    ids.Y1 = await hall(ids.Y, 'Hall Y1')
    const room = (college: string, h: string, n: string, t: string) =>
      insert(c, `insert into rooms(college_id, hall_id, number, type) values ($1,$2,$3,$4) returning id`, [college, h, n, t])
    ids.A101 = await room(ids.X, ids.A, '101', 'twin')
    ids.A102 = await room(ids.X, ids.A, '102', 'single')
    ids.B101 = await room(ids.X, ids.B, '101', 'twin')
    const member = (college: string, user: string, role: string, h: string | null) =>
      c.query(`insert into memberships(college_id, user_id, role, hall_id) values ($1,$2,$3,$4)`, [college, user, role, h])
    await member(ids.X, 'admin1', 'admin', null)
    await member(ids.X, 'clerkA', 'hall_clerk', ids.A)
    await member(ids.X, 'clerkB', 'hall_clerk', ids.B)
    await member(ids.X, 'stu1', 'student', null)
    await member(ids.Y, 'adminY', 'admin', null)
    const student = (college: string, name: string, user: string | null) =>
      insert(c, `insert into students(college_id, name, email, user_id) values ($1,$2,$3,$4) returning id`,
        [college, name, `${name}@example.test`, user])
    ids.s1 = await student(ids.X, 's1', 'stu1')
    ids.s2 = await student(ids.X, 's2', null)
    ids.s3 = await student(ids.X, 's3', null)
    ids.s4 = await student(ids.X, 's4', null)
    ids.sY = await student(ids.Y, 'sY', null)
  })
})

afterAll(() => pool.end())

const allot = (user: string, student: string, room: string, via: 'web' | 'agent' = 'web') =>
  withUser(user, via, (c) => c.query(`insert into allotments(student_id, room_id) values ($1, $2)`, [student, room]))

const visibleStudents = (user: string) =>
  withUser(user, 'web', async (c) => (await c.query(`select name from students order by name`)).rows.map((r) => r.name))

describe('allotment rules', () => {
  it('fills a twin room with two students and refuses a third', async () => {
    await allot('admin1', ids.s1, ids.A101)
    await allot('admin1', ids.s2, ids.A101)
    await expect(allot('admin1', ids.s3, ids.A101)).rejects.toThrow(/full/)
  })

  it('keeps one active allotment per student', async () => {
    await expect(allot('admin1', ids.s1, ids.A102)).rejects.toThrow()
  })

  it('lets a student move after vacating, keeping history', async () => {
    await withUser('admin1', 'web', (c) =>
      c.query(`update allotments set end_date = current_date where student_id = $1 and end_date is null`, [ids.s1]))
    await allot('admin1', ids.s1, ids.A102)
    const rows = await withUser('admin1', 'web', async (c) =>
      (await c.query(`select room_id, end_date from allotments where student_id = $1 order by start_date, end_date nulls last`, [ids.s1])).rows)
    expect(rows).toHaveLength(2)
    expect(rows[1].room_id).toBe(ids.A102)
  })

  it('refuses changing an allotment to another room', async () => {
    await expect(withUser('admin1', 'web', (c) =>
      c.query(`update allotments set room_id = $1 where student_id = $2`, [ids.B101, ids.s2]))).rejects.toThrow()
  })

  it('stops a clerk allotting into another hall', async () => {
    await expect(allot('clerkA', ids.s3, ids.B101)).rejects.toThrow()
    await allot('clerkB', ids.s4, ids.B101)
  })

  it('refuses a room from another college', async () => {
    await expect(asSystem((c) =>
      c.query(`insert into allotments(student_id, room_id) values ($1, $2)`, [ids.sY, ids.A101]))).rejects.toThrow()
  })
})

describe('who sees what', () => {
  it('shows a clerk their hall and unallotted students only', async () => {
    expect(await visibleStudents('clerkA')).toEqual(['s1', 's2', 's3'])
    expect(await visibleStudents('clerkB')).toEqual(['s3', 's4'])
  })

  it('shows a student only themself', async () => {
    expect(await visibleStudents('stu1')).toEqual(['s1'])
  })

  it('never shows another college', async () => {
    expect(await visibleStudents('admin1')).toEqual(['s1', 's2', 's3', 's4'])
    const halls = await withUser('admin1', 'web', async (c) => (await c.query(`select name from halls order by name`)).rows.map((r) => r.name))
    expect(halls).toEqual(['Hall A', 'Hall B'])
  })

  it('shows nothing to someone with no membership', async () => {
    expect(await visibleStudents('stranger')).toEqual([])
  })

  it('lets only the admin change settings', async () => {
    const r = await withUser('clerkA', 'web', (c) => c.query(`update colleges set name = 'Hacked' where id = $1`, [ids.X]))
    expect(r.rowCount).toBe(0)
  })
})

describe('audit log', () => {
  it('records who changed what and whether an agent did it', async () => {
    await withUser('admin1', 'agent', (c) =>
      c.query(`update allotments set end_date = current_date where student_id = $1 and end_date is null`, [ids.s4]))
    const rows = await withUser('admin1', 'web', async (c) =>
      (await c.query(`select actor, via, action from audit_log where entity = 'allotments' order by id`)).rows)
    expect(rows[0]).toMatchObject({ actor: 'admin1', via: 'web', action: 'insert' })
    expect(rows.at(-1)).toMatchObject({ actor: 'admin1', via: 'agent', action: 'update' })
  })

  it('is hidden from clerks', async () => {
    const n = await withUser('clerkA', 'web', async (c) => (await c.query(`select count(*)::int n from audit_log`)).rows[0].n)
    expect(n).toBe(0)
  })

  it('cannot be edited or deleted, even by the system', async () => {
    await expect(withUser('admin1', 'web', (c) => c.query(`update audit_log set action = 'x'`))).rejects.toThrow()
    await expect(asSystem((c) => c.query(`delete from audit_log`))).rejects.toThrow()
  })
})
