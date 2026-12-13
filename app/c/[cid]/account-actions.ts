'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import type { FormState } from '@/components/form'
import { asMe, loadCollege } from '@/lib/college'
import * as hall from '@/lib/hall'
import * as accounts from '@/lib/accounts'
import * as roster from '@/lib/roster'

const text = (d: FormData, k: string) => String(d.get(k) ?? '').trim()
const amount = (d: FormData, k: string) => { const v = text(d, k).replace(/[₹,\s]/g, ''); return v === '' ? NaN : Number(v) }

async function attempt(cid: string, fn: () => Promise<FormState>): Promise<FormState> {
  try {
    const result = await fn()
    revalidatePath(`/c/${cid}`, 'layout')
    return result
  } catch (e) {
    return { error: hall.friendly(e).message }
  }
}

// Staff
export const addStaffAction = async (cid: string, _: FormState, d: FormData) => attempt(cid, async () => {
  await asMe((db) => accounts.addStaff(db, cid, { hall_id: text(d, 'hall_id'), name: text(d, 'name'), job: text(d, 'job'), daily_pay: amount(d, 'daily_pay'), joined_on: text(d, 'joined_on') }))
  return { ok: `${text(d, 'name')} added.` }
})
export const updateStaffAction = async (cid: string, id: string, _: FormState, d: FormData) => attempt(cid, async () => {
  await asMe((db) => accounts.updateStaff(db, id, { job: text(d, 'job'), daily_pay: amount(d, 'daily_pay'), left_on: text(d, 'left_on') }))
  return { ok: 'Saved.' }
})
export const staffLeaveAction = async (cid: string, id: string, onLeave: boolean, _: FormState, d: FormData) => attempt(cid, async () => {
  const day = text(d, 'day')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return { error: 'Pick the day' }
  await asMe((db) => accounts.setStaffLeave(db, cid, id, day, onLeave))
  return { ok: onLeave ? 'Leave marked.' : 'Leave removed.' }
})

// Payroll
export async function preparePayrollAction(cid: string, month: string): Promise<FormState> {
  let id: string
  try { id = await asMe((db) => accounts.preparePayroll(db, cid, month)) } catch (e) { return { error: hall.friendly(e).message } }
  revalidatePath(`/c/${cid}`, 'layout')
  redirect(`/c/${cid}/payroll/${id}`)
}
export const approvePayrollAction = async (cid: string, id: string) => attempt(cid, async () => {
  await asMe((db) => accounts.approvePayroll(db, id)); return { ok: 'Approved. Salary cheques can be printed now.' }
})
export const discardPayrollAction = async (cid: string, id: string, _: FormState, d: FormData) => attempt(cid, async () => {
  await asMe((db) => accounts.discardPayroll(db, id, text(d, 'reason'))); return { ok: 'Discarded. Correct the leave days and prepare it again.' }
})

// Grants and expenses
export const recordGrantAction = async (cid: string, _: FormState, d: FormData) => attempt(cid, async () => {
  await asMe((db) => accounts.recordGrant(db, cid, amount(d, 'amount'), text(d, 'received_on'), text(d, 'note')))
  return { ok: 'Grant recorded.' }
})
export const setSharesAction = async (cid: string, fy: string, hallIds: string[], _: FormState, d: FormData) => attempt(cid, async () => {
  // Lower shares first so moving money between halls never trips the total check halfway.
  const wanted = hallIds.map((h) => ({ h, v: amount(d, `share_${h}`) })).filter((x) => !Number.isNaN(x.v))
  const current = new Map((await asMe((db) => accounts.grantYear(db, cid, fy))).halls.map((h) => [h.id, h.share]))
  wanted.sort((a, b) => (a.v - (current.get(a.h) ?? 0)) - (b.v - (current.get(b.h) ?? 0)))
  await asMe(async (db) => { for (const { h, v } of wanted) await accounts.setShare(db, cid, fy, h, v) })
  return { ok: 'Shares saved.' }
})
export const recordExpenseAction = async (cid: string, _: FormState, d: FormData) => attempt(cid, async () => {
  const photo = d.get('bill')
  let bill: Buffer | undefined, bill_type: string | undefined
  if (photo instanceof File && photo.size) {
    if (!['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(photo.type)) return { error: 'The bill must be a photo or a PDF' }
    if (photo.size > 2 * 1024 * 1024) return { error: 'The bill must be 2 MB or smaller' }
    bill = Buffer.from(await photo.arrayBuffer()); bill_type = photo.type
  }
  await asMe((db) => accounts.recordExpense(db, { hall_id: text(d, 'hall_id'), spent_on: text(d, 'spent_on'), category: text(d, 'category'), amount: amount(d, 'amount'), description: text(d, 'description'), bill, bill_type }))
  return { ok: 'Expense recorded.' }
})
export const reverseExpenseAction = async (cid: string, id: string, _: FormState, d: FormData) => attempt(cid, async () => {
  await asMe((db) => accounts.reverseExpense(db, id, text(d, 'reason'))); return { ok: 'Reversed.' }
})

export async function setRosterAction(cid: string, week: string, _: FormState, d: FormData) {
  return attempt(cid, async () => {
    if (!(await loadCollege(cid)).on('payroll')) return { error: 'The payroll module is switched off for this college' }
    // Fields are named shift:<staff id>:<date>; one save covers the whole week.
    const rows = [...d.keys()].filter((k) => k.startsWith('shift:')).map((k) => { const [, staff, date] = k.split(':'); return { staff, date, shift: text(d, k) } })
    if (!rows.length) return { error: 'Nothing to save' }
    await asMe((db) => roster.setRoster(db, week, rows))
    return { ok: 'Roster saved.' }
  })
}
