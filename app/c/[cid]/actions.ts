'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import type { FormState } from '@/components/form'
import { asMe } from '@/lib/college'
import { parseCsv } from '@/lib/csv'
import * as hall from '@/lib/hall'
import { markUpdatesRead } from '@/lib/updates'
import { makeParentLink, revokeParentLink } from '@/lib/parent'
import { decideApplication, setApplications } from '@/lib/applications'
import * as upkeep from '@/lib/upkeep'
import { today } from '@/lib/money'
import { MODULES } from '@/lib/modules'

const origin = process.env.BETTER_AUTH_URL ?? 'http://localhost:3000'
const inviteLink = (token: string) => `${origin}/invite/${token}`
const text = (d: FormData, k: string) => String(d.get(k) ?? '').trim()
const money = (d: FormData, k: string) => {
  const n = Number(text(d, k) || 0)
  if (!Number.isFinite(n) || n < 0) throw new Error('Amounts must be zero or more')
  return n
}

/** Runs a change as the signed-in person and turns any failure into a message on the form. */
async function attempt(cid: string, fn: () => Promise<FormState>): Promise<FormState> {
  try {
    const result = await fn()
    revalidatePath(`/c/${cid}`, 'layout')
    return result
  } catch (e) {
    return { error: hall.friendly(e).message }
  }
}

// Settings ----------------------------------------------------------------

export async function saveModules(cid: string, _: FormState, d: FormData) {
  return attempt(cid, async () => {
    const chosen = MODULES.filter((m) => d.get(`m_${m.key}`)).map((m) => m.key)
    await asMe((db) => hall.updateCollege(db, cid, { name: text(d, 'name') || undefined, modules: chosen }))
    return { ok: 'Saved.' }
  })
}

export async function finishSetup(cid: string) {
  await asMe((db) => hall.updateCollege(db, cid, { setup_done: true }))
  revalidatePath(`/c/${cid}`, 'layout')
  redirect(`/c/${cid}`)
}

export async function saveHallAction(cid: string, hallId: string | undefined, _: FormState, d: FormData) {
  return attempt(cid, async () => {
    const name = text(d, 'name')
    if (!name) return { error: 'Give the hall a name' }
    await asMe((db) => hall.saveHall(db, cid, {
      name, rent_single: money(d, 'rent_single'), rent_twin: money(d, 'rent_twin'), amenity_charge: money(d, 'amenity_charge'),
      mess_id: d.has('mess') ? (text(d, 'mess') === 'none' ? '' : text(d, 'mess')) : undefined,
    }, hallId))
    return { ok: hallId ? 'Hall saved.' : `${name} added.` }
  })
}

export async function addRoomsAction(cid: string, _: FormState, d: FormData) {
  return attempt(cid, async () => {
    const type = text(d, 'type') === 'single' ? 'single' : 'twin'
    if (!text(d, 'hall')) return { error: 'Choose a hall' }
    const n = await asMe((db) => hall.addRooms(db, cid, text(d, 'hall'), text(d, 'range'), type))
    return { ok: n ? `${n} room${n === 1 ? '' : 's'} added.` : 'Those rooms already exist.' }
  })
}

/** CSV columns: hall, room, type (single or twin). Halls must exist. */
export async function importRoomsAction(cid: string, _: FormState, d: FormData) {
  return attempt(cid, async () => {
    const file = d.get('file')
    if (!(file instanceof File) || !file.size) return { error: 'Choose a CSV file' }
    const rows = parseCsv(await file.text())
    return asMe(async (db) => {
      const halls = new Map((await hall.listHalls(db, cid)).map((h) => [h.name.toLowerCase(), h.id]))
      let added = 0
      for (const [i, r] of rows.entries()) {
        const hallId = halls.get((r.hall ?? '').toLowerCase())
        if (!hallId) throw new Error(`Row ${i + 2}: no hall called "${r.hall}". Add it first.`)
        if (!['single', 'twin'].includes(r.type)) throw new Error(`Row ${i + 2}: type must be single or twin`)
        added += await hall.addRooms(db, cid, hallId, r.room, r.type as 'single' | 'twin')
      }
      return { ok: `${added} rooms added from ${rows.length} rows.` }
    })
  })
}

