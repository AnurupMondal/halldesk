import { asMe, isUuid, loadCollege } from '@/lib/college'
import { csvResponse } from '@/lib/csv'
import { exportStudents } from '@/lib/hall'

// Every student the caller can see, in the import's columns (plus account and admission date).
export async function GET(_: Request, ctx: RouteContext<'/c/[cid]/students/csv'>) {
  const { cid } = await ctx.params
  if (!isUuid(cid) || !(await loadCollege(cid)).isStaff) return new Response('Not found', { status: 404 })
  const rows = await asMe((db) => exportStudents(db, cid))
  return csvResponse('students.csv', [
    ['name', 'email', 'contact_number', 'permanent_address', 'parent_email', 'admission_note_ref', 'hall', 'room', 'account', 'admitted_on'],
    ...rows.map((s) => [s.name, s.email, s.contact_number, s.permanent_address, s.parent_email, s.admission_note_ref, s.hall, s.room, s.has_account ? 'joined' : 'not joined', s.admitted_on]),
  ])
}
