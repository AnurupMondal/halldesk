// The daily mess loop and leave. Writes call the checked functions in
// db/migrations/004_mess_leave.sql; reads go through row-level security.
import type { PoolClient } from 'pg'
import { friendly } from './hall'
import { today } from './money'

type Db = PoolClient
const call = async <T>(p: Promise<T>) => { try { return await p } catch (e) { throw friendly(e) } }

export const MEALS = ['breakfast', 'lunch', 'snacks', 'dinner'] as const
export type Meal = (typeof MEALS)[number]
export const MEAL_NAMES: Record<Meal, string> = { breakfast: 'Breakfast', lunch: 'Lunch', snacks: 'Snacks', dinner: 'Dinner' }
export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

/** YYYY-MM-DD plus n days. */
export const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10)
/** 1 = Monday … 7 = Sunday, as Postgres isodow. */
export const isoWeekday = (d: string) => ((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7) + 1
export const dayName = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })

// Rules -------------------------------------------------------------------------

export type Rules = {
  meal_times: Partial<Record<Meal, string>>; skip_cutoff_hours: number; leave_parent_approval: boolean
  rebate_min_days: number; rebate_per_day: number; rebate_cap_days: number | null
  mess_billing: 'monthly' | 'per_meal'
}

export async function getRules(db: Db, collegeId: string) {
  const { rows } = await db.query(`
    select meal_times, skip_cutoff_hours, leave_parent_approval, rebate_min_days, rebate_per_day::float, rebate_cap_days, mess_billing
    from colleges where id = $1`, [collegeId])
  return rows[0] as Rules
}

/** Meals this college serves, in order, with their times. */
export const servedMeals = (r: Rules) => MEALS.filter((m) => r.meal_times[m]).map((m) => ({ meal: m, name: MEAL_NAMES[m], at: r.meal_times[m]! }))

export async function saveRules(db: Db, collegeId: string, r: Rules) {
  const { rowCount } = await call(db.query(`
    update colleges set meal_times = $2, skip_cutoff_hours = $3, leave_parent_approval = $4,
      rebate_min_days = $5, rebate_per_day = $6, rebate_cap_days = $7, mess_billing = $8 where id = $1`,
    [collegeId, JSON.stringify(r.meal_times), r.skip_cutoff_hours, r.leave_parent_approval, r.rebate_min_days, r.rebate_per_day, r.rebate_cap_days, r.mess_billing]))
  if (!rowCount) throw new Error('Only the college admin can change settings')
}

// Menu ----------------------------------------------------------------------------

export async function getMenu(db: Db, messId: string) {
  const { rows } = await db.query(`select weekday, meal, items from menus where mess_id = $1`, [messId])
  return rows as { weekday: number; meal: Meal; items: string }[]
}

export async function setMenu(db: Db, messId: string, weekday: number, meal: string, items: string) {
  await call(db.query(`select app.set_menu($1, $2, $3, $4)`, [messId, weekday, meal, items]))
}

// The student's own week ------------------------------------------------------------

export type MyDay = { day: string; meal: Meal; skipped: boolean; away: boolean; deadline: string; scanned: boolean; items: string | null; stars: number | null }

/** The student's meals for n days from a date: menu, skip, leave, scan and rating for each. */
export async function myMeals(db: Db, collegeId: string, from = today(), n = 7) {
  const { rows } = await db.query(`
    with me as (select id from students where college_id = $1 and user_id = app.uid()),
    days as (select ($2::date + i) as d from generate_series(0, $3 - 1) i),
    eat as (
      select d.d, h.mess_id from days d, me
      join allotments a on a.student_id = me.id join halls h on h.id = a.hall_id
      where h.mess_id is not null and a.start_date <= d.d and (a.end_date is null or a.end_date > d.d))
    select to_char(e.d, 'YYYY-MM-DD') as day, m.key as meal,
           exists (select 1 from skips k, me where k.student_id = me.id and k.day = e.d and k.meal = m.key) as skipped,
           app.am_i_away($1, e.d) as away,
           app.skip_deadline($1, e.d, m.key) as deadline,
           exists (select 1 from scans s, me where s.student_id = me.id and s.day = e.d and s.meal = m.key) as scanned,
           (select items from menus x where x.mess_id = e.mess_id and x.weekday = extract(isodow from e.d) and x.meal = m.key) as items,
           (select stars from meal_ratings r, me where r.student_id = me.id and r.day = e.d and r.meal = m.key) as stars
    from eat e, colleges c, jsonb_each_text(c.meal_times) m
    where c.id = $1
    order by e.d, m.value::time`, [collegeId, from, n])
  return rows.map((r) => ({ ...r, deadline: new Date(r.deadline).toISOString() })) as MyDay[]
}

