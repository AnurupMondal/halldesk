// Staff and payroll, grants, expenses and statements of accounts. The writes that touch
// money call the checked functions in db/migrations/006_payroll_grants.sql.
import type { PoolClient } from 'pg'
import { friendly } from './hall'

type Db = PoolClient
const call = async <T>(p: Promise<T>) => { try { return await p } catch (e) { throw friendly(e) } }
/** First of the month as YYYY-MM-01, in India. */
export const monthOf = (d: Date) => `${d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }).slice(0, 7)}-01`
/** Financial year label for a date, as app.fy() writes it: '2026-27', or '2026' when it starts in January. */
export function fyOf(date: string, startMonth: number) {
  const [y, m] = date.split('-').map(Number)
  const start = m >= startMonth ? y : y - 1
  return startMonth === 1 ? String(start) : `${start}-${String((start + 1) % 100).padStart(2, '0')}`
}
/** The last few financial years, newest first. */
export const recentYears = (today: string, startMonth: number, n = 4) =>
  Array.from({ length: n }, (_, i) => fyOf(`${Number(today.slice(0, 4)) - i}${today.slice(4)}`, startMonth))
const num = <T extends Record<string, unknown>>(r: T, ...keys: (keyof T)[]) => { for (const k of keys) (r as Record<string, unknown>)[k as string] = Number(r[k]); return r }

// Staff -------------------------------------------------------------------

export type Staff = { id: string; hall_id: string; hall: string; name: string; job: string; daily_pay: number; joined_on: string; left_on: string | null; leave_this_month: number }
export type StaffInput = { hall_id: string; name: string; job: string; daily_pay: number; joined_on?: string }

export async function listStaff(db: Db, collegeId: string, month: string) {
  const { rows } = await db.query(`
    select st.id, st.hall_id, h.name as hall, st.name, st.job, st.daily_pay, st.joined_on::text, st.left_on::text,
           (select count(*)::int from staff_leave l where l.staff_id = st.id and date_trunc('month', l.day) = $2::date) as leave_this_month
    from staff st join halls h on h.id = st.hall_id
    where st.college_id = $1 order by st.left_on is not null, h.name, st.name`, [collegeId, month])
  return rows.map((r) => num(r, 'daily_pay')) as Staff[]
}

export async function addStaff(db: Db, collegeId: string, s: StaffInput) {
  if (!s.name.trim() || !s.job.trim()) throw new Error('Give the name and the job')
  if (!(s.daily_pay >= 0)) throw new Error('Enter the daily pay in rupees')
  const { rows } = await call(db.query(`insert into staff (college_id, hall_id, name, job, daily_pay, joined_on) values ($1, $2, $3, $4, $5, coalesce($6::date, app.today())) returning id`,
    [collegeId, s.hall_id, s.name.trim(), s.job.trim(), s.daily_pay, s.joined_on || null]))
  return rows[0].id as string
}

export async function updateStaff(db: Db, staffId: string, s: { job: string; daily_pay: number; left_on?: string | null }) {
  if (!s.job.trim()) throw new Error('Give the job')
  if (!(s.daily_pay >= 0)) throw new Error('Enter the daily pay in rupees')
  const { rowCount } = await call(db.query(`update staff set job = $2, daily_pay = $3, left_on = $4::date where id = $1`, [staffId, s.job.trim(), s.daily_pay, s.left_on || null]))
  if (!rowCount) throw new Error('You cannot change this person’s record')
}

/** Leave days in a month for every staff member, as YYYY-MM-DD strings by staff id. */
export async function leaveDays(db: Db, collegeId: string, month: string) {
  const { rows } = await db.query(`select staff_id, day::text from staff_leave where college_id = $1 and date_trunc('month', day) = $2::date order by day`, [collegeId, month])
  const by: Record<string, string[]> = {}
  for (const r of rows) (by[r.staff_id] ??= []).push(r.day)
  return by
}

