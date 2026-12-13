import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { pool, withUser } from '@/lib/db'
import { migrate } from '@/lib/migrate'
import { MODULES } from '@/lib/modules'
import * as hall from '@/lib/hall'
import * as money from '@/lib/money'
import * as meals from '@/lib/meals'

const admin = { id: 'x-admin', name: 'Asha Admin', email: 'asha@example.test' }
const clerk = { id: 'x-clerk', name: 'Ravi Clerk', email: 'ravi@example.test' }
const warden = { id: 'x-warden', name: 'Meena Warden', email: 'meena@example.test' }
const cook = { id: 'x-cook', name: 'Kumar Mess', email: 'kumar@example.test' }
const kid = { id: 'x-kid', name: 'Anil', email: 'anil@example.test' }
const kid2 = { id: 'x-kid2', name: 'Bina', email: 'bina@example.test' }

const today = money.today()
const plus = (n: number) => meals.addDays(today, n)
const [y, mo] = today.split('-').map(Number)
const lastMonth = new Date(Date.UTC(y, mo - 2, 1)).toISOString().slice(0, 10)
const lastDim = new Date(Date.UTC(y, mo - 1, 0)).getUTCDate()
const lm = (d: number) => `${lastMonth.slice(0, 8)}${String(d).padStart(2, '0')}`

let college = '', nilgiri = '', mess = '', anil = '', bina = '', anilCode = ''
const as = <T>(u: { id: string }, fn: Parameters<typeof withUser<T>>[2]) => withUser(u.id, 'web', fn)

beforeAll(async () => {
  await pool.query('drop schema if exists public cascade; drop schema if exists app cascade; create schema public;')
  await migrate(pool)
  college = await hall.createCollege(admin, 'Meals College')
  await withUser(admin.id, 'web', (db) => hall.updateCollege(db, college, { modules: MODULES.map((x) => x.key) }))  // every module on
  await as(admin, async (db) => {
    mess = await money.saveMess(db, college, { name: 'Central Mess', monthly_rate: 3100, payee_name: 'Kumar Caterers' })
    nilgiri = await hall.saveHall(db, college, { name: 'Nilgiri', rent_single: 4000, rent_twin: 3000, amenity_charge: 600, mess_id: mess })
    await hall.addRooms(db, college, nilgiri, '101', 'twin')
    anil = (await hall.admitStudent(db, college, { name: 'Anil', email: kid.email, parent_email: 'parent@example.test' })).id
    bina = (await hall.admitStudent(db, college, { name: 'Bina', email: kid2.email })).id
  })
  const add = (u: { id: string; name: string }, role: string, hallId: string | null, messId: string | null = null) =>
    pool.query(`insert into memberships(college_id, user_id, role, hall_id, mess_id, name) values ($1,$2,$3,$4,$5,$6)`, [college, u.id, role, hallId, messId, u.name])
  await add(clerk, 'hall_clerk', nilgiri); await add(warden, 'hall_warden', nilgiri); await add(cook, 'mess_manager', null, mess)
  await add(kid, 'student', null); await add(kid2, 'student', null)
  await pool.query(`update students set user_id = $1 where id = $2`, [kid.id, anil])
  await pool.query(`update students set user_id = $1 where id = $2`, [kid2.id, bina])
  const room = (await pool.query(`select id from rooms where number = '101'`)).rows[0].id
  // Both have lived here since the start of last month.
  await pool.query(`insert into allotments(student_id, room_id, start_date) values ($1, $3, $4), ($2, $3, $4)`, [anil, bina, room, lm(1)])
  anilCode = (await pool.query(`select scan_code from students where id = $1`, [anil])).rows[0].scan_code
})
afterAll(() => pool.end())

describe('menu', () => {
  it('is set by the mess manager only', async () => {
    await as(cook, (db) => meals.setMenu(db, mess, 1, 'lunch', 'Rice, dal, aloo gobi'))
    await expect(as(kid, (db) => meals.setMenu(db, mess, 1, 'lunch', 'Pizza'))).rejects.toThrow(/Only the mess manager/)
    expect(await as(kid, (db) => meals.getMenu(db, mess))).toEqual([{ weekday: 1, meal: 'lunch', items: 'Rice, dal, aloo gobi' }])
  })
})

