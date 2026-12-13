// Messes, bill runs, dues, payments and payouts. The writes call the security definer
// functions in db/migrations/003_charges.sql, which hold the money rules and role checks.
import type { PoolClient } from 'pg'
import { friendly } from './hall'

type Db = PoolClient
const call = async <T>(p: Promise<T>) => { try { return await p } catch (e) { throw friendly(e) } }

/** First day of the month as YYYY-MM-01, from 'YYYY-MM' or a date. */
// shortcut: every college is in India, so "today" is India's date; make it per college if that changes.
export const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
/** The clock, for server pages: they render once per request, so reading it there is fine. */
export const now = () => Date.now()
export function monthStart(m?: string) {
  const d = m && /^\d{4}-\d{2}/.test(m) ? m.slice(0, 7) : today().slice(0, 7)
  return `${d}-01`
}
export const monthName = (m: string | Date) =>
  new Date(typeof m === 'string' ? `${m.slice(0, 10)}T00:00:00` : m).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })
export const rupees = (n: number) => `₹${(Math.abs(n) < 0.005 ? 0 : n).toLocaleString('en-IN', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`

// Messes -------------------------------------------------------------------

export type MessInput = { name: string; monthly_rate: number; payee_name?: string | null; meal_rates?: Partial<Record<string, number>> }

export async function listMesses(db: Db, collegeId: string) {
  const { rows } = await db.query(`
    select x.id, x.name, x.monthly_rate::float, x.payee_name, x.meal_rates,
           coalesce(array_agg(h.name order by h.name) filter (where h.id is not null), '{}') as halls,
           coalesce(array_agg(h.id order by h.name) filter (where h.id is not null), '{}') as hall_ids
    from messes x left join halls h on h.mess_id = x.id
    where x.college_id = $1 group by x.id order by x.name`, [collegeId])
  return rows as ({ id: string; halls: string[]; hall_ids: string[] } & MessInput)[]
}

export async function saveMess(db: Db, collegeId: string, input: MessInput, messId?: string) {
  const values = [input.name.trim(), input.monthly_rate, input.payee_name?.trim() || null, input.meal_rates ? JSON.stringify(input.meal_rates) : null]
  const { rows } = await call(messId
    ? db.query(`update messes set name=$3, monthly_rate=$4, payee_name=$5, meal_rates=coalesce($6::jsonb, meal_rates) where id=$2 and college_id=$1 returning id`, [collegeId, messId, ...values])
    : db.query(`insert into messes(college_id, name, monthly_rate, payee_name, meal_rates) values ($1,$2,$3,$4,coalesce($5::jsonb, '{}')) returning id`, [collegeId, ...values]))
  if (!rows[0]) throw new Error('Only the college admin can change messes')
  return rows[0].id as string
}

// Bill runs ------------------------------------------------------------------

export async function billPreview(db: Db, hallId: string, month: string) {
  const { rows } = await call(db.query(`
    select l.student_id, s.name, l.days, l.rent::float, l.amenity::float
    from app.bill_lines($1, $2) l join students s on s.id = l.student_id order by s.name`, [hallId, monthStart(month)]))
  return rows as { student_id: string; name: string; days: number; rent: number; amenity: number }[]
}

export async function listBillRuns(db: Db, collegeId: string, hallId?: string) {
  const { rows } = await db.query(`
    select b.id, b.hall_id, h.name as hall, to_char(b.month, 'YYYY-MM-DD') as month, b.total::float,
           b.finalised_at, b.reopened_at, b.reopen_reason
    from bill_runs b join halls h on h.id = b.hall_id
    where b.college_id = $1 and ($2::uuid is null or b.hall_id = $2) order by b.month desc, h.name, b.finalised_at desc`, [collegeId, hallId ?? null])
  return rows as { id: string; hall_id: string; hall: string; month: string; total: number; finalised_at: Date; reopened_at: Date | null; reopen_reason: string | null }[]
}

export const finaliseBillRun = (db: Db, hallId: string, month: string) =>
  call(db.query(`select app.finalise_bill_run($1, $2) as id`, [hallId, monthStart(month)])).then((r) => r.rows[0].id as string)

export const reopenBillRun = (db: Db, runId: string, reason: string) =>
  call(db.query(`select app.reopen_bill_run($1, $2)`, [runId, reason]))

// Mess bills -----------------------------------------------------------------

export async function messPreview(db: Db, messId: string, month: string) {
  const { rows } = await call(db.query(`
    select l.student_id, coalesce(s.name, 'Former resident') as name, h.name as hall, l.days, l.amount::float, l.rebate_days, l.extras::float
    from app.mess_lines($1, $2) l left join students s on s.id = l.student_id join halls h on h.id = l.hall_id
    order by h.name, s.name`, [messId, monthStart(month)]))
  return rows as { student_id: string; name: string; hall: string; days: number; amount: number; rebate_days: number; extras: number }[]
}

