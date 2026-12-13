import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { pool, withUser } from '@/lib/db'
import { migrate } from '@/lib/migrate'
import { MODULES } from '@/lib/modules'
import * as hall from '@/lib/hall'
import * as accounts from '@/lib/accounts'

const admin = { id: 'a-admin', name: 'Asha Admin', email: 'asha@example.test' }
const warden = { id: 'a-warden', name: 'Meena Warden', email: 'meena@example.test' }
const clerk = { id: 'a-clerk', name: 'Ravi Clerk', email: 'ravi@example.test' }
const hmc = { id: 'a-hmc', name: 'Hari HMC', email: 'hari@example.test' }
const otherClerk = { id: 'a-clerk2', name: 'Sita Clerk', email: 'sita@example.test' }

let college = '', nilgiri = '', kaveri = '', cook = '', guard = ''
const as = <T>(u: { id: string }, fn: Parameters<typeof withUser<T>>[2]) => withUser(u.id, 'web', fn)

beforeAll(async () => {
  await pool.query('drop schema if exists public cascade; drop schema if exists app cascade; create schema public;')
  await migrate(pool)
  college = await hall.createCollege(admin, 'Accounts College')
  await withUser(admin.id, 'web', (db) => hall.updateCollege(db, college, { modules: MODULES.map((x) => x.key) }))  // every module on
  await as(admin, async (db) => {
    nilgiri = await hall.saveHall(db, college, { name: 'Nilgiri', rent_single: 0, rent_twin: 0, amenity_charge: 0 })
    kaveri = await hall.saveHall(db, college, { name: 'Kaveri', rent_single: 0, rent_twin: 0, amenity_charge: 0 })
  })
  const add = (u: { id: string; name: string }, role: string, h: string | null) =>
    pool.query(`insert into memberships(college_id, user_id, role, hall_id, name) values ($1,$2,$3,$4,$5)`, [college, u.id, role, h, u.name])
  await add(warden, 'hall_warden', nilgiri); await add(clerk, 'hall_clerk', nilgiri); await add(hmc, 'controlling_warden', null); await add(otherClerk, 'hall_clerk', kaveri)
})
afterAll(() => pool.end())

describe('payroll', () => {
  it('pays daily rate × days in the month less leave, and needs two people', async () => {
    cook = await as(clerk, (db) => accounts.addStaff(db, college, { hall_id: nilgiri, name: 'Lakshmi', job: 'Cook', daily_pay: 500, joined_on: '2026-01-01' }))
    guard = await as(clerk, (db) => accounts.addStaff(db, college, { hall_id: nilgiri, name: 'Raju', job: 'Guard', daily_pay: 400, joined_on: '2026-11-21' }))
    await expect(as(otherClerk, (db) => accounts.addStaff(db, college, { hall_id: nilgiri, name: 'X', job: 'Y', daily_pay: 1 }))).rejects.toThrow()
    for (const d of ['2026-11-03', '2026-11-04']) await as(clerk, (db) => accounts.setStaffLeave(db, college, cook, d, true))
    await expect(as(otherClerk, (db) => accounts.setStaffLeave(db, college, cook, '2026-11-05', true))).rejects.toThrow()

    const lines = await as(clerk, (db) => accounts.payrollPreview(db, college, '2026-11-01'))
    expect(lines.map((l) => [l.name, l.days, l.leave_days, l.amount])).toEqual([['Lakshmi', 30, 2, 14000], ['Raju', 10, 0, 4000]])

    await expect(as(clerk, (db) => accounts.preparePayroll(db, college, accounts.monthOf(new Date())))).rejects.toThrow(/after the month ends/)
    const run = await as(clerk, (db) => accounts.preparePayroll(db, college, '2026-11-01'))
    await expect(as(clerk, (db) => accounts.preparePayroll(db, college, '2026-11-01'))).rejects.toThrow(/already been prepared/)
    await expect(as(clerk, (db) => accounts.setStaffLeave(db, college, cook, '2026-11-06', true))).rejects.toThrow(/already prepared/)
    await expect(as(clerk, (db) => accounts.approvePayroll(db, run))).rejects.toThrow(/Only a warden/)
    await as(warden, (db) => accounts.approvePayroll(db, run))
    const r = (await as(hmc, (db) => accounts.getPayroll(db, run)))!
    expect(r).toMatchObject({ total: 18000, prepared_by: 'Ravi Clerk', approved_by: 'Meena Warden' })
    await expect(as(clerk, (db) => accounts.discardPayroll(db, run, 'oops'))).rejects.toThrow(/approved payroll/)
    await expect(pool.query(`update payroll_lines set amount = 1`)).rejects.toThrow()
    await expect(as(clerk, (db) => db.query(`update staff set hall_id = $1 where id = $2`, [kaveri, cook]))).rejects.toThrow(/permission denied/)
  })
})

