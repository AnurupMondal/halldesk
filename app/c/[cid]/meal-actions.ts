'use server'

import { revalidatePath } from 'next/cache'
import type { FormState } from '@/components/form'
import { asMe, loadCollege } from '@/lib/college'
import * as hall from '@/lib/hall'
import * as meals from '@/lib/meals'
import * as stock from '@/lib/stock'
import * as tenders from '@/lib/tenders'
import { monthName, today } from '@/lib/money'

const text = (d: FormData, k: string) => String(d.get(k) ?? '').trim()
const whole = (d: FormData, k: string) => Number(text(d, k))

async function attempt(cid: string, fn: () => Promise<FormState>): Promise<FormState> {
  try {
    const result = await fn()
    revalidatePath(`/c/${cid}`, 'layout')
    return result
  } catch (e) {
    return { error: hall.friendly(e).message }
  }
}

export async function saveRulesAction(cid: string, _: FormState, d: FormData) {
  return attempt(cid, async () => {
    // Fields for a module that is off are not on the form; keep what is stored for them.
    const r = await asMe((db) => meals.getRules(db, cid))
    if (d.has('time_breakfast')) {
      r.meal_times = {}
      for (const m of meals.MEALS) {
        const t = text(d, `time_${m}`)
        if (t && !/^\d{2}:\d{2}$/.test(t)) return { error: `Enter a time for ${meals.MEAL_NAMES[m].toLowerCase()} like 07:30, or leave it empty if not served` }
        if (t) r.meal_times[m] = t
      }
    }
    if (d.has('skip_cutoff_hours')) r.skip_cutoff_hours = whole(d, 'skip_cutoff_hours')
    if (d.has('parent')) r.leave_parent_approval = text(d, 'parent') === 'yes'
    if (d.has('mess_billing')) r.mess_billing = text(d, 'mess_billing') === 'per_meal' ? 'per_meal' : 'monthly'
    if (d.has('rebate_min_days')) {
      r.rebate_min_days = whole(d, 'rebate_min_days')
      r.rebate_per_day = whole(d, 'rebate_per_day')
      r.rebate_cap_days = text(d, 'rebate_cap_days') ? whole(d, 'rebate_cap_days') : null
    }
    if (!Number.isInteger(r.skip_cutoff_hours) || r.skip_cutoff_hours < 0 || r.skip_cutoff_hours > 48) return { error: 'The skip cutoff must be 0 to 48 hours' }
    if (!Number.isInteger(r.rebate_min_days) || r.rebate_min_days < 1) return { error: 'The minimum leave for a rebate must be at least one day' }
    if (!Number.isFinite(r.rebate_per_day) || r.rebate_per_day < 0) return { error: 'The rebate per day must be zero or more' }
    if (r.rebate_cap_days !== null && (!Number.isInteger(r.rebate_cap_days) || r.rebate_cap_days < 1)) return { error: 'The rebate cap must be a whole number of days, or empty for none' }
    await asMe((db) => meals.saveRules(db, cid, r))
    return { ok: 'Rules saved.' }
  })
}

export async function saveMenuAction(cid: string, messId: string, _: FormState, d: FormData) {
  return attempt(cid, async () => {
    await asMe(async (db) => {
      const before = new Map((await meals.getMenu(db, messId)).map((m) => [`${m.weekday}_${m.meal}`, m.items]))
      for (const [key, value] of d.entries()) {
        const m = /^menu_(\d)_(\w+)$/.exec(key)
        if (!m || String(value).trim() === (before.get(`${m[1]}_${m[2]}`) ?? '')) continue
        await meals.setMenu(db, messId, Number(m[1]), m[2], String(value))
      }
    })
    return { ok: 'Menu saved. Students see it now.' }
  })
}

export async function skipAction(cid: string, day: string, meal: string, skip: boolean): Promise<FormState> {
  return attempt(cid, async () => { await asMe((db) => meals.setSkip(db, cid, day, meal, skip)); return { ok: skip ? 'Skipped' : 'Back on' } })
}

export async function rateAction(cid: string, day: string, meal: string, stars: number): Promise<FormState> {
  return attempt(cid, async () => { await asMe((db) => meals.rateMeal(db, cid, day, meal, stars)); return { ok: 'Thanks' } })
}

export async function scanAction(cid: string, messId: string, meal: string, code: string) {
  try {
    const r = await asMe((db) => meals.scan(db, messId, code, meal))
    return { ok: true as const, ...r }
  } catch (e) {
    return { ok: false as const, error: hall.friendly(e).message }
  }
}

