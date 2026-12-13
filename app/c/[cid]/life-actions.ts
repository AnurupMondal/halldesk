'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import type { FormState } from '@/components/form'
import { asMe, loadCollege } from '@/lib/college'
import * as hall from '@/lib/hall'
import * as life from '@/lib/life'
import * as facilities from '@/lib/facilities'
import * as parcels from '@/lib/parcels'

const text = (d: FormData, k: string) => String(d.get(k) ?? '').trim()
// A datetime-local field has no zone; every college is in India.
const ist = (v: string) => (v ? `${v}:00+05:30` : '')

async function attempt(cid: string, fn: () => Promise<FormState>): Promise<FormState> {
  try {
    const result = await fn()
    revalidatePath(`/c/${cid}/life`, 'layout')
    return result
  } catch (e) {
    return { error: hall.friendly(e).message }
  }
}

export const postNoticeAction = async (cid: string, _: FormState, d: FormData) => attempt(cid, async () => {
  const where = text(d, 'hall_id')
  await asMe((db) => life.postNotice(db, cid, { hall_id: where === 'all' ? null : where, title: text(d, 'title'), body: text(d, 'body'),
    event_at: ist(text(d, 'event_at')) || null, place: text(d, 'place'), pinned: d.get('pinned') === 'on', expires_on: text(d, 'expires_on') || null, needs_ack: d.get('needs_ack') === 'on' }))
  return { ok: 'Posted.' }
})
export const ackNoticeAction = async (cid: string, id: string) => attempt(cid, async () => {
  await hallLifeOn(cid)
  await asMe((db) => life.ackNotice(db, id)); return { ok: 'Thank you. The hall office can see you have read it.' }
})
export const removeNoticeAction = async (cid: string, id: string) => attempt(cid, async () => {
  await asMe((db) => life.removeNotice(db, id)); return { ok: 'Taken down.' }
})

export const postLostAction = async (cid: string, _: FormState, d: FormData) => attempt(cid, async () => {
  const photo = d.get('photo')
  let buf: Buffer | undefined, type: string | undefined
  if (photo instanceof File && photo.size) {
    if (photo.size > 2 * 1024 * 1024) return { error: 'The photo must be 2 MB or smaller' }
    buf = Buffer.from(await photo.arrayBuffer()); type = photo.type
  }
  await asMe((db) => life.postLostFound(db, cid, { kind: text(d, 'kind'), title: text(d, 'title'), details: text(d, 'details'), place: text(d, 'place'), photo: buf, photo_type: type }))
  return { ok: 'Posted.' }
})
export const resolveLostAction = async (cid: string, id: string) => attempt(cid, async () => {
  await asMe((db) => life.resolveLostFound(db, id)); return { ok: 'Marked returned.' }
})

export const logVisitAction = async (cid: string, _: FormState, d: FormData) => attempt(cid, async () => {
  await asMe((db) => life.logVisit(db, cid, { hall_id: text(d, 'hall_id'), name: text(d, 'name'), phone: text(d, 'phone'), student_id: ['', 'none'].includes(text(d, 'student_id')) ? null : text(d, 'student_id'), purpose: text(d, 'purpose') }))
  return { ok: `${text(d, 'name')} signed in.` }
})
export const signOutVisitAction = async (cid: string, id: string) => attempt(cid, async () => {
  await asMe((db) => life.signOutVisit(db, id)); return { ok: 'Signed out.' }
})

export const expectVisitorAction = async (cid: string, _: FormState, d: FormData) => attempt(cid, async () => {
  if (!text(d, 'name') || !text(d, 'on')) return { error: 'Give their name and the day' }
  await asMe((db) => life.expectVisitor(db, cid, { name: text(d, 'name'), phone: text(d, 'phone'), on: text(d, 'on'), note: text(d, 'note') }))
  return { ok: 'The gate will expect them.' }
})
export const cancelExpectedAction = async (cid: string, id: string) => attempt(cid, async () => {
  await asMe((db) => life.cancelExpected(db, id)); return { ok: 'Cancelled.' }
})
export const arriveExpectedAction = async (cid: string, id: string) => attempt(cid, async () => {
  await asMe((db) => life.arriveExpected(db, id)); return { ok: 'Signed in.' }
})

export async function createElectionAction(cid: string, _: FormState, d: FormData): Promise<FormState> {
  let id: string
  try {
    const scope = text(d, 'scope')
    id = await asMe((db) => life.createElection(db, cid, {
      hall_id: scope.startsWith('hall:') ? scope.slice(5) : null, mess_id: scope.startsWith('mess:') ? scope.slice(5) : null,
      title: text(d, 'title'), opens_at: ist(text(d, 'opens_at')), closes_at: ist(text(d, 'closes_at')),
    }))
  } catch (e) {
    return { error: hall.friendly(e).message }
  }
  revalidatePath(`/c/${cid}/life`, 'layout')
  redirect(`/c/${cid}/life/elections/${id}`)
}
export const addCandidateAction = async (cid: string, electionId: string, _: FormState, d: FormData) => attempt(cid, async () => {
  await asMe((db) => life.addCandidate(db, electionId, text(d, 'post'), text(d, 'student_id'), text(d, 'statement')))
  return { ok: 'Candidate added.' }
})
export const voteAction = async (cid: string, candidateId: string) => attempt(cid, async () => {
  await asMe((db) => life.castVote(db, candidateId)); return { ok: 'Vote cast. Nobody can see whom you voted for.' }
})