describe('grants and expenses', () => {
  it('lets only the controlling warden record and share the grant, within what was received', async () => {
    await expect(as(admin, (db) => accounts.recordGrant(db, college, 100000, '2026-06-01'))).rejects.toThrow(/controlling warden/)
    await as(hmc, (db) => accounts.recordGrant(db, college, 100000, '2026-06-01', 'State grant'))
    await expect(as(hmc, (db) => accounts.recordGrant(db, college, -500, '2026-06-02'))).rejects.toThrow(/needs a note/)
    await as(hmc, (db) => accounts.setShare(db, college, '2026-27', nilgiri, 60000))
    await expect(as(hmc, (db) => accounts.setShare(db, college, '2026-27', kaveri, 50000))).rejects.toThrow(/add up to ₹110000/)
    await as(hmc, (db) => accounts.setShare(db, college, '2026-27', kaveri, 40000))
    await expect(as(warden, (db) => accounts.setShare(db, college, '2026-27', nilgiri, 1))).rejects.toThrow(/controlling warden/)
    const y = await as(hmc, (db) => accounts.grantYear(db, college, '2026-27'))
    expect(y).toMatchObject({ received: 100000, shared: 100000, unshared: 0 })
    await expect(as(hmc, (db) => accounts.recordGrant(db, college, -600, '2026-06-02', 'Entered wrong'))).rejects.toThrow(/lower the shares first/)
  })

  it('flags overspending without blocking it, and reverses instead of deleting', async () => {
    const big = await as(clerk, (db) => accounts.recordExpense(db, { hall_id: nilgiri, spent_on: '2026-07-10', category: 'repair', amount: 61000, description: 'Roof repair' }))
    await as(clerk, (db) => accounts.recordExpense(db, { hall_id: nilgiri, spent_on: '2026-07-11', category: 'newspaper', amount: 450, description: 'July papers', bill: Buffer.from([0xff, 0xd8]), bill_type: 'image/jpeg' }))
    await expect(as(otherClerk, (db) => accounts.recordExpense(db, { hall_id: nilgiri, spent_on: '2026-07-11', category: 'other', amount: 1, description: 'x' }))).rejects.toThrow(/Only the hall warden/)
    await expect(as(clerk, (db) => accounts.recordExpense(db, { hall_id: nilgiri, spent_on: '2099-01-01', category: 'other', amount: 1, description: 'x' }))).rejects.toThrow(/future/)

    let s = await as(warden, (db) => accounts.hallStatement(db, nilgiri, '2026-27'))
    expect(s).toMatchObject({ grant_share: 60000, expenses: 61450, salaries: 18000, overspent: true })
    expect(await as(otherClerk, (db) => accounts.listExpenses(db, college, '2026-27'))).toEqual([])
    await expect(as(otherClerk, (db) => accounts.hallStatement(db, nilgiri, '2026-27'))).rejects.toThrow(/this hall/)

    await expect(as(clerk, (db) => accounts.reverseExpense(db, big, 'Entered twice'))).rejects.toThrow(/Only the hall warden/)
    await as(warden, (db) => accounts.reverseExpense(db, big, 'Entered twice'))
    await expect(as(warden, (db) => accounts.reverseExpense(db, big, 'again'))).rejects.toThrow(/Already reversed/)
    s = await as(warden, (db) => accounts.hallStatement(db, nilgiri, '2026-27'))
    expect(s).toMatchObject({ expenses: 450, overspent: false, balance: 60000 - 450 - 18000 })
    expect((await as(clerk, (db) => accounts.listExpenses(db, college, '2026-27'))).filter((e) => e.reversed).length).toBe(1)
  })
})