export async function setSkip(db: Db, collegeId: string, day: string, meal: string, skip: boolean) {
  await call(db.query(`select app.set_skip($1, $2, $3, $4)`, [collegeId, day, meal, skip]))
}

export async function rateMeal(db: Db, collegeId: string, day: string, meal: string, stars: number, comment?: string) {
  await call(db.query(`select app.rate_meal($1, $2, $3, $4, $5)`, [collegeId, day, meal, stars, comment ?? null]))
}

export async function myScanCode(db: Db, collegeId: string) {
  const { rows } = await db.query(`select scan_code from students where college_id = $1 and user_id = app.uid()`, [collegeId])
  return rows[0]?.scan_code as string | undefined
}

// Mess staff -------------------------------------------------------------------------

export async function headcount(db: Db, messId: string, from = today(), n = 7) {
  const { rows } = await call(db.query(`select to_char(day, 'YYYY-MM-DD') as day, meal, residents, away, skipped, expected, scanned from app.headcount($1, $2, $3)`, [messId, from, n]))
  return rows as { day: string; meal: Meal; residents: number; away: number; skipped: number; expected: number; scanned: number }[]
}

export async function scan(db: Db, messId: string, code: string, meal: string) {
  const { rows } = await call(db.query(`select * from app.scan($1, $2, $3)`, [messId, code, meal]))
  return rows[0] as { student_id: string; name: string; hall: string; room: string; note: string | null }
}

export async function recentRatings(db: Db, messId: string, days = 7) {
  const { rows } = await db.query(`
    select to_char(day, 'YYYY-MM-DD') as day, meal, round(avg(stars), 1)::float as average, count(*)::int as ratings,
           array_remove(array_agg(comment order by created_at desc), null) as comments
    from meal_ratings where mess_id = $1 and day > app.today() - $2::int
    group by day, meal order by day desc, meal`, [messId, days])
  return rows as { day: string; meal: Meal; average: number; ratings: number; comments: string[] }[]
}

// Leave ---------------------------------------------------------------------------------

export type Leave = {
  id: string; student_id: string; student: string; hall: string; room: string | null; from_date: string; to_date: string; reason: string
  status: 'awaiting_parent' | 'pending' | 'approved' | 'rejected' | 'cancelled'; decision_note: string | null; decided_by: string | null
  out_at: Date | null; in_at: Date | null; created_at: Date; parent_email: string | null
}

const LEAVE_COLUMNS = `
  l.id, l.student_id, s.name as student, h.name as hall, s.parent_email,
  (select r.number from allotments a join rooms r on r.id = a.room_id where a.student_id = l.student_id and a.end_date is null) as room,
  to_char(l.from_date, 'YYYY-MM-DD') as from_date, to_char(l.to_date, 'YYYY-MM-DD') as to_date, l.reason, l.status,
  l.decision_note, app.person_name(l.college_id, l.decided_by) as decided_by, l.out_at, l.in_at, l.created_at`

/** Leaves visible to this person in a college: their own as a student, or their halls' as staff. */
export async function listLeaves(db: Db, collegeId: string, opts: { open?: boolean; studentId?: string } = {}) {
  const { rows } = await db.query(`
    select ${LEAVE_COLUMNS} from leaves l join students s on s.id = l.student_id join halls h on h.id = l.hall_id
    where l.college_id = $1 and ($2::uuid is null or l.student_id = $2)
      and (not $3 or l.status in ('awaiting_parent', 'pending') or (l.status = 'approved' and l.in_at is null))
    order by l.from_date desc, l.created_at desc limit 200`, [collegeId, opts.studentId ?? null, !!opts.open])
  return rows as Leave[]
}

export async function myLeaves(db: Db, collegeId: string) {
  const { rows } = await db.query(`
    select ${LEAVE_COLUMNS} from leaves l join students s on s.id = l.student_id join halls h on h.id = l.hall_id
    where l.college_id = $1 and s.user_id = app.uid() order by l.from_date desc limit 50`, [collegeId])
  return rows as Leave[]
}

export async function applyLeave(db: Db, collegeId: string, from: string, to: string, reason: string) {
  const { rows } = await call(db.query(`select app.apply_leave($1, $2, $3, $4) as id`, [collegeId, from, to, reason]))
  return rows[0].id as string
}
export async function decideLeave(db: Db, id: string, approve: boolean, note?: string) {
  await call(db.query(`select app.decide_leave($1, $2, $3)`, [id, approve, note ?? null]))
}
export async function cancelLeave(db: Db, id: string) {
  await call(db.query(`select app.cancel_leave($1)`, [id]))
}
export async function markGate(db: Db, id: string, goingOut: boolean) {
  await call(db.query(`select app.mark_gate($1, $2)`, [id, goingOut]))
}
export async function parentToken(db: Db, id: string) {
  const { rows } = await db.query(`select app.parent_token($1) as t`, [id])
  return rows[0]?.t as string | null
}

