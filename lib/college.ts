import { cache } from 'react'
import { notFound } from 'next/navigation'
import { withUser } from './db'
import { getCollege, myRoles, type Role } from './hall'
import { requireUser } from './session'

/** The signed-in person's view of one college; 404 when they are not a member. Cached per request. */
export const loadCollege = cache(async (collegeId: string) => {
  const user = await requireUser()
  if (!/^[0-9a-f-]{36}$/i.test(collegeId)) notFound()
  const { college, roles } = await withUser(user.id, 'web', async (db) => ({
    college: await getCollege(db, collegeId),
    roles: await myRoles(db, collegeId),
  }))
  if (!college || !roles.length) notFound()
  const has = (...r: Role[]) => roles.some((m) => r.includes(m.role))
  return {
    user, college, roles, has,
    isStaff: has('admin', 'controlling_warden', 'hall_warden', 'hall_clerk'),
    canAdmit: has('admin', 'hall_clerk'),
    /** Halls this person staffs; empty for college-wide roles. */
    hallIds: roles.filter((m) => m.hall_id).map((m) => m.hall_id!),
    /** Messes this person manages. */
    messIds: roles.filter((m) => m.mess_id).map((m) => m.mess_id!),
    /** Whether the admin switched this module on. */
    on: (key: string) => college.modules.includes(key),
  }
})

/** Runs a database function as the signed-in person. */
export async function asMe<T>(fn: Parameters<typeof withUser<T>>[2]) {
  const user = await requireUser()
  return withUser(user.id, 'web', fn)
}

export const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)