export async function inviteAction(cid: string, _: FormState, d: FormData) {
  return attempt(cid, async () => {
    const role = text(d, 'role') as hall.Role
    if (!hall.ROLES.includes(role) || role === 'student') return { error: 'Choose a role' }
    const needsHall = hall.HALL_ROLES.includes(role)
    if (needsHall && !text(d, 'hall')) return { error: 'A hall warden or clerk needs a hall' }
    if (role === 'mess_manager' && !text(d, 'mess')) return { error: 'A mess manager needs a mess' }
    const token = await asMe((db) => hall.createInvite(db, cid, text(d, 'email'), role, {
      hallId: needsHall ? text(d, 'hall') : undefined, messId: role === 'mess_manager' ? text(d, 'mess') : undefined,
    }))
    // shortcut: no email provider yet, so the admin sends the link themself. Add one with the email module.
    return { ok: 'Invite created. Send this link:', link: inviteLink(token) }
  })
}

export async function removeMemberAction(cid: string, membershipId: string) {
  return attempt(cid, async () => {
    await asMe((db) => hall.removeMember(db, cid, membershipId))
    return { ok: 'Removed.' }
  })
}

// Students ----------------------------------------------------------------

const MAX_PHOTO = 2 * 1024 * 1024

export async function admitAction(cid: string, _: FormState, d: FormData) {
  let id = ''
  const result = await attempt(cid, async () => {
    const photo = d.get('photo')
    let buf: Buffer | undefined
    let type: string | undefined
    if (photo instanceof File && photo.size) {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(photo.type)) return { error: 'The photo must be a JPEG, PNG or WebP image' }
      // shortcut: photos live in Postgres, capped at 2 MB. Move to object storage if they grow.
      if (photo.size > MAX_PHOTO) return { error: 'The photo must be 2 MB or smaller' }
      buf = Buffer.from(await photo.arrayBuffer())
      type = photo.type
    }
    ;({ id } = await asMe(async (db) => {
      const s = await hall.admitStudent(db, cid, {
        name: text(d, 'name'), email: text(d, 'email'), contact_number: text(d, 'contact_number'),
        permanent_address: text(d, 'permanent_address'), parent_email: text(d, 'parent_email'),
        admission_note_ref: text(d, 'admission_note_ref'), photo: buf, photo_type: type,
      })
      if (text(d, 'room')) await hall.allotRoom(db, s.id, text(d, 'room'))
      return s
    }))
    return undefined
  })
  if (result?.error) return result
  redirect(`/c/${cid}/students/${id}`)
}

/** CSV columns: name, email, contact_number, permanent_address, parent_email, admission_note_ref, hall, room. */
export async function importStudentsAction(cid: string, _: FormState, d: FormData) {
  return attempt(cid, async () => {
    const file = d.get('file')
    if (!(file instanceof File) || !file.size) return { error: 'Choose a CSV file' }
    const rows = parseCsv(await file.text())
    return asMe(async (db) => {
      const rooms = new Map((await hall.listRooms(db, cid)).map((r) => [`${r.hall}/${r.number}`.toLowerCase(), r.id]))
      for (const [i, r] of rows.entries()) {
        if (!r.name || !r.email) throw new Error(`Row ${i + 2}: name and email are required`)
        const s = await hall.admitStudent(db, cid, { ...r, name: r.name, email: r.email }).catch((e) => { throw new Error(`Row ${i + 2}: ${hall.friendly(e).message}`) })
        if (r.hall && r.room) {
          const roomId = rooms.get(`${r.hall}/${r.room}`.toLowerCase())
          if (!roomId) throw new Error(`Row ${i + 2}: no room ${r.room} in ${r.hall}`)
          await hall.allotRoom(db, s.id, roomId).catch((e) => { throw new Error(`Row ${i + 2}: ${e.message}`) })
        }
      }
      return { ok: `${rows.length} students admitted. Each has an invite on their page.` }
    })
  })
}

export async function allotAction(cid: string, studentId: string, _: FormState, d: FormData) {
  return attempt(cid, async () => {
    if (!text(d, 'room')) return { error: 'Choose a room' }
    await asMe((db) => hall.allotRoom(db, studentId, text(d, 'room')))
    return { ok: 'Room allotted.' }
  })
}

