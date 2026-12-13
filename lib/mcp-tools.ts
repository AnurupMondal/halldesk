// The tools an AI agent gets. Each runs as the person who connected the agent, through
// the same row-level security as the web app, and is logged in the audit log as "agent".
import { McpServer } from '@modelcontextprotocol/server'
import { z } from 'zod'
import { withUser } from './db'
import * as hall from './hall'
import * as money from './money'
import * as meals from './meals'
import * as complaints from './complaints'
import * as accounts from './accounts'
import * as life from './life'
import { isUuid } from './college'

const id = (what: string) => z.string().refine(isUuid, `${what} must be an id from another tool`).describe(`${what} id`)
const college = id('College')
// A real calendar date or month, not just the right shape (2026-02-30 and 2026-13 are refused).
const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v
const date = () => z.string().refine((v) => { try { return isDay(v) } catch { return false } }, 'Use a real date as YYYY-MM-DD')

export function buildServer(userId: string, catalog?: { name: string; description: string }[]) {
  const server = new McpServer({ name: 'halldesk', version: '0.1.0' })
  const run = async (fn: (db: Parameters<Parameters<typeof withUser>[2]>[0]) => Promise<unknown>) => {
    try {
      const result = await withUser(userId, 'agent', fn)
      return { content: [{ type: 'text' as const, text: JSON.stringify(result ?? { ok: true }, null, 2) }] }
    } catch (e) {
      return { isError: true, content: [{ type: 'text' as const, text: hall.friendly(e).message }] }
    }
  }
  // Every id a tool is given must belong to the college it names, so naming a college with a
  // module on cannot reach a mess, hall or student of one where it is off. Checked under the
  // caller's own row-level security.
  const owners: Record<string, [table: string, what: string]> = {
    student_id: ['students', 'student'], hall_id: ['halls', 'hall'], mess_id: ['messes', 'mess'], room_id: ['rooms', 'room'],
    leave_id: ['leaves', 'leave'], complaint_id: ['complaints', 'complaint'], payment_id: ['payments', 'payment'], election_id: ['elections', 'election'], request_id: ['room_requests', 'room change request'], guest_room_id: ['guest_rooms', 'guest room'], booking_id: ['guest_bookings', 'guest room booking'], notice_id: ['notices', 'notice'], application_id: ['applications', 'application'], item_id: ['stock_items', 'stock item'], tender_id: ['tenders', 'tender'], upkeep_id: ['upkeep_tasks', 'upkeep job'], facility_id: ['facilities', 'facility'],
  }
  const belongs = async (args: Record<string, unknown>, db: Parameters<Parameters<typeof withUser>[2]>[0]) => {
    if (typeof args.college_id !== 'string') return
    for (const [key, [table, what]] of Object.entries(owners)) {
      if (typeof args[key] !== 'string') continue
      const { rowCount } = await db.query(`select 1 from ${table} where id = $1 and college_id = $2`, [args[key], args.college_id])
      if (!rowCount) throw new Error(`No such ${what} in this college`)
    }
  }
  const tool = <S extends z.ZodObject>(name: string, description: string, inputSchema: S, fn: (args: z.infer<S>, db: Parameters<Parameters<typeof withUser>[2]>[0]) => Promise<unknown>) =>
    (catalog?.push({ name, description }), server).registerTool(name, { description, inputSchema }, ((args: z.infer<S>) => run(async (db) => { await belongs(args, db); return fn(args, db) })) as never)

  tool('list_colleges', 'Colleges you belong to, with your roles there. Start here to get a college_id.', z.object({}),
    (_, db) => hall.myColleges(db))
  tool('list_halls', 'Halls of a college with rents, amenity charge, rooms, beds and how many are occupied.', z.object({ college_id: college }),
    ({ college_id }, db) => hall.listHalls(db, college_id))
  tool('list_rooms', 'Rooms of a college, optionally one hall or only rooms with a free bed.',
    z.object({ college_id: college, hall_id: id('Hall').optional(), vacant_only: z.boolean().optional() }),
    ({ college_id, hall_id, vacant_only }, db) => hall.listRooms(db, college_id, { hallId: hall_id, vacantOnly: vacant_only }))
  tool('list_students', 'Students you may see, with hall and room. Filter by hall, a name or email search, or those without a room.',
    z.object({ college_id: college, hall_id: id('Hall').optional(), search: z.string().optional(), without_room: z.boolean().optional() }),
    ({ college_id, hall_id, search, without_room }, db) => hall.listStudents(db, college_id, { hallId: hall_id, q: search, unallotted: without_room }))
  tool('get_student', 'One student: contact details, current room and room history.', z.object({ college_id: college, student_id: id('Student') }),
    async ({ college_id, student_id }, db) => {
      const s = await hall.getStudent(db, college_id, student_id)
      if (!s) throw new Error('No such student, or you cannot see them')
      const { invite: _invite, ...rest } = s // the invite link is for the student only
      return rest
    })
  tool('admit_student', 'Admit a student (hall clerks and admins). They get an account invite; give room_id to allot a room at once.',
    z.object({
      college_id: college, name: z.string().min(1), email: z.email(), contact_number: z.string().optional(),
      permanent_address: z.string().optional(), parent_email: z.email().optional(), admission_note_ref: z.string().optional(),
      room_id: id('Room').optional(),
    }),
    async ({ college_id, room_id, ...input }, db) => {
      const s = await hall.admitStudent(db, college_id, input)
      if (room_id) await hall.allotRoom(db, s.id, room_id)
      return { student_id: s.id, invite_link: `${process.env.BETTER_AUTH_URL ?? 'http://localhost:3000'}/invite/${s.token}` }
    })
  tool('allot_room', 'Allot a room to a student. If they already have one, they move: the old allotment ends today.',
    z.object({ college_id: college, student_id: id('Student'), room_id: id('Room') }),
    async ({ student_id, room_id }, db) => { await hall.allotRoom(db, student_id, room_id); return { ok: true } })
  tool('request_room_change', 'As a resident, ask the warden to move you to another room, saying what you want and why.',
    z.object({ college_id: college, wants: z.string().min(1).max(200), reason: z.string().min(1).max(1000) }),
    async ({ college_id, wants, reason }, db) => ({ request_id: await hall.requestRoomChange(db, college_id, wants, reason) }))
  tool('list_room_requests', 'Room change requests you can see: open ones (pending or approved), or all with all=true.',
    z.object({ college_id: college, all: z.boolean().optional() }),
    ({ college_id, all }, db) => hall.listRoomRequests(db, college_id, { all }))
  tool('decide_room_request', 'Approve or decline a pending room change request (wardens). A reason is needed to decline. Approving does not move anyone: allot_room does.',
    z.object({ college_id: college, request_id: id('Room change request'), approve: z.boolean(), note: z.string().max(500).optional() }),
    async ({ request_id, approve, note }, db) => { await hall.decideRoomRequest(db, request_id, approve, note ?? ''); return { ok: true } })
  tool('mess_store', "A mess's store: each item's balance, what was issued in the last 7 days, and which items are running low; the latest entries; and this month's grocery spend, plates and cost a plate.",
    z.object({ college_id: college, mess_id: id('Mess') }),
    async ({ college_id, mess_id }, db) => { await needs(db, college_id, 'mess'); const st = await import('./stock'); const t = (await import('./money')).today(); return { items: await st.listStock(db, mess_id), recent: await st.recentMoves(db, mess_id, 20), this_month: await st.monthCost(db, mess_id, `${t.slice(0, 7)}-01`, t) } })
  tool('record_stock', 'As the mess manager, record groceries received (positive quantity) or issued to the kitchen (negative), optionally for a date in the last month. An issue may not take the balance below zero.',
    z.object({ college_id: college, item_id: id('Stock item'), quantity: z.number().refine((n) => n !== 0, 'Not zero'), note: z.string().max(200).optional(), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), bill_amount: z.number().min(0).optional().describe('Rupees paid, for a receipt') }),
    async ({ college_id, item_id, quantity, note, date, bill_amount }, db) => { await needs(db, college_id, 'mess'); const st = await import('./stock'); return { entry_id: await st.moveStock(db, item_id, quantity, note ?? '', date ?? (await import('./money')).today(), bill_amount ?? null) } })
  tool('facility_slots', 'Bookable hall facilities (common room, courts) and their slots on a day (YYYY-MM-DD, today up to a week ahead): which are taken and which are yours.',
    z.object({ college_id: college, on_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }),
    async ({ college_id, on_date }, db) => { await needs(db, college_id, 'hall_life'); const fa = await import('./facilities')
      return Promise.all((await fa.listFacilities(db, college_id)).map(async (f) => ({ ...f, slots: await fa.slots(db, f.id, on_date) }))) })
  tool('book_facility', 'As a resident, book a slot of a facility in your hall: the day (YYYY-MM-DD) and the slot start (HH:MM). One slot a day for each facility.',
    z.object({ college_id: college, facility_id: id('Facility'), on_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), starts: z.string().regex(/^\d{2}:\d{2}$/) }),
    async ({ college_id, facility_id, on_date, starts }, db) => { await needs(db, college_id, 'hall_life'); return { booking_id: await (await import('./facilities')).bookFacility(db, facility_id, on_date, starts) } })
  tool('list_parcels', 'Parcels held at the hall desk: a student sees their own, hall staff see their halls\'. Waiting ones first, then those handed over in the last two weeks.',
    z.object({ college_id: college }),
    async ({ college_id }, db) => { await needs(db, college_id, 'hall_life'); return (await import('./parcels')).listParcels(db, college_id) })
  tool('inspect_room', 'As the hall warden, clerk or admin, record a room inspection on your rounds: a score from 1 (poor) to 5 (spotless) and an optional note. The room\'s residents see it.',
    z.object({ college_id: college, room_id: id('Room'), score: z.number().int().min(1).max(5), note: z.string().max(300).optional() }),
    async ({ room_id, score, note }, db) => { await (await import('./hall')).inspectRoom(db, room_id, score, note ?? ''); return { ok: true } })
  tool('list_upkeep', 'Preventive upkeep jobs in the halls you run (water tanks, coolers, fire checks), most overdue first, with when each was last done and is next due.',
    z.object({ college_id: college }),
    async ({ college_id }, db) => (await import('./upkeep')).listUpkeep(db, college_id))
  tool('record_upkeep', 'Record an upkeep job as done (today unless a date in the last two months is given), as the hall warden, clerk or admin.',
    z.object({ college_id: college, upkeep_id: id('Upkeep job'), done_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), note: z.string().max(200).optional() }),
    async ({ upkeep_id, done_on, note }, db) => { const { today } = await import('./money'); await (await import('./upkeep')).logUpkeep(db, upkeep_id, done_on ?? today(), note ?? ''); return { ok: true } })
  tool('list_tenders', 'Catering tenders for the college with their bids, cheapest first (the admin and controlling warden).',
    z.object({ college_id: college }),
    async ({ college_id }, db) => { await needs(db, college_id, 'mess'); return (await import('./tenders')).listTenders(db, college_id) })
  tool('record_bid', 'As the admin, record a caterer\'s bid on an open tender: a monthly rate a student, a rate a plate, or both; optionally contact, a link to their shared HallDesk scorecard, and a note.',
    z.object({ college_id: college, tender_id: id('Tender'), caterer: z.string().min(1).max(120), rate_month: z.number().min(0).optional(), rate_plate: z.number().min(0).optional(),
      contact: z.string().max(120).optional(), scorecard_url: z.string().max(300).optional(), note: z.string().max(1000).optional() }),
    async ({ college_id, tender_id, ...b }, db) => { await needs(db, college_id, 'mess'); return { bid_id: await (await import('./tenders')).recordBid(db, tender_id, b) } })
  tool('list_applications', 'Online applications for a hall seat (the admin, hall clerks and the controlling warden). Pending only unless all=true.',
    z.object({ college_id: college, all: z.boolean().optional() }),
    async ({ college_id, all }, db) => (await import('./applications')).listApplications(db, college_id, { pending: !all }))
  tool('decide_application', 'As the admin or a hall clerk, admit an applicant (creates their student record linked to their account; allot a room next) or decline with a reason.',
    z.object({ college_id: college, application_id: id('Application'), admit: z.boolean(), note: z.string().max(500).optional() }),
    async ({ application_id, admit, note }, db) => ({ student_id: await (await import('./applications')).decideApplication(db, application_id, admit, note ?? '') }))
  tool('vacate_room', "End a student's current allotment today, optionally noting the room's condition (damage, missing items, keys returned).",
    z.object({ college_id: college, student_id: id('Student'), condition: z.string().max(500).optional() }),
    async ({ student_id, condition }, db) => { await hall.vacateRoom(db, student_id, condition ?? ''); return { ok: true } })
  tool('set_room_service', 'Take a room out of service with a reason (it will not be allotted; students in it stay), or put it back with reason omitted. The admin, or that hall\'s warden or clerk.',
    z.object({ college_id: college, room_id: id('Room'), reason: z.string().min(1).max(200).optional() }),
    async ({ room_id, reason }, db) => { await hall.setRoomService(db, room_id, reason ?? null); return { ok: true } })
  tool('occupancy', 'Beds, occupied and vacant per hall and in total.', z.object({ college_id: college }),
    ({ college_id }, db) => hall.occupancy(db, college_id))
  tool('audit_log', 'Recent changes, newest first (college admins and the controlling warden).', z.object({ college_id: college, limit: z.number().int().min(1).max(500).optional() }),
    ({ college_id, limit }, db) => hall.auditLog(db, college_id, limit ?? 50))

  // Charges and payments. Finalising or reopening a bill, approving a payout and reversing a
  // payment are left out on purpose: those need a person to click in the web app.
  const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM').describe('Month as YYYY-MM')
  const needs = async (db: Parameters<Parameters<typeof withUser>[2]>[0], collegeId: string, key: string) => {
    const c = await hall.getCollege(db, collegeId)
    if (!c) throw new Error('No such college, or you are not a member')
    if (!c.modules.includes(key)) throw new Error(`The ${key} module is switched off for this college`)
  }

  tool('get_dues', "A student's account by month (rent, amenity, mess, paid, left) and their receipts. Students can read their own.",
    z.object({ college_id: college, student_id: id('Student') }),
    async ({ college_id, student_id }, db) => {
      await needs(db, college_id, 'charges')
      return { ...(await money.studentDues(db, student_id)), receipts: await money.listPayments(db, student_id) }
    })
  tool('list_hall_dues', 'What each current resident owes, largest first. For hall staff.',
    z.object({ college_id: college, hall_id: id('Hall').optional() }),
    async ({ college_id, hall_id }, db) => { await needs(db, college_id, 'charges'); return money.hallDues(db, college_id, hall_id) })
  tool('preview_bill', "Preview a hall's rent and amenity bill for a month (by the day for part months). Posting it is done in the web app.",
    z.object({ college_id: college, hall_id: id('Hall'), month }),
    async ({ college_id, hall_id, month }, db) => { await needs(db, college_id, 'charges'); return money.billPreview(db, hall_id, month) })
  tool('record_payment', 'Record a payment taken at the hall office (hall clerks). Clears the oldest month first; returns the receipt number.',
    z.object({
      college_id: college, student_id: id('Student'), amount: z.number().positive().describe('Rupees'),
      method: z.enum(['cash', 'cheque', 'transfer']), reference: z.string().optional().describe('Cheque number or transfer reference'),
      received_on: date().optional().describe('YYYY-MM-DD, default today'),
    }),
    async ({ college_id, student_id, ...p }, db) => {
      await needs(db, college_id, 'charges')
      const r = await money.recordPayment(db, student_id, p)
      return { receipt: `${r.receipt_no}/${r.fy}`, payment_id: r.id }
    })
  tool('get_receipt', 'A receipt: who paid, how, and which months and charges it cleared.',
    z.object({ college_id: college, payment_id: id('Payment') }),
    async ({ college_id, payment_id }, db) => {
      await needs(db, college_id, 'charges')
      return (await money.getReceipt(db, college_id, payment_id)) ?? Promise.reject(new Error('No such receipt, or you cannot see it'))
    })
  tool('list_messes', 'Messes of a college with their monthly rate and the halls they serve.', z.object({ college_id: college }),
    async ({ college_id }, db) => { await needs(db, college_id, 'mess'); return money.listMesses(db, college_id) })
  tool('preview_mess_bill', "Each resident's starting mess charge for a month. The mess manager adjusts and posts it in the web app.",
    z.object({ college_id: college, mess_id: id('Mess'), month }),
    async ({ college_id, mess_id, month }, db) => { await needs(db, college_id, 'mess'); return money.messPreview(db, mess_id, month) })
  tool('mess_collections', 'Mess charges actually collected in a month, by hall and student: what the mess is owed.',
    z.object({ college_id: college, mess_id: id('Mess'), month }),
    async ({ college_id, mess_id, month }, db) => { await needs(db, college_id, 'payouts'); return money.collections(db, mess_id, month) })
  tool('list_payouts', 'Mess payouts with who prepared and approved them and whether the cheque was handed over.', z.object({ college_id: college }),
    async ({ college_id }, db) => { await needs(db, college_id, 'payouts'); return money.listPayouts(db, college_id) })
  tool('prepare_payout', "Prepare a mess's payout for a month that has ended (hall clerks). A warden approves it in the web app.",
    z.object({ college_id: college, mess_id: id('Mess'), month }),
    async ({ college_id, mess_id, month }, db) => { await needs(db, college_id, 'payouts'); return { payout_id: await money.preparePayout(db, mess_id, month) } })

  // Mess and leave. Gate marking and counter scans need someone physically present, so agents get neither.
  const day = date().describe('Date as YYYY-MM-DD')
  const meal = z.enum(meals.MEALS)

  tool('get_menu', "A mess's weekly menu (weekday 1 = Monday).", z.object({ college_id: college, mess_id: id('Mess') }),
    async ({ college_id, mess_id }, db) => { await needs(db, college_id, 'mess'); return meals.getMenu(db, mess_id) })
  tool('set_menu', 'Set the dishes for one weekday and meal (mess manager). Empty text removes it.',
    z.object({ college_id: college, mess_id: id('Mess'), weekday: z.number().int().min(1).max(7), meal, items: z.string() }),
    async ({ college_id, mess_id, weekday, meal, items }, db) => { await needs(db, college_id, 'mess'); await meals.setMenu(db, mess_id, weekday, meal, items) })
  tool('my_meals', "Your meals for the next days as a student: dishes, whether skipped, on leave or eaten, and the skip deadline.",
    z.object({ college_id: college, days: z.number().int().min(1).max(14).default(7) }),
    async ({ college_id, days }, db) => { await needs(db, college_id, 'mess'); return meals.myMeals(db, college_id, money.today(), days) })
  tool('skip_meal', 'Skip a meal, or take the skip back, before the cutoff (students). Does not change the mess bill.',
    z.object({ college_id: college, day, meal, skip: z.boolean().default(true) }),
    async ({ college_id, day, meal, skip }, db) => { await needs(db, college_id, 'mess'); await meals.setSkip(db, college_id, day, meal, skip) })
  tool('plates_by_diet', 'Expected plates on a day at a mess per meal and diet (veg, non_veg, jain, vegan, not_set).',
    z.object({ college_id: college, mess_id: id('Mess'), date: date() }),
    async ({ college_id, mess_id, date: d }, db) => { await needs(db, college_id, 'mess'); return meals.dietCounts(db, mess_id, d) })
  tool('set_my_diet', 'As a student, say what you eat so the mess counts you in: veg, non_veg, jain or vegan.',
    z.object({ college_id: college, diet: z.enum(['veg', 'non_veg', 'jain', 'vegan']) }),
    async ({ college_id, diet }, db) => { await needs(db, college_id, 'mess'); await meals.setMyDiet(db, college_id, diet); return { ok: true } })
  tool('headcount', 'Expected diners per meal for the next days at a mess: residents less those on leave less skips.',
    z.object({ college_id: college, mess_id: id('Mess'), days: z.number().int().min(1).max(14).default(7) }),
    async ({ college_id, mess_id, days }, db) => { await needs(db, college_id, 'mess'); return meals.headcount(db, mess_id, money.today(), days) })
  tool('apply_leave', 'Apply for leave as a student. The warden (and a parent, if the college asks) approves it.',
    z.object({ college_id: college, from: day, to: day, reason: z.string().min(1) }),
    async ({ college_id, from, to, reason }, db) => { await needs(db, college_id, 'leave'); return { leave_id: await meals.applyLeave(db, college_id, from, to, reason) } })
  tool('list_leaves', 'Leave you can see: your own as a student, or your halls\' as staff. open_only for undecided or not yet returned.',
    z.object({ college_id: college, open_only: z.boolean().default(false) }),
    async ({ college_id, open_only }, db) => {
      await needs(db, college_id, 'leave')
      return (await meals.listLeaves(db, college_id, { open: open_only })).map(({ parent_email: _, ...l }) => l)
    })
  tool('decide_leave', 'Approve or reject a pending leave (hall warden). A rejection needs a reason.',
    z.object({ college_id: college, leave_id: id('Leave'), approve: z.boolean(), note: z.string().optional() }),
    async ({ college_id, leave_id, approve, note }, db) => { await needs(db, college_id, 'leave'); await meals.decideLeave(db, leave_id, approve, note) })
  tool('cancel_leave', 'Cancel your own leave before you have gone out on it.', z.object({ college_id: college, leave_id: id('Leave') }),
    async ({ college_id, leave_id }, db) => { await needs(db, college_id, 'leave'); await meals.cancelLeave(db, leave_id) })

  // Complaints. Staff-behaviour complaints stay with wardens here too: the same database rules apply.
  tool('roll_sheet', 'Night roll call sheet for a hall (hall office and wardens): everyone living there that night, who is on approved leave, and any marks already made.',
    z.object({ college_id: college, hall_id: id('Hall'), date: date() }),
    async ({ college_id, hall_id, date: d }, db) => { await needs(db, college_id, 'leave'); return meals.rollSheet(db, hall_id, d) })
  tool('take_roll_call', 'Save the night roll call for a hall: list the absent students; everyone else is present and approved leave is excused. Tonight or the last seven nights; saving again replaces the marks.',
    z.object({ college_id: college, hall_id: id('Hall'), date: date(), absent_student_ids: z.array(z.uuid()).max(2000) }),
    async ({ college_id, hall_id, date: d, absent_student_ids }, db) => { await needs(db, college_id, 'leave'); return meals.takeRoll(db, hall_id, d, absent_student_ids) })
  tool('needs_attention', 'What is waiting on you in a college today, as on the web overview: leave to decide, students late back, complaints, room requests, guest rooms, payroll and cheques to approve, roll call not taken. Counted under your own access.',
    z.object({ college_id: college }),
    async ({ college_id }, db) => {
      const c = await hall.getCollege(db, college_id)
      if (!c) throw new Error('No such college, or you are not a member')
      return (await import('./todo')).todo(db, college_id, (key) => c.modules.includes(key))
    })
  tool('parent_link', "As a student (or the hall office for a student), get the read-only page for a parent: room, dues, recent leave and nights absent, no contact details. Makes one if there is none; it works for 30 days. Pass renew=true to replace it, which ends the old link.",
    z.object({ college_id: college, student_id: id('Student'), renew: z.boolean().optional() }),
    async ({ student_id, renew }, db) => {
      const parent = await import('./parent')
      const live = !renew && await parent.parentLink(db, student_id)
      const token = live ? live.token : await parent.makeParentLink(db, student_id)
      const { expires_at } = (await parent.parentLink(db, student_id))!
      return { url: `${process.env.BETTER_AUTH_URL ?? 'http://localhost:3000'}/parent/view/${token}`, expires_at }
    })
  tool('list_late_entries', 'The late-entry register for the last N days (default 30): who came in after the gate closed, when, why, and how often in 30 days. The hall office sees its halls; a student sees their own.',
    z.object({ college_id: college, days: z.number().int().min(1).max(365).optional() }),
    async ({ college_id, days }, db) => { await needs(db, college_id, 'leave'); return meals.listLateEntries(db, college_id, { days }) })
  tool('record_late_entry', 'As the hall office, record a resident coming in after the gate closed. came_in_at is an ISO time within the last seven days; the student is told.',
    z.object({ college_id: college, student_id: id('Student'), came_in_at: z.iso.datetime({ offset: true }), reason: z.string().max(300).optional() }),
    async ({ college_id, student_id, came_in_at, reason }, db) => { await needs(db, college_id, 'leave'); return { id: await meals.recordLateEntry(db, student_id, new Date(came_in_at), reason ?? '') } })
  tool('confirm_notice', 'As a resident, confirm you have read a notice that asks for it (needs_ack in list_notices).',
    z.object({ college_id: college, notice_id: id('Notice') }),
    async ({ college_id, notice_id }, db) => { await needs(db, college_id, 'hall_life'); await life.ackNotice(db, notice_id); return { ok: true } })
  tool('notice_readers', 'For whoever can post a notice that asks for confirmation: every resident it is for, with when they confirmed (null if not yet).',
    z.object({ college_id: college, notice_id: id('Notice') }),
    async ({ college_id, notice_id }, db) => { await needs(db, college_id, 'hall_life'); return life.noticeReaders(db, notice_id) })
  tool('expect_visitor', 'As a resident, tell the gate to expect a visitor on a day from today to two weeks ahead.',
    z.object({ college_id: college, name: z.string().min(1).max(120), phone: z.string().max(20).optional(), day: date(), note: z.string().max(200).optional() }),
    async ({ college_id, name, phone, day, note }, db) => { await needs(db, college_id, 'hall_life'); return { id: await life.expectVisitor(db, college_id, { name, phone: phone ?? '', on: day, note: note ?? '' }) } })
  tool('list_expected_visitors', 'Expected visitors you can see (the hall office: its halls; a resident: their own), from today on or on one day.',
    z.object({ college_id: college, day: date().optional() }),
    async ({ college_id, day }, db) => { await needs(db, college_id, 'hall_life'); return life.listExpected(db, college_id, { day }) })
  tool('list_updates', 'Your updates in a college, newest first: decisions on your leave, replies to your complaints, room changes and payments received.',
    z.object({ college_id: college }), async ({ college_id }, db) => (await import('./updates')).listUpdates(db, college_id))
  tool('list_guest_rooms', 'Guest rooms of the college with their nightly rates.', z.object({ college_id: college }),
    async ({ college_id }, db) => { await needs(db, college_id, 'hall_life'); return life.listGuestRooms(db, college_id) })
  tool('list_guest_bookings', 'Guest room requests and stays you can see (the hall office: its halls; a student: their own). Open ones unless all=true.',
    z.object({ college_id: college, all: z.boolean().optional() }),
    async ({ college_id, all }, db) => { await needs(db, college_id, 'hall_life'); return life.listGuestBookings(db, college_id, { all }) })
  tool('request_guest_room', 'As a student, ask for a guest room for a visiting relative. to is the day they leave; at most seven nights, up to 90 days ahead.',
    z.object({ college_id: college, guest_room_id: id('Guest room'), guest_name: z.string().min(1).max(120), relation: z.string().min(1).max(60), phone: z.string().max(20).optional(), from: date(), to: date() }),
    async ({ college_id, guest_room_id, guest_name, relation, phone, from, to }, db) => {
      await needs(db, college_id, 'hall_life')
      return { booking_id: await life.requestGuestRoom(db, { room: guest_room_id, guest: guest_name, relation, phone: phone ?? '', from, to }) }
    })
  tool('decide_guest_booking', 'Confirm or decline a guest room request (hall office). Confirming fails if the room is taken for any of those nights; declining needs a note.',
    z.object({ college_id: college, booking_id: id('Guest room booking'), confirm: z.boolean(), note: z.string().max(300).optional() }),
    async ({ college_id, booking_id, confirm, note }, db) => { await needs(db, college_id, 'hall_life'); await life.decideGuestBooking(db, booking_id, confirm, note ?? ''); return { ok: true } })
  tool('file_complaint', 'File a complaint as a student: repair, mess (food or hygiene), staff (behaviour, seen only by wardens) or other.',
    z.object({ college_id: college, category: z.enum(['repair', 'mess', 'staff', 'other']), title: z.string().min(1).max(120), details: z.string().optional() }),
    async ({ college_id, ...c }, db) => { await needs(db, college_id, 'complaints'); return { complaint_id: await complaints.fileComplaint(db, college_id, c) } })
  tool('list_complaints', 'Complaints you can see, newest first. status: active (not closed), open, in_progress or closed.',
    z.object({ college_id: college, status: z.enum(['active', 'open', 'in_progress', 'closed']).optional() }),
    async ({ college_id, status }, db) => { await needs(db, college_id, 'complaints'); return complaints.listComplaints(db, college_id, { status }) })
  tool('get_complaint', 'One complaint with its action taken reports.', z.object({ college_id: college, complaint_id: id('Complaint') }),
    async ({ college_id, complaint_id }, db) => {
      await needs(db, college_id, 'complaints')
      return (await complaints.getComplaint(db, complaint_id)) ?? Promise.reject(new Error('No such complaint, or you cannot see it'))
    })
  tool('post_atr', 'Post an action taken report on a complaint and set its status (hall warden; mess manager for mess complaints).',
    z.object({ college_id: college, complaint_id: id('Complaint'), body: z.string().min(1), status: z.enum(['open', 'in_progress', 'closed']) }),
    async ({ college_id, complaint_id, body, status }, db) => { await needs(db, college_id, 'complaints'); return { atr_id: await complaints.postAtr(db, complaint_id, body, status) } })
  tool('assign_complaint', 'Name the worker fixing a complaint (e.g. "Ramesh, electrician"); records it in the action history and marks the complaint in progress. Same people as post_atr.',
    z.object({ college_id: college, complaint_id: id('Complaint'), worker: z.string().min(1).max(80) }),
    async ({ college_id, complaint_id, worker }, db) => { await needs(db, college_id, 'complaints'); await complaints.assignComplaint(db, complaint_id, worker); return { ok: true } })

  // Staff, payroll, grants and statements. Preparing and approving payroll stay in the web app,
  // where the two sign-offs are seen by people.
  const fy = z.string().regex(/^\d{4}(-\d{2})?$/, "Use the financial year label, e.g. '2026-27'").describe("Financial year, e.g. '2026-27'")
  tool('list_staff', 'Hall staff with daily pay and leave days in a month.', z.object({ college_id: college, month }),
    async ({ college_id, month: m }, db) => { await needs(db, college_id, 'payroll'); return accounts.listStaff(db, college_id, `${m}-01`) })
  tool('payroll_preview', 'What each staff member would be paid for a month: daily pay × (days employed − leave days).', z.object({ college_id: college, month }),
    async ({ college_id, month: m }, db) => { await needs(db, college_id, 'payroll'); return accounts.payrollPreview(db, college_id, `${m}-01`) })
  tool('list_payrolls', 'Prepared payrolls and who prepared and approved each.', z.object({ college_id: college }),
    async ({ college_id }, db) => { await needs(db, college_id, 'payroll'); return accounts.listPayrolls(db, college_id) })
  tool('grant_summary', 'Grant received for a financial year, each hall’s share and what it has spent.', z.object({ college_id: college, fy }),
    async ({ college_id, fy: y }, db) => { await needs(db, college_id, 'grants'); return accounts.grantYear(db, college_id, y) })
  tool('list_expenses', 'Spending recorded for a financial year, newest first.', z.object({ college_id: college, fy, hall_id: id('Hall').optional() }),
    async ({ college_id, fy: y, hall_id }, db) => { await needs(db, college_id, 'grants'); return accounts.listExpenses(db, college_id, y, hall_id) })
  tool('record_expense', 'Record money a hall spent (hall warden, hall clerk or admin). Attach the bill in the web app.',
    z.object({ college_id: college, hall_id: id('Hall'), spent_on: date(), category: z.enum(['repair', 'newspaper', 'magazine', 'supplies', 'electricity', 'other']), amount: z.number().positive(), description: z.string().min(1) }),
    async ({ college_id, ...e }, db) => { await needs(db, college_id, 'grants'); return { expense_id: await accounts.recordExpense(db, e) } })
  tool('hall_statement', 'Statement of accounts for one hall and financial year: money in, money out and the balance.', z.object({ college_id: college, hall_id: id('Hall'), fy }),
    async ({ college_id, hall_id, fy: y }, db) => { await needs(db, college_id, 'reports'); return accounts.hallStatement(db, hall_id, y) })

  // Extras and the scorecard. Adding an extra stays at the counter, where the student is present.
  tool('list_extras', 'Extras and guest meals added to mess bills this month: a mess’s (mess staff) or your own (students).',
    z.object({ college_id: college, mess_id: id('Mess').optional(), month }),
    async ({ college_id, mess_id, month: m }, db) => { await needs(db, college_id, 'mess'); return meals.listExtras(db, college_id, { messId: mess_id, month: `${m}-01` }) })
  tool('caterer_scorecard', 'A mess’s month: average meal ratings, meals eaten against headcount, mess complaints and how fast they closed.',
    z.object({ college_id: college, mess_id: id('Mess'), month }),
    async ({ college_id, mess_id, month: m }, db) => { await needs(db, college_id, 'scorecard'); return meals.scorecard(db, mess_id, `${m}-01`) })

  // Hall life. Voting stays in the web app, so each ballot is cast by the student themself.
  tool('list_notices', 'Current notices and upcoming events for the whole college and your hall.', z.object({ college_id: college }),
    async ({ college_id }, db) => { await needs(db, college_id, 'hall_life'); return life.listNotices(db, college_id) })
  tool('post_notice', 'Post a notice or event (admin or controlling warden for the college; hall warden or clerk for their hall).',
    z.object({ college_id: college, hall_id: id('Hall').optional().describe('Leave out for the whole college'), title: z.string().min(1).max(120), body: z.string().optional(),
      event_at: z.string().datetime({ offset: true }).optional().describe('For an event: ISO time with offset, e.g. 2026-12-20T18:00:00+05:30'), place: z.string().optional() }),
    async ({ college_id, ...n }, db) => { await needs(db, college_id, 'hall_life'); return { notice_id: await life.postNotice(db, college_id, n) } })
  tool('list_lost_found', 'Lost and found posts still open, and those returned in the last two weeks.', z.object({ college_id: college }),
    async ({ college_id }, db) => { await needs(db, college_id, 'hall_life'); return life.listLostFound(db, college_id) })
  tool('post_lost_found', 'Post something lost or found.', z.object({ college_id: college, kind: z.enum(['lost', 'found']), title: z.string().min(1).max(120), place: z.string().optional(), details: z.string().optional() }),
    async ({ college_id, ...i }, db) => { await needs(db, college_id, 'hall_life'); return { item_id: await life.postLostFound(db, college_id, i) } })
  tool('list_elections', 'Hall council and mess committee elections, with whether you can vote.', z.object({ college_id: college }),
    async ({ college_id }, db) => { await needs(db, college_id, 'hall_life'); return life.listElections(db, college_id) })
  tool('get_election', 'One election: candidates by post, turnout, and the results once voting has closed.', z.object({ college_id: college, election_id: id('Election') }),
    async ({ college_id, election_id }, db) => {
      await needs(db, college_id, 'hall_life')
      return (await life.getElection(db, election_id)) ?? Promise.reject(new Error('No such election'))
    })

  return server
}

/** Every tool's name and description, for the agents page. Builds a server that is never connected. */
export function toolCatalog() {
  const catalog: { name: string; description: string }[] = []
  buildServer('', catalog)
  return catalog
}
