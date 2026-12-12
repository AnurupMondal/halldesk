// The tools an AI agent gets. Each runs as the person who connected the agent, through
// the same row-level security as the web app, and is logged in the audit log as "agent".
import { McpServer } from '@modelcontextprotocol/server'
import { z } from 'zod'
import { withUser } from './db'
import * as hall from './hall'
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

  return server
}
