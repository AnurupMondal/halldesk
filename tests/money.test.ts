import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { pool, withUser } from '@/lib/db'
import { migrate } from '@/lib/migrate'
import { MODULES } from '@/lib/modules'
import * as hall from '@/lib/hall'
import * as money from '@/lib/money'

const admin = { id: 'm-admin', name: 'Asha Admin', email: 'asha@example.test' }
const clerk = { id: 'm-clerk', name: 'Ravi Clerk', email: 'ravi@example.test' }
const warden = { id: 'm-warden', name: 'Meena Warden', email: 'meena@example.test' }
const both = { id: 'm-both', name: 'Sole Staff', email: 'sole@example.test' } // clerk and warden of the hall
const hmc = { id: 'm-hmc', name: 'Hari HMC', email: 'hari@example.test' }
const cook = { id: 'm-cook', name: 'Kumar Mess', email: 'kumar@example.test' }
const kid = { id: 'm-kid', name: 'Anil', email: 'anil@example.test' }

// Last month, so bill runs are allowed and the numbers are fixed.
const now = new Date()
const last = new Date(Date.UTC(now.getFullYear(), now.getMonth() - 1, 1))
const month = last.toISOString().slice(0, 10)
const dim = new Date(Date.UTC(now.getFullYear(), now.getMonth(), 0)).getUTCDate()
const day = (n: number) => `${month.slice(0, 8)}${String(n).padStart(2, '0')}`
const nextMonth = new Date(Date.UTC(now.getFullYear(), now.getMonth() + 1, 1)).toISOString().slice(0, 10)

let college = '', nilgiri = '', mess = '', anil = '', bina = ''
const as = <T>(u: { id: string }, fn: Parameters<typeof withUser<T>>[2]) => withUser(u.id, 'web', fn)

beforeAll(async () => {
  await pool.query('drop schema if exists public cascade; drop schema if exists app cascade; create schema public;')
  await migrate(pool)
  college = await hall.createCollege(admin, 'Money College')
  await withUser(admin.id, 'web', (db) => hall.updateCollege(db, college, { modules: MODULES.map((x) => x.key) }))  // every module on
  await as(admin, async (db) => {
    mess = await money.saveMess(db, college, { name: 'Central Mess', monthly_rate: 3100, payee_name: 'Kumar Caterers' })
    nilgiri = await hall.saveHall(db, college, { name: 'Nilgiri', rent_single: 4000, rent_twin: 3000, amenity_charge: 600, mess_id: mess })
    await hall.addRooms(db, college, nilgiri, '101', 'twin')
    await hall.addRooms(db, college, nilgiri, '201', 'single')
    anil = (await hall.admitStudent(db, college, { name: 'Anil', email: kid.email })).id
    bina = (await hall.admitStudent(db, college, { name: 'Bina', email: 'bina@example.test' })).id
  })
  // Members and back-dated allotments set up directly.
  const add = (u: { id: string; name: string }, role: string, hallId: string | null, messId: string | null = null) =>
    pool.query(`insert into memberships(college_id, user_id, role, hall_id, mess_id, name) values ($1,$2,$3,$4,$5,$6)`, [college, u.id, role, hallId, messId, u.name])
  await add(clerk, 'hall_clerk', nilgiri); await add(warden, 'hall_warden', nilgiri)
  await add(both, 'hall_clerk', nilgiri); await add(both, 'hall_warden', nilgiri)
  await add(hmc, 'controlling_warden', null); await add(cook, 'mess_manager', null, mess)
  await add(kid, 'student', null)
  await pool.query(`update students set user_id = $1 where id = $2`, [kid.id, anil])
  const room = async (n: string) => (await pool.query(`select id from rooms where number = $1`, [n])).rows[0].id
  await pool.query(`insert into allotments(student_id, room_id, start_date) values ($1, $2, $3)`, [anil, await room('101'), day(1)])
  await pool.query(`insert into allotments(student_id, room_id, start_date) values ($1, $2, $3)`, [bina, await room('201'), day(16)])
})
afterAll(() => pool.end())

describe('bill run', () => {
  it('charges rent and amenity by the day', async () => {
    const lines = await as(clerk, (db) => money.billPreview(db, nilgiri, month))
    expect(lines).toEqual([
      expect.objectContaining({ name: 'Anil', days: dim, rent: 3000, amenity: 600 }),
      expect.objectContaining({ name: 'Bina', days: dim - 15, rent: Math.round((4000 * (dim - 15)) / dim), amenity: Math.round((600 * (dim - 15)) / dim) }),
    ])
  })

  it('is finalised once, by the clerk, for a month that has started', async () => {
    await expect(as(warden, (db) => money.finaliseBillRun(db, nilgiri, month))).rejects.toThrow(/Only the hall clerk/)
    await expect(as(clerk, (db) => money.finaliseBillRun(db, nilgiri, nextMonth))).rejects.toThrow(/not started/)
    await as(clerk, (db) => money.finaliseBillRun(db, nilgiri, month))
    await expect(as(clerk, (db) => money.finaliseBillRun(db, nilgiri, month))).rejects.toThrow(/already been run/)
  })
})

