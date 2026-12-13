'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import type { FormState } from '@/components/form'
import { asMe } from '@/lib/college'
import * as hall from '@/lib/hall'
import * as money from '@/lib/money'

const text = (d: FormData, k: string) => String(d.get(k) ?? '').trim()

async function attempt(cid: string, fn: () => Promise<FormState>): Promise<FormState> {
  try {
    const result = await fn()
    revalidatePath(`/c/${cid}`, 'layout')
    return result
  } catch (e) {
    return { error: hall.friendly(e).message }
  }
}

export async function saveMessAction(cid: string, messId: string | undefined, _: FormState, d: FormData) {
  return attempt(cid, async () => {
    const name = text(d, 'name')
    const rate = Number(text(d, 'monthly_rate') || 0)
    if (!name) return { error: 'Give the mess a name' }
    if (!Number.isFinite(rate) || rate < 0) return { error: 'The monthly rate must be zero or more' }
    // Per-meal rates are on the form only when the college bills per meal; otherwise keep what is stored.
    let meal_rates: Record<string, number> | undefined
    if (d.has('rate_breakfast')) {
      meal_rates = {}
      for (const m of ['breakfast', 'lunch', 'snacks', 'dinner']) {
        const v = text(d, `rate_${m}`)
        if (!v) continue
        const n = Number(v)
        if (!Number.isFinite(n) || n < 0) return { error: `The ${m} rate must be zero or more` }
        meal_rates[m] = n
      }
    }
    await asMe((db) => money.saveMess(db, cid, { name, monthly_rate: rate, payee_name: text(d, 'payee_name'), meal_rates }, messId))
    return { ok: messId ? 'Mess saved.' : `${name} added.` }
  })
}

export async function saveChequeLayoutAction(cid: string, _: FormState, d: FormData) {
  return attempt(cid, async () => {
    const x = Math.round(Number(text(d, 'x') || 0)), y = Math.round(Number(text(d, 'y') || 0))
    if (Math.abs(x) > 50 || Math.abs(y) > 50) return { error: 'Keep each offset within 50 mm' }
    await asMe((db) => hall.updateCollege(db, cid, { cheque_offset_x_mm: x, cheque_offset_y_mm: y }))
    return { ok: 'Saved. Print a test cheque on plain paper to check.' }
  })
}

// Bill runs and mess bills ---------------------------------------------------------

export async function finaliseBillAction(cid: string, hallId: string, month: string) {
  return attempt(cid, async () => {
    await asMe((db) => money.finaliseBillRun(db, hallId, month))
    return { ok: `Bill for ${money.monthName(month)} posted to every student’s dues.` }
  })
}

export async function reopenBillAction(cid: string, runId: string, _: FormState, d: FormData) {
  return attempt(cid, async () => {
    await asMe((db) => money.reopenBillRun(db, runId, text(d, 'reason')))
    return { ok: 'Reopened. Its charges are reversed; run the bill again when ready.' }
  })
}

export async function finaliseMessBillAction(cid: string, messId: string, month: string, _: FormState, d: FormData) {
  return attempt(cid, async () => {
    const ids = d.getAll('student').map(String)
    const lines = ids.map((id) => ({ student_id: id, amount: Number(text(d, `amount_${id}`)), reason: text(d, `reason_${id}`) || undefined }))
    if (lines.some((l) => !Number.isFinite(l.amount))) return { error: 'Every amount must be a number' }
    await asMe((db) => money.finaliseMessBill(db, messId, month, lines))
    return { ok: `Mess bill for ${money.monthName(month)} posted to dues.` }
  })
}

export async function reopenMessBillAction(cid: string, billId: string, _: FormState, d: FormData) {
  return attempt(cid, async () => {
    await asMe((db) => money.reopenMessBill(db, billId, text(d, 'reason')))
    return { ok: 'Reopened. Its charges are reversed; finalise again when ready.' }
  })
}

// Payments -------------------------------------------------------------------------

export async function recordPaymentAction(cid: string, studentId: string, _: FormState, d: FormData) {
  let id = ''
  const result = await attempt(cid, async () => {
    const method = text(d, 'method') as money.PaymentInput['method']
    if (!['cash', 'cheque', 'transfer'].includes(method)) return { error: 'Choose how it was paid' }
    ;({ id } = await asMe((db) => money.recordPayment(db, studentId, {
      amount: text(d, 'amount'), method, reference: text(d, 'reference'), received_on: text(d, 'received_on'),
    })))
    return undefined
  })
  if (result?.error) return result
  redirect(`/c/${cid}/receipts/${id}`)
}

export async function reversePaymentAction(cid: string, paymentId: string, _: FormState, d: FormData) {
  return attempt(cid, async () => {
    await asMe((db) => money.reversePayment(db, paymentId, text(d, 'reason')))
    return { ok: 'Payment reversed. The dues are back on the student’s account.' }
  })
}

// Payouts ---------------------------------------------------------------------------

export async function preparePayoutAction(cid: string, messId: string, month: string) {
  return attempt(cid, async () => {
    await asMe((db) => money.preparePayout(db, messId, month))
    return { ok: 'Payout prepared. A warden now approves it.' }
  })
}

export async function approvePayoutAction(cid: string, payoutId: string) {
  return attempt(cid, async () => {
    await asMe((db) => money.approvePayout(db, payoutId))
    return { ok: 'Approved. Print the cheque for signature.' }
  })
}

export async function handOverPayoutAction(cid: string, payoutId: string, _: FormState, d: FormData) {
  return attempt(cid, async () => {
    await asMe((db) => money.handOverPayout(db, payoutId, text(d, 'cheque_no'), text(d, 'on')))
    return { ok: 'Marked as handed over.' }
  })
}