// Guest rooms ---------------------------------------------------------------------------------

// The database guards new rows; decisions on existing ones are checked here, as the agent tools do.
async function hallLifeOn(cid: string) {
  if (!(await loadCollege(cid)).on('hall_life')) throw Object.assign(new Error('The hall life module is switched off for this college'), { code: '42501' })
}

export async function addGuestRoomAction(cid: string, _: FormState, d: FormData) {
  return attempt(cid, async () => {
    const rate = Number(text(d, 'rate'))
    if (!text(d, 'hall') || !text(d, 'name')) return { error: 'Choose the hall and name the room' }
    if (!Number.isFinite(rate) || rate < 0) return { error: 'Enter the nightly rate in rupees' }
    await asMe((db) => life.addGuestRoom(db, cid, text(d, 'hall'), text(d, 'name'), rate))
    return { ok: 'Guest room added.' }
  })
}

export async function requestGuestRoomAction(cid: string, _: FormState, d: FormData) {
  return attempt(cid, async () => {
    const b = { room: text(d, 'room'), guest: text(d, 'guest'), relation: text(d, 'relation'), phone: text(d, 'phone'), from: text(d, 'from'), to: text(d, 'to') }
    if (!b.room || !b.guest || !b.relation || !b.from || !b.to) return { error: 'Fill in the room, guest, relation and dates' }
    if (b.to <= b.from) return { error: 'The day they leave must be after the day they arrive' }
    await asMe((db) => life.requestGuestRoom(db, b))
    return { ok: 'Sent to the hall office.' }
  })
}

export async function decideGuestAction(cid: string, id: string, confirm: boolean, _: FormState, d: FormData) {
  return attempt(cid, async () => {
    await hallLifeOn(cid)
    await asMe((db) => life.decideGuestBooking(db, id, confirm, text(d, 'note')))
    return { ok: confirm ? 'Confirmed.' : 'Declined.' }
  })
}

export async function cancelGuestAction(cid: string, id: string) {
  return attempt(cid, async () => {
    await hallLifeOn(cid)
    await asMe((db) => life.cancelGuestBooking(db, id))
    return { ok: 'Cancelled.' }
  })
}

export async function guestPaidAction(cid: string, id: string, _: FormState, d: FormData) {
  return attempt(cid, async () => {
    await hallLifeOn(cid)
    await asMe((db) => life.markGuestPaid(db, id, text(d, 'ref')))
    return { ok: 'Marked paid.' }
  })
}

const facilityGuard = async (cid: string) => { if (!(await loadCollege(cid)).on('hall_life')) throw new Error('Hall life is switched off for this college') }
export const addFacilityAction = async (cid: string, _: FormState, d: FormData) => attempt(cid, async () => {
  await facilityGuard(cid)
  const slot = Number(text(d, 'slot_minutes') || 60)
  if (!text(d, 'hall') || !text(d, 'name') || !text(d, 'opens') || !text(d, 'closes')) return { error: 'Choose the hall, name it and give its hours' }
  await asMe((db) => facilities.addFacility(db, text(d, 'hall'), text(d, 'name'), text(d, 'opens'), text(d, 'closes'), slot))
  return { ok: 'Added. Residents can book it now.' }
})
export const closeFacilityAction = async (cid: string, id: string) => attempt(cid, async () => {
  await facilityGuard(cid)
  await asMe((db) => facilities.closeFacility(db, id))
  return { ok: 'Closed; its upcoming bookings are cancelled.' }
})
export const bookFacilityAction = async (cid: string, id: string, day: string, starts: string) => attempt(cid, async () => {
  await facilityGuard(cid)
  await asMe((db) => facilities.bookFacility(db, id, day, starts))
  return { ok: `Booked for ${starts}.` }
})
export const cancelFacilityBookingAction = async (cid: string, id: string) => attempt(cid, async () => {
  await facilityGuard(cid)
  await asMe((db) => facilities.cancelBooking(db, id))
  return { ok: 'Cancelled.' }
})
export const logParcelAction = async (cid: string, _: FormState, d: FormData) => attempt(cid, async () => {
  await facilityGuard(cid)
  if (!text(d, 'student_id')) return { error: 'Choose whose parcel it is' }
  await asMe((db) => parcels.logParcel(db, text(d, 'student_id'), text(d, 'carrier'), text(d, 'note')))
  return { ok: 'Logged. The student sees it waiting.' }
})
export const handOverParcelAction = async (cid: string, id: string) => attempt(cid, async () => {
  await facilityGuard(cid)
  await asMe((db) => parcels.handOverParcel(db, id))
  return { ok: 'Handed over.' }
})