/** Mark or unmark a day of leave. Unmarking is allowed until that month's payroll is prepared. */
export async function setStaffLeave(db: Db, collegeId: string, staffId: string, day: string, onLeave: boolean) {
  const { rows } = await db.query(`select 1 from payroll_runs where college_id = $1 and month = date_trunc('month', $2::date) and discarded_at is null`, [collegeId, day])
  if (rows[0]) throw new Error('That month’s payroll is already prepared; discard it first to change leave')
  if (onLeave) await call(db.query(`insert into staff_leave (staff_id, college_id, day) values ($1, $2, $3)`, [staffId, collegeId, day]))
  else await call(db.query(`delete from staff_leave where staff_id = $1 and day = $2`, [staffId, day]))
}

// Payroll -----------------------------------------------------------------

export type PayLine = { staff_id: string; hall_id: string; hall?: string; name: string; job: string; daily_pay: number; days: number; leave_days: number; worked: number; amount: number }

export async function payrollPreview(db: Db, collegeId: string, month: string) {
  const { rows } = await call(db.query(`select p.*, h.name as hall from app.payroll_preview($1, $2) p join halls h on h.id = p.hall_id`, [collegeId, month]))
  return rows.map((r) => num(r, 'daily_pay', 'amount')) as PayLine[]
}

export type PayrollRun = { id: string; month: string; total: number; prepared_by: string | null; prepared_at: Date; approved_by: string | null; approved_at: Date | null; discarded_at: Date | null; discard_reason: string | null; mine: boolean }

export async function listPayrolls(db: Db, collegeId: string) {
  const { rows } = await db.query(`
    select id, month::text, total, app.person_name(college_id, prepared_by) as prepared_by, prepared_at,
           app.person_name(college_id, approved_by) as approved_by, approved_at, discarded_at, discard_reason, prepared_by = app.uid() as mine
    from payroll_runs where college_id = $1 order by month desc, prepared_at desc limit 36`, [collegeId])
  return rows.map((r) => num(r, 'total')) as PayrollRun[]
}

export async function getPayroll(db: Db, runId: string) {
  const { rows } = await db.query(`
    select r.id, r.college_id, r.month::text, r.total, app.person_name(r.college_id, r.prepared_by) as prepared_by, r.prepared_at,
           app.person_name(r.college_id, r.approved_by) as approved_by, r.approved_at, r.discarded_at, r.discard_reason, r.prepared_by = app.uid() as mine
    from payroll_runs r where r.id = $1`, [runId])
  if (!rows[0]) return undefined
  const { rows: lines } = await db.query(`
    select l.*, h.name as hall from payroll_lines l join halls h on h.id = l.hall_id where l.run_id = $1 order by h.name, l.name`, [runId])
  return { ...(num(rows[0], 'total') as PayrollRun & { college_id: string }), lines: lines.map((r) => num(r, 'daily_pay', 'amount')) as PayLine[] }
}

export const preparePayroll = async (db: Db, collegeId: string, month: string) =>
  (await call(db.query(`select app.prepare_payroll($1, $2) as id`, [collegeId, month]))).rows[0].id as string
export const approvePayroll = (db: Db, runId: string) => call(db.query(`select app.approve_payroll($1)`, [runId]))
export const discardPayroll = (db: Db, runId: string, why: string) => call(db.query(`select app.discard_payroll($1, $2)`, [runId, why]))

// Grants ------------------------------------------------------------------

export async function grantYear(db: Db, collegeId: string, fy: string) {
  const { rows: grants } = await db.query(`
    select id, amount, received_on::text, note, app.person_name(college_id, recorded_by) as by from grants
    where college_id = $1 and fy = $2 order by received_on, created_at`, [collegeId, fy])
  const { rows: halls } = await db.query(`
    select h.id, h.name, coalesce(g.amount, 0) as share,
           coalesce((select sum(amount) from expenses x where x.hall_id = h.id and x.fy = $2), 0) as spent
    from halls h left join grant_shares g on g.hall_id = h.id and g.fy = $2
    where h.college_id = $1 order by h.name`, [collegeId, fy])
  const received = grants.reduce((s, g) => s + Number(g.amount), 0)
  const shared = halls.reduce((s, h) => s + Number(h.share), 0)
  return {
    received, shared, unshared: received - shared,
    grants: grants.map((g) => num(g, 'amount')) as { id: string; amount: number; received_on: string; note: string | null; by: string | null }[],
    halls: halls.map((h) => num(h, 'share', 'spent')) as { id: string; name: string; share: number; spent: number }[],
  }
}