describe('skipping and headcount', () => {
  it('lets a student skip before the cutoff and not after', async () => {
    await as(kid, (db) => meals.setSkip(db, college, plus(1), 'lunch', true))
    await expect(as(kid, (db) => meals.setSkip(db, college, plus(-1), 'lunch', true))).rejects.toThrow(/Too late/)
    await expect(as(kid, (db) => meals.setSkip(db, college, plus(1), 'brunch', true))).rejects.toThrow(/not served/)
  })

  it('counts residents less skips', async () => {
    const rows = await as(cook, (db) => meals.headcount(db, mess, plus(1), 1))
    expect(rows.map((r) => [r.meal, r.expected])).toEqual([['breakfast', 2], ['lunch', 1], ['snacks', 2], ['dinner', 2]])
    await expect(as(kid, (db) => meals.headcount(db, mess, plus(1), 1))).rejects.toThrow(/cannot see/)
  })

  it('shows the student their own week', async () => {
    const week = await as(kid, (db) => meals.myMeals(db, college, plus(1), 1))
    expect(week.find((d) => d.meal === 'lunch')).toMatchObject({ skipped: true, away: false })
  })
})

describe('counter scan', () => {
  it('lets each student eat once per meal', async () => {
    const r = await as(cook, (db) => meals.scan(db, mess, anilCode.toLowerCase(), 'dinner'))
    expect(r).toMatchObject({ name: 'Anil', hall: 'Nilgiri', room: '101', note: null })
    await expect(as(cook, (db) => meals.scan(db, mess, anilCode, 'dinner'))).rejects.toThrow(/already had dinner/)
    await expect(as(cook, (db) => meals.scan(db, mess, 'NOPE1234', 'dinner'))).rejects.toThrow(/not recognised/)
    await expect(as(kid, (db) => meals.scan(db, mess, anilCode, 'lunch'))).rejects.toThrow(/Only mess staff/)
  })
})