export async function listMessBills(db: Db, collegeId: string, messId?: string) {
  const { rows } = await db.query(`
    select b.id, b.mess_id, x.name as mess, to_char(b.month, 'YYYY-MM-DD') as month, b.total::float, b.finalised_at, b.reopened_at, b.reopen_reason
    from mess_bills b join messes x on x.id = b.mess_id
    where b.college_id = $1 and ($2::uuid is null or b.mess_id = $2) order by b.month desc, x.name`, [collegeId, messId ?? null])
  return rows as { id: string; mess_id: string; mess: string; month: string; total: number; finalised_at: Date; reopened_at: Date | null; reopen_reason: string | null }[]
}

export type MessLine = { student_id: string; amount: number; reason?: string }
export const finaliseMessBill = (db: Db, messId: string, month: string, lines: MessLine[]) =>
  call(db.query(`select app.finalise_mess_bill($1, $2, $3) as id`, [messId, monthStart(month), JSON.stringify(lines)])).then((r) => r.rows[0].id as string)

export const reopenMessBill = (db: Db, billId: string, reason: string) =>
  call(db.query(`select app.reopen_mess_bill($1, $2)`, [billId, reason]))

// Dues ---------------------------------------------------------------------------

export type DuesMonth = { month: string; rent: number; amenity: number; mess: number; charged: number; paid: number; balance: number }

/** A student's account by month: what was charged (after any reversals), what was paid, and what is left. */
export async function studentDues(db: Db, studentId: string) {
  const { rows } = await db.query(`
    select to_char(month, 'YYYY-MM-DD') as month,
           coalesce(sum(amount) filter (where component = 'rent' and (kind = 'charge' or (kind = 'reversal' and payment_id is null))), 0)::float as rent,
           coalesce(sum(amount) filter (where component = 'amenity' and (kind = 'charge' or (kind = 'reversal' and payment_id is null))), 0)::float as amenity,
           coalesce(sum(amount) filter (where component = 'mess' and (kind = 'charge' or (kind = 'reversal' and payment_id is null))), 0)::float as mess,
           -coalesce(sum(amount) filter (where payment_id is not null), 0)::float as paid,
           sum(amount)::float as balance
    from ledger where student_id = $1 group by month order by month desc`, [studentId])
  const months = (rows as Omit<DuesMonth, 'charged'>[]).map((r) => ({ ...r, charged: r.rent + r.amenity + r.mess }))
  return { months, due: months.reduce((t, m) => t + Math.max(m.balance, 0), 0) }
}

/** Balance per student, for the hall office. */
export async function hallDues(db: Db, collegeId: string, hallId?: string) {
  const { rows } = await db.query(`
    select s.id, s.name, h.name as hall, r.number as room,
           coalesce(sum(l.amount) filter (where l.kind <> 'payment' and l.payment_id is null), 0)::float as charged,
           coalesce(sum(l.amount), 0)::float as due
    from students s
    join allotments a on a.student_id = s.id and a.end_date is null
    join rooms r on r.id = a.room_id join halls h on h.id = a.hall_id
    left join ledger l on l.student_id = s.id
    where s.college_id = $1 and ($2::uuid is null or a.hall_id = $2)
    group by s.id, h.name, r.number order by due desc, s.name`, [collegeId, hallId ?? null])
  return rows as { id: string; name: string; hall: string; room: string; charged: number; due: number }[]
}

// Payments ----------------------------------------------------------------------

export type PaymentInput = { amount: string | number; method: 'cash' | 'cheque' | 'transfer'; reference?: string; received_on?: string }

export async function recordPayment(db: Db, studentId: string, p: PaymentInput) {
  const { rows } = await call(db.query(`select * from app.record_payment($1, $2::numeric, $3, $4, $5::date)`, // not (f()).*, which calls f once per column
    [studentId, String(p.amount), p.method, p.reference ?? null, p.received_on || today()]))
  return rows[0] as { id: string; receipt_no: number; fy: string; amount: string }
}

export async function listPayments(db: Db, studentId: string) {
  const { rows } = await db.query(`
    select p.id, p.amount::float, p.method, p.reference, p.received_on, p.fy, p.receipt_no, r.reason as reversed_reason
    from payments p left join payment_reversals r on r.payment_id = p.id
    where p.student_id = $1 order by p.received_on desc, p.receipt_no desc`, [studentId])
  return rows as { id: string; amount: number; method: string; reference: string | null; received_on: Date; fy: string; receipt_no: number; reversed_reason: string | null }[]
}