export const recordGrant = async (db: Db, collegeId: string, amount: number, receivedOn: string, note?: string) =>
  (await call(db.query(`select app.record_grant($1, $2, $3, $4) as id`, [collegeId, amount, receivedOn, note ?? null]))).rows[0].id as string
export const setShare = (db: Db, collegeId: string, fy: string, hallId: string, amount: number) =>
  call(db.query(`select app.set_share($1, $2, $3, $4)`, [collegeId, fy, hallId, amount]))

// Expenses ----------------------------------------------------------------

export const EXPENSE_CATEGORIES = { repair: 'Repair', newspaper: 'Newspapers', magazine: 'Magazines', supplies: 'Supplies', electricity: 'Electricity', other: 'Other' } as const

export type Expense = { id: string; hall_id: string; hall: string; spent_on: string; category: keyof typeof EXPENSE_CATEGORIES; amount: number; description: string; has_bill: boolean; reverses: string | null; reason: string | null; reversed: boolean; by: string | null }

export async function listExpenses(db: Db, collegeId: string, fy: string, hallId?: string) {
  const { rows } = await db.query(`
    select x.id, x.hall_id, h.name as hall, x.spent_on::text, x.category, x.amount, x.description, x.bill_type is not null as has_bill,
           x.reverses, x.reason, exists (select 1 from expenses r where r.reverses = x.id) as reversed, app.person_name(x.college_id, x.recorded_by) as by
    from expenses x join halls h on h.id = x.hall_id
    where x.college_id = $1 and x.fy = $2 and ($3::uuid is null or x.hall_id = $3)
    order by x.spent_on desc, x.created_at desc`, [collegeId, fy, hallId ?? null])
  return rows.map((r) => num(r, 'amount')) as Expense[]
}

export type ExpenseInput = { hall_id: string; spent_on: string; category: string; amount: number; description: string; bill?: Buffer; bill_type?: string }
export const recordExpense = async (db: Db, e: ExpenseInput) =>
  (await call(db.query(`select app.record_expense($1, $2, $3, $4, $5, $6, $7) as id`,
    [e.hall_id, e.spent_on, e.category, e.amount, e.description, e.bill ?? null, e.bill_type ?? null]))).rows[0].id as string
export const reverseExpense = (db: Db, id: string, why: string) => call(db.query(`select app.reverse_expense($1, $2)`, [id, why]))

export async function expenseBill(db: Db, id: string) {
  const { rows } = await db.query(`select bill_photo, bill_type from expenses where id = $1 and bill_photo is not null`, [id])
  return rows[0] as { bill_photo: Buffer; bill_type: string } | undefined
}

// Statements --------------------------------------------------------------

export type Statement = { rent_amenity: number; mess: number; grant_share: number; paid_to_mess: number; salaries: number; expenses: number }

export async function hallStatement(db: Db, hallId: string, fy: string) {
  const { rows } = await call(db.query(`select * from app.hall_statement($1, $2)`, [hallId, fy]))
  const s = num(rows[0], 'rent_amenity', 'mess', 'grant_share', 'paid_to_mess', 'salaries', 'expenses') as Statement
  return { ...s, income: s.rent_amenity + s.mess + s.grant_share, spending: s.paid_to_mess + s.salaries + s.expenses,
    balance: s.rent_amenity + s.mess + s.grant_share - s.paid_to_mess - s.salaries - s.expenses,
    overspent: s.expenses > s.grant_share }
}