// Leave ------------------------------------------------------------------------------------

export async function applyLeaveAction(cid: string, _: FormState, d: FormData) {
  return attempt(cid, async () => {
    await asMe((db) => meals.applyLeave(db, cid, text(d, 'from'), text(d, 'to'), text(d, 'reason')))
    return { ok: 'Leave applied for.' }
  })
}

export async function decideLeaveAction(cid: string, id: string, approve: boolean, _: FormState, d: FormData) {
  return attempt(cid, async () => {
    await asMe((db) => meals.decideLeave(db, id, approve, text(d, 'note')))
    return { ok: approve ? 'Approved.' : 'Rejected.' }
  })
}

export async function cancelLeaveAction(cid: string, id: string) {
  return attempt(cid, async () => { await asMe((db) => meals.cancelLeave(db, id)); return { ok: 'Cancelled.' } })
}

export async function gateAction(cid: string, id: string, goingOut: boolean) {
  return attempt(cid, async () => { await asMe((db) => meals.markGate(db, id, goingOut)); return { ok: goingOut ? 'Marked out.' : 'Marked back in.' } })
}

export async function addExtraAction(cid: string, messId: string, _: FormState, d: FormData): Promise<FormState> {
  try {
    const price = Number(String(d.get('amount') ?? '').replace(/[₹,\s]/g, ''))
    const { student, billMonth } = await asMe((db) => meals.addExtra(db, messId, String(d.get('code') ?? ''), String(d.get('item') ?? ''), price))
    revalidatePath(`/c/${cid}/mess`, 'layout')
    const later = billMonth > `${today().slice(0, 7)}-01`
    return { ok: later ? `This month’s bill is already posted, so it goes on ${student}’s ${monthName(billMonth)} bill.` : `Added to ${student}’s mess bill.` }
  } catch (e) {
    return { error: hall.friendly(e).message }
  }
}

export async function reverseExtraAction(cid: string, id: string, _: FormState, d: FormData): Promise<FormState> {
  try {
    await asMe((db) => meals.reverseExtra(db, id, String(d.get('reason') ?? '')))
    revalidatePath(`/c/${cid}/mess`, 'layout')
    return { ok: 'Reversed.' }
  } catch (e) {
    return { error: hall.friendly(e).message }
  }
}

export async function scorecardCostAction(cid: string, messId: string, on: boolean) {
  return attempt(cid, async () => {
    await asMe((db) => meals.setScorecardCost(db, messId, on))
    return { ok: on ? 'The shared card now shows grocery cost a plate.' : 'The shared card no longer shows cost.' }
  })
}

export async function shareScorecardAction(cid: string, messId: string, _: FormState, d: FormData): Promise<FormState> {
  try {
    if (text(d, 'consent') !== 'on') return { error: 'Tick the box to agree to share.' }
    await asMe((db) => meals.shareScorecard(db, messId))
    revalidatePath(`/c/${cid}/mess/scorecard`)
    return { ok: 'Shared. Copy the link below and send it to the college.' }
  } catch (e) {
    return { error: hall.friendly(e).message }
  }
}

export async function withdrawScorecardAction(cid: string, messId: string): Promise<FormState> {
  try {
    await asMe((db) => meals.withdrawScorecard(db, messId))
    revalidatePath(`/c/${cid}/mess/scorecard`)
    return { ok: 'Withdrawn. The old link no longer works.' }
  } catch (e) {
    return { error: hall.friendly(e).message }
  }
}

export async function takeRollAction(cid: string, hallId: string, date: string, _: FormState, d: FormData) {
  return attempt(cid, async () => {
    const absent = [...d.keys()].filter((k) => k.startsWith('absent_')).map((k) => k.slice(7))
    const r = await asMe((db) => meals.takeRoll(db, hallId, date, absent))
    return { ok: `Saved: ${r.present} present, ${r.absent_n} absent, ${r.on_leave} on leave.` }
  })
}

export async function dietAction(cid: string, _: FormState, d: FormData) {
  return attempt(cid, async () => {
    if (!(await loadCollege(cid)).on('mess')) return { error: 'The mess module is switched off for this college' }
    const diet = String(d.get('diet') ?? '')
    if (diet && !(diet in meals.DIETS) || diet === 'not_set') return { error: 'Choose one of the options' }
    await asMe((db) => meals.setMyDiet(db, cid, diet))
    return { ok: 'Saved. The mess will count you in.' }
  })
}