export async function getReceipt(db: Db, collegeId: string, paymentId: string) {
  const { rows } = await db.query(`
    select p.id, p.student_id, p.amount::float, p.method, p.reference, p.received_on, p.fy, p.receipt_no, p.created_at,
           coalesce(s.name, app.payer_name(p.id)) as student, s.admission_note_ref, h.name as hall, c.name as college,
           coalesce(m.name, m.email) as received_by, r.reason as reversed_reason, r.reversed_at
    from payments p left join students s on s.id = p.student_id join halls h on h.id = p.hall_id join colleges c on c.id = p.college_id  -- left: a payer who moved hall is hidden from this hall's clerk
    left join lateral (select name, email from memberships where user_id = p.received_by and college_id = p.college_id limit 1) m on true
    left join payment_reversals r on r.payment_id = p.id
    where p.id = $1 and p.college_id = $2`, [paymentId, collegeId])
  if (!rows[0]) return undefined
  const lines = await db.query(`
    select to_char(month, 'YYYY-MM-DD') as month, component, -sum(amount)::float as amount
    from ledger where payment_id = $1 and kind = 'payment' group by month, component order by month, array_position(array['rent','amenity','mess'], component::text)`, [paymentId])
  return { ...rows[0], lines: lines.rows } as {
    id: string; student_id: string; amount: number; method: string; reference: string | null; received_on: Date; fy: string; receipt_no: number; created_at: Date
    student: string; admission_note_ref: string | null; hall: string; college: string; received_by: string | null
    reversed_reason: string | null; reversed_at: Date | null; lines: { month: string; component: string; amount: number }[]
  }
}

export const reversePayment = (db: Db, paymentId: string, reason: string) =>
  call(db.query(`select app.reverse_payment($1, $2)`, [paymentId, reason]))

// Payouts -------------------------------------------------------------------------

export async function collections(db: Db, messId: string, month: string) {
  const { rows } = await db.query(`
    select c.hall_id, h.name as hall, c.student_id, s.name, c.amount::float
    from app.mess_collections($1, $2) c join halls h on h.id = c.hall_id
    left join lateral (select name from students where id = c.student_id) s on true
    order by h.name, s.name`, [messId, monthStart(month)])
  // Student names come through RLS; a mess manager sees current residents only.
  return rows as { hall_id: string; hall: string; student_id: string; name: string | null; amount: number }[]
}

export async function listPayouts(db: Db, collegeId: string) {
  const { rows } = await db.query(`
    select p.id, p.mess_id, x.name as mess, to_char(p.month, 'YYYY-MM-DD') as month, p.amount::float, p.payee,
           p.prepared_at, p.approved_at, p.cheque_no, p.handed_over_on,
           (p.prepared_by = app.uid()) as prepared_by_me,
           coalesce(mp.name, mp.email) as prepared_by, coalesce(ma.name, ma.email) as approved_by
    from payouts p join messes x on x.id = p.mess_id
    left join lateral (select name, email from memberships where user_id = p.prepared_by and college_id = p.college_id limit 1) mp on true
    left join lateral (select name, email from memberships where user_id = p.approved_by and college_id = p.college_id limit 1) ma on true
    where p.college_id = $1 order by p.month desc, x.name`, [collegeId])
  return rows as {
    id: string; mess_id: string; mess: string; month: string; amount: number; payee: string; prepared_at: Date; approved_at: Date | null
    cheque_no: string | null; handed_over_on: Date | null; prepared_by_me: boolean; prepared_by: string | null; approved_by: string | null
  }[]
}

export const preparePayout = (db: Db, messId: string, month: string) =>
  call(db.query(`select app.prepare_payout($1, $2) as id`, [messId, monthStart(month)])).then((r) => r.rows[0].id as string)
export const approvePayout = (db: Db, payoutId: string) => call(db.query(`select app.approve_payout($1)`, [payoutId]))
export const handOverPayout = (db: Db, payoutId: string, chequeNo: string, on: string) =>
  call(db.query(`select app.hand_over_payout($1, $2, $3::date)`, [payoutId, chequeNo, on]))

export type RegisterLine = {
  id: string; receipt_no: number; received_on: string; payer: string | null; method: string; reference: string | null
  amount: number; received_by: string | null; via: string; reversed_reason: string | null
}
/** Every receipt a hall issued in a financial year, in number order, for audit. */
export async function receiptRegister(db: Db, collegeId: string, hallId: string, fy: string) {
  const { rows } = await db.query(`
    select p.id, p.receipt_no, p.received_on::text, app.payer_name(p.id) as payer, p.method, p.reference, p.amount::float,
           app.person_name(p.college_id, p.received_by) as received_by, p.via, r.reason as reversed_reason
    from payments p left join payment_reversals r on r.payment_id = p.id
    where p.college_id = $1 and p.hall_id = $2 and p.fy = $3
    order by p.receipt_no`, [collegeId, hallId, fy])
  return rows as RegisterLine[]
}

/** Receipt numbers missing from 1 to the highest issued: there should be none. */
export function receiptGaps(lines: { receipt_no: number }[]) {
  const have = new Set(lines.map((l) => l.receipt_no))
  const top = Math.max(0, ...have)
  return Array.from({ length: top }, (_, i) => i + 1).filter((n) => !have.has(n))
}

/** For a no-dues certificate: the student's whole account and every stay, whichever hall the caller works in. */
export async function clearanceOf(db: Db, studentId: string) {
  const { rows } = await call(db.query(`select due::float, to_char(last_billed, 'YYYY-MM-DD') as last_billed, stays from app.clearance_of($1)`, [studentId]))
  return rows[0] as { due: number; last_billed: string | null; stays: { hall: string; room: string; from: string; to: string | null }[] }
}