export async function vacateAction(cid: string, studentId: string, _?: FormState, d?: FormData) {
  return attempt(cid, async () => {
    await asMe((db) => hall.vacateRoom(db, studentId, d ? text(d, 'out_note') : ''))
    return { ok: 'Room vacated.' }
  })
}

export async function requestRoomAction(cid: string, _: FormState, d: FormData) {
  return attempt(cid, async () => {
    if (!text(d, 'wants')) return { error: 'Say what you would like instead' }
    if (!text(d, 'reason')) return { error: 'Give a reason' }
    await asMe((db) => hall.requestRoomChange(db, cid, text(d, 'wants'), text(d, 'reason')))
    return { ok: 'Sent to the warden.' }
  })
}

export async function decideRoomAction(cid: string, id: string, approve: boolean, _: FormState, d: FormData) {
  return attempt(cid, async () => {
    await asMe((db) => hall.decideRoomRequest(db, id, approve, text(d, 'note')))
    return { ok: approve ? 'Approved. The hall office can now move them.' : 'Declined.' }
  })
}

export async function withdrawRoomAction(cid: string, id: string) {
  return attempt(cid, async () => {
    await asMe((db) => hall.withdrawRoomRequest(db, id))
    return { ok: 'Withdrawn.' }
  })
}

export async function markUpdatesReadAction(cid: string) {
  return attempt(cid, async () => {
    await asMe((db) => markUpdatesRead(db, cid))
    return { ok: 'All read.' }
  })
}

export async function updateStudentAction(cid: string, sid: string, _: FormState, d: FormData) {
  return attempt(cid, async () => {
    if (!text(d, 'name')) return { error: 'Give the student’s name' }
    const parent = text(d, 'parent_email')
    if (parent && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(parent)) return { error: 'That parent email does not look right' }
    await asMe((db) => hall.updateStudent(db, cid, sid, {
      name: text(d, 'name'), contact_number: text(d, 'contact_number'), permanent_address: text(d, 'permanent_address'),
      parent_email: parent, admission_note_ref: text(d, 'admission_note_ref'),
      blood_group: text(d, 'blood_group'), emergency_contact: text(d, 'emergency_contact'),
    }))
    return { ok: 'Saved.' }
  })
}

export async function updateMyContactAction(cid: string, _: FormState, d: FormData) {
  return attempt(cid, async () => {
    await asMe((db) => hall.updateMyContact(db, cid, text(d, 'contact_number'), text(d, 'permanent_address')))
    return { ok: 'Saved.' }
  })
}

export async function allotManyAction(cid: string, _: FormState, d: FormData) {
  return attempt(cid, async () => {
    const pairs = [...d.keys()].filter((k) => k.startsWith('allot_')).map((k) => ({ sid: k.slice(6), room: text(d, `room_${k.slice(6)}`) }))
    if (!pairs.length) return { error: 'Tick at least one student' }
    // The form may be stale: anyone given a room since it was opened is left where they are.
    const skipped = await asMe(async (db) => {
      const housed: string[] = []
      for (const p of pairs) {  // all or none: one transaction
        const { rows } = await db.query(`select s.name from students s join allotments a on a.student_id = s.id and a.end_date is null where s.id = $1`, [p.sid])
        if (rows[0]) housed.push(rows[0].name)
        else await hall.allotRoom(db, p.sid, p.room)
      }
      return housed
    })
    const done = pairs.length - skipped.length
    return { ok: `Allotted ${done} ${done === 1 ? 'student' : 'students'}.${skipped.length ? ` Left alone, as they already have a room: ${skipped.join(', ')}.` : ''}` }
  })
}

export async function vacateManyAction(cid: string, _: FormState, d: FormData) {
  return attempt(cid, async () => {
    const ids = [...d.keys()].filter((k) => k.startsWith('vacate_')).map((k) => k.slice(7))
    if (!ids.length) return { error: 'Tick at least one student' }
    await asMe(async (db) => { for (const id of ids) await hall.vacateRoom(db, id) })  // all or none: one transaction
    return { ok: `Vacated ${ids.length} ${ids.length === 1 ? 'room' : 'rooms'}.` }
  })
}