describe('leave', () => {
  let leave = ''
  it('goes from the student to the warden and takes the student out of headcount', async () => {
    leave = await as(kid2, (db) => meals.applyLeave(db, college, plus(2), plus(5), 'Sister’s wedding'))
    await expect(as(kid2, (db) => meals.applyLeave(db, college, plus(4), plus(6), 'Again'))).rejects.toThrow(/already have leave/)
    await expect(as(clerk, (db) => meals.decideLeave(db, leave, true))).rejects.toThrow(/Only the hall warden/)
    await expect(as(warden, (db) => meals.decideLeave(db, leave, false))).rejects.toThrow(/reason for rejecting/)
    await as(warden, (db) => meals.decideLeave(db, leave, true))
    const rows = await as(cook, (db) => meals.headcount(db, mess, plus(3), 1))
    expect(rows[0]).toMatchObject({ residents: 2, away: 1, expected: 1 })
    const [mine] = await as(kid2, (db) => meals.myLeaves(db, college))
    expect(mine).toMatchObject({ status: 'approved', decided_by: 'Meena Warden' })
  })

  it('is marked out and in at the gate by the hall office, and cannot be cancelled once out', async () => {
    await expect(as(kid2, (db) => meals.markGate(db, leave, true))).rejects.toThrow(/Only the hall office/)
    await expect(as(clerk, (db) => meals.markGate(db, leave, false))).rejects.toThrow(/Mark them out first/)
    await as(clerk, (db) => meals.markGate(db, leave, true))
    await expect(as(kid2, (db) => meals.cancelLeave(db, leave))).rejects.toThrow(/already gone out/)
    await as(clerk, (db) => meals.markGate(db, leave, false))
  })

  it('waits for a parent when the college asks, and never shows the student the parent’s link', async () => {
    await pool.query(`update colleges set leave_parent_approval = true where id = $1`, [college])
    await expect(as(kid2, (db) => meals.applyLeave(db, college, plus(10), plus(11), 'Trip'))).rejects.toThrow(/parent's email/)
    const id = await as(kid, (db) => meals.applyLeave(db, college, plus(10), plus(11), 'Trip home'))
    await expect(as(kid, (db) => db.query(`select parent_token from leaves`))).rejects.toThrow(/permission denied/)
    expect(await as(kid, (db) => meals.parentToken(db, id))).toBeNull()
    await expect(as(warden, (db) => meals.decideLeave(db, id, true))).rejects.toThrow(/parent to approve first/)
    const token = (await as(clerk, (db) => meals.parentToken(db, id)))!
    const c = await pool.connect() // the parent's page has no signed-in user
    try {
      expect(await meals.leaveForParent(c, token)).toMatchObject({ student: 'Anil', status: 'awaiting_parent' })
      await meals.parentDecide(c, token, true)
      await expect(meals.parentDecide(c, token, true)).rejects.toThrow(/already been decided/)
    } finally { c.release() }
    await as(warden, (db) => meals.decideLeave(db, id, true))
    await pool.query(`update colleges set leave_parent_approval = false where id = $1`, [college])
  })
})

describe('rebate', () => {
  it('takes leave of the minimum length off the mess bill, capped', async () => {
    await pool.query(`update colleges set rebate_per_day = 100, rebate_min_days = 3, rebate_cap_days = 10 where id = $1`, [college])
    // Last month: Anil away 5 days (out early on the 4th, back on the 8th), Bina away 2 days (too short), and 12 days later.
    await pool.query(`
      insert into leaves (college_id, student_id, hall_id, from_date, to_date, reason, status, out_at, in_at) values
        ($1, $2, $4, $5, $6, 'Home', 'approved', $7, $8),
        ($1, $3, $4, $9, $10, 'Short', 'approved', null, null),
        ($1, $3, $4, $11, $12, 'Long', 'approved', null, null)`,
      [college, anil, bina, nilgiri, lm(5), lm(8), `${lm(4)} 10:00+05:30`, `${lm(8)} 18:00+05:30`, lm(1), lm(2), lm(10), lm(21)])
    const lines = await as(cook, (db) => money.messPreview(db, mess, lastMonth))
    expect(lines.map((l) => [l.name, l.rebate_days, l.amount])).toEqual([['Anil', 5, 2600], ['Bina', 10, 2100]])
    // A month with no leave at all gives no rebate.
    const later = new Date(Date.UTC(y, mo + 1, 1)).toISOString().slice(0, 10)
    expect((await as(cook, (db) => money.messPreview(db, mess, later))).map((l) => [l.rebate_days, l.amount])).toEqual([[0, 3100], [0, 3100]])
    // Chitra joins on the 10th; of her leave from the 3rd to the 12th only the 10th to the 12th counts.
    const chitra = (await as(admin, async (db) => {
      await hall.addRooms(db, college, nilgiri, '102', 'single')
      return hall.admitStudent(db, college, { name: 'Chitra', email: 'chitra@example.test' })
    })).id
    await pool.query(`insert into allotments (college_id, student_id, room_id, hall_id, start_date, end_date)
      select $1, $2, r.id, r.hall_id, $3, $4 from rooms r where r.hall_id = $5 and r.number = '102'`, [college, chitra, lm(10), later, nilgiri])
    await pool.query(`insert into leaves (college_id, student_id, hall_id, from_date, to_date, reason, status) values ($1, $2, $3, $4, $5, 'Home', 'approved')`, [college, chitra, nilgiri, lm(3), lm(12)])
    const c = (await as(cook, (db) => money.messPreview(db, mess, lastMonth))).find((l) => l.student_id === chitra)!
    expect([c.days, c.rebate_days, c.amount]).toEqual([lastDim - 9, 3, Math.round(3100 * (lastDim - 9) / lastDim) - 300])
    expect(lastDim).toBeGreaterThan(27)
  })
})

describe('ratings', () => {
  it('accepts a rating for a served meal only', async () => {
    await expect(as(kid, (db) => meals.rateMeal(db, college, plus(1), 'lunch', 4))).rejects.toThrow(/last three days/)
    await as(kid, (db) => meals.rateMeal(db, college, plus(-1), 'dinner', 4, 'Good paneer'))
    expect(await as(cook, (db) => meals.recentRatings(db, mess))).toEqual([expect.objectContaining({ meal: 'dinner', average: 4, comments: ['Good paneer'] })])
  })
})

describe('extras and guest meals', () => {
  it('adds priced items at the counter to the month’s mess bill', async () => {
    const thisMonth = `${today.slice(0, 7)}-01`
    const before = (await as(cook, (db) => money.messPreview(db, mess, thisMonth))).find((l) => l.student_id === anil)!
    const { id, student } = await as(cook, (db) => meals.addExtra(db, mess, anilCode, 'Guest lunch', 80))
    expect(student).toBe('Anil')
    await expect(as(kid, (db) => meals.addExtra(db, mess, anilCode, 'Free food', 1))).rejects.toThrow(/Only mess staff/)
    await expect(as(cook, (db) => meals.addExtra(db, mess, 'ZZZZZZZZ', 'x', 1))).rejects.toThrow(/not recognised/)
    await expect(as(cook, (db) => meals.addExtra(db, mess, anilCode, 'x', -5))).rejects.toThrow(/price/)
    const after = (await as(cook, (db) => money.messPreview(db, mess, thisMonth))).find((l) => l.student_id === anil)!
    expect([after.extras, after.amount - before.amount]).toEqual([80, 80])
    expect((await as(kid2, (db) => meals.listExtras(db, college, { month: thisMonth })))).toEqual([])
    expect((await as(kid, (db) => meals.listExtras(db, college, { month: thisMonth }))).map((x) => x.item)).toEqual(['Guest lunch'])

    await as(cook, (db) => meals.reverseExtra(db, id, 'Guest did not come'))
    await expect(as(cook, (db) => meals.reverseExtra(db, id, 'again'))).rejects.toThrow(/Already reversed/)
    expect((await as(cook, (db) => money.messPreview(db, mess, thisMonth))).find((l) => l.student_id === anil)!.extras).toBe(0)
  })

  it('go on next month’s bill once this month’s is posted', async () => {
    const thisMonth = `${today.slice(0, 7)}-01`
    const next = new Date(Date.UTC(y, mo, 1)).toISOString().slice(0, 10)
    await as(cook, (db) => money.finaliseMessBill(db, mess, thisMonth, []))
    const { billMonth } = await as(cook, (db) => meals.addExtra(db, mess, anilCode, 'Sweet', 30))
    expect(billMonth).toBe(next)
    expect((await as(cook, (db) => money.messPreview(db, mess, next))).find((l) => l.student_id === anil)!.extras).toBe(30)
  })

  it('are still billed after the student moves out', async () => {
    const next = new Date(Date.UTC(y, mo, 1)).toISOString().slice(0, 10)
    await pool.query(`update allotments set end_date = $2 where student_id = $1 and end_date is null`, [anil, `${today.slice(0, 7)}-28`])
    const line = (await as(cook, (db) => money.messPreview(db, mess, next))).find((l) => l.student_id === anil)!
    expect([line.days, line.amount, line.extras]).toEqual([0, 30, 30])
    await pool.query(`update allotments set end_date = null where student_id = $1 and end_date = $2`, [anil, `${today.slice(0, 7)}-28`])
  })
})

describe('caterer scorecard', () => {
  it('sums ratings, scans against headcount, and mess complaints', async () => {
    const thisMonth = `${today.slice(0, 7)}-01`
    const { fileComplaint } = await import('@/lib/complaints')
    await as(kid, (db) => fileComplaint(db, college, { category: 'mess', title: 'Dal too salty' }))
    const s = await as(warden, (db) => meals.scorecard(db, mess, thisMonth))
    expect(s.meals.map((m) => m.meal)).toEqual(['breakfast', 'lunch', 'snacks', 'dinner'])
    expect(s.meals.find((m) => m.meal === 'dinner')!.scanned).toBeGreaterThanOrEqual(1)
    expect(s.expected).toBeGreaterThan(s.scanned)
    expect(s.complaints).toMatchObject({ filed: 1, open: 1, closed: 0, median_hours: null })
    await expect(as(kid, (db) => meals.scorecard(db, mess, thisMonth))).rejects.toThrow(/cannot see/)
  })

  it('follows the caterer to another college only by their share link', async () => {
    const outsider = { id: 'x-outsider' }
    await pool.query(`insert into meal_ratings (student_id, college_id, mess_id, day, meal, stars) values ($1, $2, $3, $4, 'lunch', 4) on conflict do nothing`, [anil, college, mess, lm(12)])
    await expect(as(admin, (db) => meals.shareScorecard(db, mess))).rejects.toThrow(/Only the mess manager/)
    await expect(as(outsider, (db) => db.query(`select * from app.scorecard_of($1, $2)`, [mess, lastMonth]))).rejects.toThrow(/permission denied/)
    const token = await as(cook, (db) => meals.shareScorecard(db, mess))
    expect(await as(cook, (db) => meals.shareScorecard(db, mess))).toBe(token)
    // A priced grocery receipt last month shows on the shared card.
    await pool.query(`insert into stock_items (college_id, mess_id, name, unit) values ($1, $2, 'Rice', 'kg')`, [college, mess])
    await pool.query(`insert into stock_moves (college_id, item_id, qty, amount, on_date, created_by) select $1, id, 10, 1100, $3, 'x' from stock_items where mess_id = $2`, [college, mess, lm(5)])
    // Cost stays private until the mess manager opts in.
    expect((await as(outsider, (db) => meals.sharedScorecard(db, token))).find((m) => m.month === lastMonth)?.grocery).toBeNull()
    await expect(as(admin, (db) => meals.setScorecardCost(db, mess, true))).rejects.toThrow(/mess manager/)
    await as(cook, (db) => meals.setScorecardCost(db, mess, true))
    const seen = await as(outsider, (db) => meals.sharedScorecard(db, token))
    expect(seen.find((m) => m.month === lastMonth)).toMatchObject({ mess: 'Central Mess', rated: 1, avg_stars: 4, grocery: 1100 })
    expect(await as(outsider, (db) => meals.sharedScorecard(db, 'wrong'))).toEqual([])
    await as(cook, (db) => meals.withdrawScorecard(db, mess))
    expect(await as(outsider, (db) => meals.sharedScorecard(db, token))).toEqual([])
  })
})

describe('per-meal billing', () => {
  it('bills each meal not skipped and not on leave, at the mess’s rates', async () => {
    const later = new Date(Date.UTC(y, mo + 1, 1)).toISOString().slice(0, 10)   // the month after next: no bill, no leave yet
    const dim = new Date(Date.UTC(y, mo + 2, 0)).getUTCDate()
    await as(admin, async (db) => {
      const r = await meals.getRules(db, college)
      await meals.saveRules(db, college, { ...r, mess_billing: 'per_meal' })
      await money.saveMess(db, college, { name: 'Central Mess', monthly_rate: 3100, payee_name: 'Kumar Caterers', meal_rates: { breakfast: 30, lunch: 60, snacks: 20, dinner: 60 } }, mess)
    })
    await as(kid, (db) => meals.setSkip(db, college, `${later.slice(0, 8)}05`, 'lunch', true))
    const lines = await as(cook, (db) => money.messPreview(db, mess, later))
    const by = (s: string) => lines.find((l) => l.student_id === s)!
    expect([by(anil).amount, by(bina).amount, by(anil).rebate_days]).toEqual([dim * 170 - 60, dim * 170, 0])
    // Saving a mess without rates on the form keeps them.
    await as(admin, (db) => money.saveMess(db, college, { name: 'Central Mess', monthly_rate: 3100 }, mess))
    expect((await as(cook, (db) => money.messPreview(db, mess, later))).find((l) => l.student_id === bina)!.amount).toBe(dim * 170)
    await as(admin, async (db) => meals.saveRules(db, college, { ...(await meals.getRules(db, college)), mess_billing: 'monthly' }))
  })
})

describe('what the mess manager sees of a student', () => {
  it('is the name and room, not contact details', async () => {
    const [mine] = (await as(cook, (db) => hall.listStudents(db, college))).filter((s) => s.id === anil)
    expect(mine).toMatchObject({ name: 'Anil', email: null, contact_number: null, room: '101' })
    const full = await as(cook, (db) => hall.getStudent(db, college, anil))
    expect(full).toMatchObject({ full_record: false, parent_email: null, permanent_address: null, email: null })
    expect(await as(clerk, (db) => hall.getStudent(db, college, anil))).toMatchObject({ full_record: true, parent_email: 'parent@example.test' })
    expect(await as(kid, (db) => hall.getStudent(db, college, anil))).toMatchObject({ full_record: true, email: kid.email })
  })
})