/** For the parent's emailed link: runs without a signed-in user, the token is the key. */
export async function leaveForParent(db: Db, token: string) {
  const { rows } = await db.query(`
    select s.name as student, c.name as college, h.name as hall, to_char(l.from_date, 'YYYY-MM-DD') as from_date,
           to_char(l.to_date, 'YYYY-MM-DD') as to_date, l.reason, l.status
    from leaves l join students s on s.id = l.student_id join halls h on h.id = l.hall_id join colleges c on c.id = l.college_id
    where l.parent_token = $1`, [token])
  return rows[0] as { student: string; college: string; hall: string; from_date: string; to_date: string; reason: string; status: Leave['status'] } | undefined
}
export async function parentDecide(db: Db, token: string, approve: boolean) {
  await call(db.query(`select app.parent_decide($1, $2)`, [token, approve]))
}

// Extras and guest meals ------------------------------------------------------

export type Extra = { id: string; student: string; day: string; bill_month: string; item: string; amount: number; reverses: string | null; reason: string | null; reversed: boolean; created_at: Date }

export async function addExtra(db: Db, messId: string, code: string, item: string, amount: number) {
  const { rows } = await call(db.query(`select app.add_extra($1, $2, $3, $4) as id`, [messId, code, item, amount]))
  const { rows: who } = await db.query(`select s.name, x.bill_month::text from mess_extras x join students s on s.id = x.student_id where x.id = $1`, [rows[0].id])
  return { id: rows[0].id as string, student: who[0]?.name as string, billMonth: who[0]?.bill_month as string }
}

export const reverseExtra = (db: Db, id: string, why: string) => call(db.query(`select app.reverse_extra($1, $2)`, [id, why]))

/** Extras on mess bills from a month on: a mess's, or what row-level security leaves (a student's own). */
export async function listExtras(db: Db, collegeId: string, opts: { messId?: string; studentId?: string; month: string }) {
  const { rows } = await db.query(`
    select x.id, s.name as student, x.day::text, x.bill_month::text, x.item, x.amount::float, x.reverses, x.reason, x.created_at,
           exists (select 1 from mess_extras r where r.reverses = x.id) as reversed
    from mess_extras x join students s on s.id = x.student_id
    where x.college_id = $4 and ($1::uuid is null or x.mess_id = $1) and ($2::uuid is null or x.student_id = $2)
      and x.bill_month >= $3::date
    order by x.created_at desc`, [opts.messId ?? null, opts.studentId ?? null, opts.month, collegeId])
  return rows as Extra[]
}

// Caterer scorecard -----------------------------------------------------------

export async function scorecard(db: Db, messId: string, month: string) {
  const { rows: meals } = await call(db.query(`select meal, ratings, avg_stars::float, expected, scanned from app.scorecard($1, $2)`, [messId, month]))
  const { rows: [complaints] } = await call(db.query(`select filed, closed, open, median_hours::float from app.complaint_score($1, $2)`, [messId, month]))
  const rated = meals.reduce((t, m) => t + m.ratings, 0)
  const stars = rated ? meals.reduce((t, m) => t + (m.avg_stars ?? 0) * m.ratings, 0) / rated : null
  const expected = meals.reduce((t, m) => t + m.expected, 0)
  const scanned = meals.reduce((t, m) => t + m.scanned, 0)
  return {
    meals: meals as { meal: Meal; ratings: number; avg_stars: number | null; expected: number; scanned: number }[],
    complaints: complaints as { filed: number; closed: number; open: number; median_hours: number | null },
    rated, stars, expected, scanned,
  }
}

/** The caterer's share link for this mess, if they have shared its scorecards. */
export async function scorecardShare(db: Db, messId: string) {
  const { rows } = await db.query(`select token, shared_at, share_cost from scorecard_shares where mess_id = $1 and withdrawn_at is null`, [messId])
  return (rows[0] ?? null) as { token: string; shared_at: Date; share_cost: boolean } | null
}

/** Whether the shared scorecard also shows grocery spend and cost a plate. */
export async function setScorecardCost(db: Db, messId: string, on: boolean) {
  await call(db.query(`select app.set_scorecard_cost($1, $2)`, [messId, on]))
}

export async function shareScorecard(db: Db, messId: string) {
  const { rows } = await call(db.query(`select app.share_scorecard($1) as token`, [messId]))
  return rows[0].token as string
}