export async function lateEntryAction(cid: string, _: FormState, d: FormData) {
  return attempt(cid, async () => {
    if (!(await loadCollege(cid)).on('leave')) return { error: 'The leave module is switched off for this college' }
    const student = String(d.get('student') ?? ''), at = String(d.get('came_in_at') ?? '')
    if (!student || !at) return { error: 'Choose the student and the time they came in' }
    const when = new Date(`${at}:00+05:30`)
    if (Number.isNaN(when.getTime())) return { error: 'Enter the time they came in' }
    await asMe((db) => meals.recordLateEntry(db, student, when, String(d.get('reason') ?? '')))
    return { ok: 'Recorded. The student sees it in their updates.' }
  })
}

export async function deleteLateEntryAction(cid: string, id: string) {
  return attempt(cid, async () => {
    if (!(await loadCollege(cid)).on('leave')) return { error: 'The leave module is switched off for this college' }
    await asMe((db) => meals.deleteLateEntry(db, id))
    return { ok: 'Removed.' }
  })
}

export async function addStockItemAction(cid: string, messId: string, _: FormState, d: FormData): Promise<FormState> {
  return attempt(cid, async () => {
    const low = text(d, 'low_at') ? Number(text(d, 'low_at')) : null
    if (low != null && !(low >= 0)) return { error: 'The low mark is a number, 0 or more' }
    await asMe((db) => stock.addStockItem(db, messId, text(d, 'name'), text(d, 'unit'), low))
    return { ok: 'Added to the store.' }
  })
}

export async function moveStockAction(cid: string, _: FormState, d: FormData): Promise<FormState> {
  return attempt(cid, async () => {
    if (!(await loadCollege(cid)).on('mess')) return { error: 'The mess module is switched off for this college' }
    const qty = Number(text(d, 'qty'))
    if (!(qty > 0)) return { error: 'Give a quantity above 0' }
    const out = text(d, 'kind') === 'issue'
    const amount = text(d, 'amount') ? Number(text(d, 'amount').replace(/[₹,\s]/g, '')) : null
    if (amount != null && (out || !(amount >= 0))) return { error: out ? 'Only a receipt has a bill amount' : 'The bill amount is in rupees, 0 or more' }
    await asMe((db) => stock.moveStock(db, text(d, 'item'), out ? -qty : qty, text(d, 'note'), text(d, 'on') || today(), amount))
    return { ok: out ? 'Issue recorded.' : 'Receipt recorded.' }
  })
}

const rupeeField = (d: FormData, k: string) => { const v = text(d, k).replace(/[₹,\s]/g, ''); return v ? Number(v) : null }

export async function openTenderAction(cid: string, _: FormState, d: FormData): Promise<FormState> {
  return attempt(cid, async () => {
    if (!(await loadCollege(cid)).on('mess')) return { error: 'The mess module is switched off for this college' }
    if (!text(d, 'mess') || !text(d, 'title') || !text(d, 'closes_on')) return { error: 'Choose the mess, give a title and a closing date' }
    await asMe((db) => tenders.openTender(db, text(d, 'mess'), text(d, 'title'), text(d, 'details'), text(d, 'closes_on')))
    return { ok: 'Tender opened. Record bids as they come in.' }
  })
}

export async function recordBidAction(cid: string, tenderId: string, _: FormState, d: FormData): Promise<FormState> {
  return attempt(cid, async () => {
    if (!(await loadCollege(cid)).on('mess')) return { error: 'The mess module is switched off for this college' }
    const month = rupeeField(d, 'rate_month'), plate = rupeeField(d, 'rate_plate')
    if (month == null && plate == null) return { error: 'Give a monthly rate, a rate a plate, or both' }
    if ((month != null && !(month >= 0)) || (plate != null && !(plate >= 0))) return { error: 'Rates are in rupees, 0 or more' }
    await asMe((db) => tenders.recordBid(db, tenderId, { caterer: text(d, 'caterer'), contact: text(d, 'contact'), rate_month: month, rate_plate: plate, scorecard_url: text(d, 'scorecard_url'), note: text(d, 'note') }))
    return { ok: 'Bid recorded.' }
  })
}

export async function decideTenderAction(cid: string, tenderId: string, bidId: string | null) {
  return attempt(cid, async () => {
    if (!(await loadCollege(cid)).on('mess')) return { error: 'The mess module is switched off for this college' }
    await asMe((db) => tenders.decideTender(db, tenderId, bidId))
    return { ok: bidId ? 'Awarded.' : 'Tender cancelled.' }
  })
}
