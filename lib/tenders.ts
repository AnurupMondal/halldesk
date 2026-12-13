import type { PoolClient as Db } from 'pg'
import { friendly } from './hall'

const call = async <T>(p: Promise<T>) => { try { return await p } catch (e) { throw friendly(e) } }

export type Bid = { id: string; caterer: string; contact: string | null; rate_month: number | null; rate_plate: number | null; scorecard_url: string | null; note: string | null; received_on: Date }
export type Tender = { id: string; mess_id: string; mess: string; title: string; details: string | null; closes_on: Date; status: 'open' | 'awarded' | 'cancelled'; awarded_bid: string | null; bids: Bid[] }

/** Tenders for the college, newest first, each with its bids cheapest first (by monthly rate, then plate rate). */
export async function listTenders(db: Db, collegeId: string, messId?: string) {
  const { rows } = await db.query(`
    select t.id, t.mess_id, m.name as mess, t.title, t.details, t.closes_on, t.status, t.awarded_bid,
           coalesce((select json_agg(json_build_object('id', b.id, 'caterer', b.caterer, 'contact', b.contact, 'rate_month', b.rate_month::float,
                     'rate_plate', b.rate_plate::float, 'scorecard_url', b.scorecard_url, 'note', b.note, 'received_on', b.received_on)
                     order by b.rate_month nulls last, b.rate_plate nulls last) from bids b where b.tender_id = t.id), '[]') as bids
    from tenders t join messes m on m.id = t.mess_id where t.college_id = $1 and ($2::uuid is null or t.mess_id = $2) order by t.created_at desc limit 50`, [collegeId, messId ?? null])
  return rows as Tender[]
}

export const openTender = async (db: Db, messId: string, title: string, details: string, closesOn: string) =>
  (await call(db.query(`select app.open_tender($1, $2, $3, $4) as id`, [messId, title, details, closesOn]))).rows[0].id as string

export const recordBid = async (db: Db, tenderId: string, b: { caterer: string; contact?: string; rate_month?: number | null; rate_plate?: number | null; scorecard_url?: string; note?: string }) =>
  (await call(db.query(`select app.record_bid($1, $2, $3, $4, $5, $6, $7) as id`,
    [tenderId, b.caterer, b.contact ?? '', b.rate_month ?? null, b.rate_plate ?? null, b.scorecard_url ?? '', b.note ?? '']))).rows[0].id as string

/** Award a bid, or cancel the tender with bidId null. */
export const decideTender = (db: Db, tenderId: string, bidId: string | null) => call(db.query(`select app.decide_tender($1, $2)`, [tenderId, bidId]))