export async function withdrawScorecard(db: Db, messId: string) {
  await call(db.query(`select app.withdraw_scorecard($1)`, [messId]))
}

export type SharedMonth = {
  college: string; mess: string; month: string; rated: number; avg_stars: number | null; expected: number; scanned: number
  complaints: number; closed: number; median_hours: number | null; grocery: number | null
}
/** A shared scorecard's last twelve full months; empty if the link is wrong or withdrawn. */
export async function sharedScorecard(db: Db, token: string) {
  const { rows } = await call(db.query(`
    select college, mess, to_char(month, 'YYYY-MM-DD') as month, rated, avg_stars::float, expected, scanned, complaints, closed, median_hours::float, grocery::float
    from app.shared_scorecard($1)`, [token]))
  return rows as SharedMonth[]
}

// Night roll call ---------------------------------------------------------------------------

export type RollLine = { student_id: string; name: string; room: string; on_leave: boolean; status: 'present' | 'absent' | 'on_leave' | null }
/** Who lives in the hall on night `d`, with any marks already made, and when roll was taken. */
export async function rollSheet(db: Db, hallId: string, d: string) {
  const lines = (await call(db.query(`select * from app.roll_sheet($1, $2)`, [hallId, d]))).rows as RollLine[]
  const { rows } = await db.query(`select taken_at, taken_by from app.roll_taken($1, $2)`, [hallId, d])
  return { lines, taken: rows[0] as { taken_at: Date; taken_by: string | null } | undefined }
}
export async function takeRoll(db: Db, hallId: string, d: string, absent: string[]) {
  const { rows } = await call(db.query(`select * from app.take_roll($1, $2, $3::uuid[])`, [hallId, d, absent]))
  return rows[0] as { present: number; absent_n: number; on_leave: number }
}
/** Students marked absent (not on leave) in the hall over the last `days` nights, most often first. */
export async function absentees(db: Db, hallId: string, days = 30) {
  const { rows } = await db.query(`select * from app.absentees($1, $2)`, [hallId, days])
  return rows as { student_id: string; name: string; nights: number; last: string }[]
}

// Diet --------------------------------------------------------------------------------------

export const DIETS = { veg: 'Vegetarian', non_veg: 'Non-vegetarian', jain: 'Jain', vegan: 'Vegan', not_set: 'Not chosen' } as const
export type Diet = keyof typeof DIETS
export async function myDiet(db: Db, collegeId: string) {
  const { rows } = await db.query(`select diet from students where id = app.my_student($1)`, [collegeId])
  return (rows[0]?.diet ?? null) as Exclude<Diet, 'not_set'> | null
}
export const setMyDiet = (db: Db, collegeId: string, diet: string) => call(db.query(`select app.set_my_diet($1, $2)`, [collegeId, diet]))
/** Plates to make on day `d`, per meal and diet. */
export async function dietCounts(db: Db, messId: string, d: string) {
  const { rows } = await call(db.query(`select * from app.diet_counts($1, $2)`, [messId, d]))
  return rows as { meal: string; diet: Diet; expected: number }[]
}

// Late entries ------------------------------------------------------------------------------

export type LateEntry = { id: string; student_id: string; student: string; hall: string; room: string | null; came_in_at: Date; reason: string | null; recorded_by: string | null; created_at: Date; times_30: number }

/** Late entries the caller can see (the hall office: its halls; a student: their own), newest first. */
export async function listLateEntries(db: Db, collegeId: string, opts: { days?: number; studentId?: string } = {}) {
  const { rows } = await db.query(`
    select l.id, l.student_id, s.name as student, h.name as hall,
           (select r.number from allotments a join rooms r on r.id = a.room_id where a.student_id = l.student_id and a.end_date is null) as room,
           l.came_in_at, l.reason, app.person_name(l.college_id, l.recorded_by) as recorded_by, l.created_at,
           (select count(*)::int from late_entries x where x.student_id = l.student_id and x.came_in_at > now() - interval '30 days') as times_30
    from late_entries l join students s on s.id = l.student_id join halls h on h.id = l.hall_id
    where l.college_id = $1 and l.came_in_at > now() - make_interval(days => $2) and ($3::uuid is null or l.student_id = $3)
    order by l.came_in_at desc`, [collegeId, opts.days ?? 30, opts.studentId ?? null])
  return rows as LateEntry[]
}
export const recordLateEntry = async (db: Db, studentId: string, at: Date, reason: string) =>
  (await call(db.query(`select app.record_late_entry($1, $2, $3) as id`, [studentId, at, reason]))).rows[0].id as string
export const deleteLateEntry = (db: Db, id: string) => call(db.query(`select app.delete_late_entry($1)`, [id]))
