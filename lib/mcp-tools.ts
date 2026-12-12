// The tools an AI agent gets. Each runs as the person who connected the agent, through
// the same row-level security as the web app, and is logged in the audit log as "agent".
import { McpServer } from '@modelcontextprotocol/server'
import { z } from 'zod'
import { withUser } from './db'
import * as hall from './hall'
import * as money from './money'
import { isUuid } from './college'

const id = (what: string) => z.string().refine(isUuid, `${what} must be an id from another tool`).describe(`${what} id`)
const college = id('College')

export function buildServer(userId: string) {
  const server = new McpServer({ name: 'halldesk', version: '0.1.0' })
  const run = async (fn: (db: Parameters<Parameters<typeof withUser>[2]>[0]) => Promise<unknown>) => {
    try {
      const result = await withUser(userId, 'agent', fn)
      return { content: [{ type: 'text' as const, text: JSON.stringify(result ?? { ok: true }, null, 2) }] }
    } catch (e) {
      return { isError: true, content: [{ type: 'text' as const, text: hall.friendly(e).message }] }
    }
  }
  const tool = <S extends z.ZodObject>(name: string, description: string, inputSchema: S, fn: (args: z.infer<S>, db: Parameters<Parameters<typeof withUser>[2]>[0]) => Promise<unknown>) =>
    server.registerTool(name, { description, inputSchema }, ((args: z.infer<S>) => run((db) => fn(args, db))) as never)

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
  tool('vacate_room', "End a student's current allotment today.", z.object({ college_id: college, student_id: id('Student') }),
    async ({ student_id }, db) => { await hall.vacateRoom(db, student_id); return { ok: true } })
  tool('occupancy', 'Beds, occupied and vacant per hall and in total.', z.object({ college_id: college }),
    ({ college_id }, db) => hall.occupancy(db, college_id))
  tool('audit_log', 'Recent changes, newest first (college admins and the controlling warden).', z.object({ college_id: college, limit: z.number().int().min(1).max(500).optional() }),
    ({ college_id, limit }, db) => hall.auditLog(db, college_id, limit ?? 50))

  // Charges and payments. Finalising or reopening a bill, approving a payout and reversing a
  // payment are left out on purpose: those need a person to click in the web app.
  const month = z.string().regex(/^\d{4}-\d{2}$/, 'Use YYYY-MM').describe('Month as YYYY-MM')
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
      received_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('YYYY-MM-DD, default today'),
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

  return server
}