export async function eraseStudentAction(cid: string, sid: string, _: FormState, d: FormData) {
  return attempt(cid, async () => {
    const s = await asMe((db) => hall.getStudent(db, cid, sid))
    if (!s || text(d, 'confirm') !== s.name) return { error: `Type the name exactly as shown to confirm` }
    await asMe((db) => hall.eraseStudent(db, sid))
    return { ok: 'Personal details erased.' }
  })
}

export async function makeParentLinkAction(cid: string, sid: string) {
  return attempt(cid, async () => {
    await asMe((db) => makeParentLink(db, sid))
    return { ok: 'Link ready. It works for 30 days.' }
  })
}

export async function revokeParentLinkAction(cid: string, sid: string) {
  return attempt(cid, async () => {
    await asMe((db) => revokeParentLink(db, sid))
    return { ok: 'Link withdrawn.' }
  })
}

export async function roomOutAction(cid: string, _: FormState, d: FormData) {
  return attempt(cid, async () => {
    if (!text(d, 'room') || !text(d, 'reason')) return { error: 'Choose the room and say why' }
    await asMe((db) => hall.setRoomService(db, text(d, 'room'), text(d, 'reason')))
    return { ok: 'Taken out of service. It will not be allotted until it is back.' }
  })
}

export async function roomBackAction(cid: string, roomId: string) {
  return attempt(cid, async () => {
    await asMe((db) => hall.setRoomService(db, roomId, null))
    return { ok: 'Back in service.' }
  })
}

export async function addRoomItemAction(cid: string, roomId: string, _: FormState, d: FormData) {
  return attempt(cid, async () => {
    const qty = Number(text(d, 'qty') || 1)
    if (!Number.isInteger(qty) || qty < 1 || qty > 50) return { error: 'Quantity is a whole number from 1 to 50' }
    await asMe((db) => hall.addRoomItem(db, roomId, text(d, 'item'), qty, text(d, 'note')))
    return { ok: 'Added.' }
  })
}

export async function removeRoomItemAction(cid: string, id: string) {
  return attempt(cid, async () => {
    await asMe((db) => hall.removeRoomItem(db, id))
    return { ok: 'Removed.' }
  })
}

export async function inspectRoomAction(cid: string, roomId: string, _: FormState, d: FormData) {
  return attempt(cid, async () => {
    const score = Number(text(d, 'score'))
    if (!Number.isInteger(score) || score < 1 || score > 5) return { error: 'Choose a score from 1 to 5' }
    await asMe((db) => hall.inspectRoom(db, roomId, score, text(d, 'note')))
    return { ok: 'Inspection recorded.' }
  })
}

export async function addUpkeepAction(cid: string, _: FormState, d: FormData) {
  return attempt(cid, async () => {
    const every = Number(text(d, 'every_days'))
    if (!text(d, 'hall') || !text(d, 'name') || !Number.isInteger(every) || every < 1 || every > 730) return { error: 'Choose the hall, name the job and say how often (1 to 730 days)' }
    await asMe((db) => upkeep.addUpkeep(db, text(d, 'hall'), text(d, 'name'), every, text(d, 'last_done') || null))
    return { ok: 'Added.' }
  })
}

export async function logUpkeepAction(cid: string, taskId: string, _: FormState, d: FormData) {
  return attempt(cid, async () => {
    await asMe((db) => upkeep.logUpkeep(db, taskId, text(d, 'done_on') || today(), text(d, 'note')))
    return { ok: 'Recorded as done.' }
  })
}

export async function removeUpkeepAction(cid: string, taskId: string) {
  return attempt(cid, async () => {
    await asMe((db) => upkeep.removeUpkeep(db, taskId))
    return { ok: 'Removed.' }
  })
}

export async function setApplicationsAction(cid: string, open: boolean) {
  return attempt(cid, async () => {
    await asMe((db) => setApplications(db, cid, open))
    return { ok: open ? 'Applications are open. Share the link.' : 'Applications are closed. The old link no longer works.' }
  })
}

export async function decideApplicationAction(cid: string, id: string, admit: boolean, _: FormState, d: FormData) {
  return attempt(cid, async () => {
    await asMe((db) => decideApplication(db, id, admit, text(d, 'note')))
    return { ok: admit ? 'Admitted. They can sign in now; allot them a room.' : 'Declined. They see your reason.' }
  })
}