describe('mess bill', () => {
  it('defaults to the monthly rate by the day and needs a reason for a change', async () => {
    const lines = await as(cook, (db) => money.messPreview(db, mess, month))
    expect(lines.map((l) => l.amount)).toEqual([3100, Math.round((3100 * (dim - 15)) / dim)])
    await expect(as(cook, (db) => money.finaliseMessBill(db, mess, month, [{ student_id: bina, amount: 1000 }]))).rejects.toThrow(/reason/)
    await expect(as(clerk, (db) => money.finaliseMessBill(db, mess, month, []))).rejects.toThrow(/Only the mess manager/)
    await as(cook, (db) => money.finaliseMessBill(db, mess, month, [{ student_id: bina, amount: 1000, reason: 'Joined late, ate few meals' }]))
  })

  it('lets the mess manager see the residents it serves', async () => {
    const seen = await as(cook, (db) => hall.listStudents(db, college))
    expect(seen.map((s) => s.name).sort()).toEqual(['Anil', 'Bina'])
  })
})

describe('payments', () => {
  it('split a part-payment across rent, amenity and mess in proportion', async () => {
    expect((await as(kid, (db) => money.studentDues(db, anil))).due).toBe(6700)
    const p = await as(clerk, (db) => money.recordPayment(db, anil, { amount: 3350, method: 'cash', received_on: day(20) }))
    expect(p.receipt_no).toBe(1)
    const r = await as(clerk, (db) => money.getReceipt(db, college, p.id))
    expect(r!.lines.map((l) => [l.component, l.amount])).toEqual([['rent', 1500], ['amenity', 300], ['mess', 1550]])
    expect((await as(kid, (db) => money.studentDues(db, anil))).due).toBe(3350)
    const reg = await as(clerk, (db) => money.receiptRegister(db, college, nilgiri, p.fy))
    expect(reg.map((l) => [l.receipt_no, l.payer, l.amount, l.received_by])).toEqual([[1, 'Anil', 3350, 'Ravi Clerk']])
    expect(await as(cook, (db) => money.receiptRegister(db, college, nilgiri, p.fy))).toEqual([])
    expect(money.receiptGaps([{ receipt_no: 1 }, { receipt_no: 2 }, { receipt_no: 5 }])).toEqual([3, 4])
  })

  it('refuse more than is due, a cheque without a number, and never skip a receipt number', async () => {
    await expect(as(clerk, (db) => money.recordPayment(db, anil, { amount: 5000, method: 'cash' }))).rejects.toThrow(/Only ₹3350.00 is due/)
    await expect(as(clerk, (db) => money.recordPayment(db, anil, { amount: 100, method: 'cheque' }))).rejects.toThrow(/cheque number/)
    const p = await as(clerk, (db) => money.recordPayment(db, anil, { amount: 350, method: 'cheque', reference: '000123' }))
    expect(p.receipt_no).toBe(2)
  })

  it('are only taken by the clerk and only seen by the student themself', async () => {
    await expect(as(kid, (db) => money.recordPayment(db, anil, { amount: 1, method: 'cash' }))).rejects.toThrow(/Only the hall clerk/)
    expect((await as(kid, (db) => money.studentDues(db, bina))).months).toEqual([])
  })

  it('can never be edited, only reversed once with a reason', async () => {
    await expect(pool.query(`update ledger set amount = 1`)).rejects.toThrow(/cannot be changed/)
    const [latest] = await as(clerk, (db) => money.listPayments(db, anil))
    await expect(as(clerk, (db) => money.reversePayment(db, latest.id, 'Cheque bounced'))).rejects.toThrow(/Only the hall warden/)
    await as(warden, (db) => money.reversePayment(db, latest.id, 'Cheque bounced'))
    await expect(as(warden, (db) => money.reversePayment(db, latest.id, 'again'))).rejects.toThrow(/already been reversed/)
    expect((await as(kid, (db) => money.studentDues(db, anil))).due).toBe(3350)
  })
})

describe('reopening a bill run', () => {
  it('needs the controlling warden and reverses the charges', async () => {
    const [run] = await as(clerk, (db) => money.listBillRuns(db, college, nilgiri))
    await expect(as(clerk, (db) => money.reopenBillRun(db, run.id, 'Wrong rent'))).rejects.toThrow(/controlling warden/)
    await as(hmc, (db) => money.reopenBillRun(db, run.id, 'Wrong rent'))
    // Rent and amenity are reversed; what Anil paid stays paid, leaving him in credit for the month.
    expect((await as(kid, (db) => money.studentDues(db, anil))).months[0]).toMatchObject({ rent: 0, amenity: 0, mess: 3100, paid: 3350 })
    await as(clerk, (db) => money.finaliseBillRun(db, nilgiri, month)) // runs again after reopening
    expect((await as(kid, (db) => money.studentDues(db, anil))).due).toBe(3350)
  })
})

describe('payouts', () => {
  it('pay the mess what was actually received, prepared and approved by two people', async () => {
    expect(await as(cook, (db) => money.collections(db, mess, month))).toEqual([expect.objectContaining({ name: 'Anil', amount: 1550 })])
    const id = await as(both, (db) => money.preparePayout(db, mess, month))
    await expect(as(both, (db) => money.approvePayout(db, id))).rejects.toThrow(/someone else/)
    await expect(as(clerk, (db) => money.handOverPayout(db, id, '445566', day(28)))).rejects.toThrow(/Approve the payout first/)
    await as(hmc, (db) => money.approvePayout(db, id))
    await as(clerk, (db) => money.handOverPayout(db, id, '445566', day(28)))
    const [p] = await as(cook, (db) => money.listPayouts(db, college))
    expect(p).toMatchObject({ amount: 1550, payee: 'Kumar Caterers', cheque_no: '445566' })
    await expect(as(clerk, (db) => money.preparePayout(db, mess, month))).rejects.toThrow(/already been prepared/)
  })
})
