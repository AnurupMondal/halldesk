import type { PoolClient as Db } from 'pg'
import { friendly } from './hall'

const call = async <T>(p: Promise<T>) => { try { return await p } catch (e) { throw friendly(e) } }

export const UNITS = ['kg', 'litre', 'piece', 'packet', 'dozen'] as const

export type StockItem = { id: string; name: string; unit: string; low_at: number | null; balance: number; used_7d: number; low: boolean }

/** The mess store: each item's balance, what was issued in the last 7 days, and whether it is at or below its low mark. */
export async function listStock(db: Db, messId: string) {
  const { rows } = await db.query(`
    select i.id, i.name, i.unit, i.low_at::float,
           coalesce(sum(m.qty), 0)::float as balance,
           coalesce(-sum(m.qty) filter (where m.qty < 0 and m.on_date > app.today() - 7), 0)::float as used_7d
    from stock_items i left join stock_moves m on m.item_id = i.id
    where i.mess_id = $1 group by i.id order by i.name`, [messId])
  return (rows as Omit<StockItem, 'low'>[]).map((r) => ({ ...r, low: r.low_at != null && r.balance <= r.low_at }))
}

export async function recentMoves(db: Db, messId: string, limit = 40) {
  const { rows } = await db.query(`
    select m.id, i.name, i.unit, m.qty::float, m.amount::float, m.note, m.on_date, app.person_name(m.college_id, m.created_by) as by
    from stock_moves m join stock_items i on i.id = m.item_id where i.mess_id = $1
    order by m.on_date desc, m.created_at desc limit $2`, [messId, limit])
  return rows as { id: string; name: string; unit: string; qty: number; amount: number | null; note: string | null; on_date: Date; by: string | null }[]
}

export const addStockItem = async (db: Db, messId: string, name: string, unit: string, lowAt: number | null) =>
  (await call(db.query(`select app.add_stock_item($1, $2, $3, $4) as id`, [messId, name, unit, lowAt]))).rows[0].id as string

/** qty > 0 is a receipt (optionally with what it cost), qty < 0 an issue. */
export const moveStock = async (db: Db, itemId: string, qty: number, note: string, on: string, amount: number | null = null) =>
  (await call(db.query(`select app.move_stock($1, $2, $3, $4, $5) as id`, [itemId, qty, note, on, amount]))).rows[0].id as string

/**
 * A month's grocery spend (receipts with an amount) and plates served, for cost per plate.
 * Plates are counter scans; a mess that does not scan falls back to the expected headcount.
 */
export async function monthCost(db: Db, messId: string, first: string, through: string) {
  const { rows: [spend] } = await db.query(`
    select coalesce(sum(m.amount), 0)::float as spent, count(*) filter (where m.qty > 0 and m.amount is null)::int as unpriced
    from stock_moves m join stock_items i on i.id = m.item_id
    where i.mess_id = $1 and m.on_date >= $2::date and m.on_date <= $3::date and m.qty > 0`, [messId, first, through])
  const days = Math.round((Date.parse(through) - Date.parse(first)) / 864e5) + 1
  const { rows: [plates] } = await db.query(`
    select coalesce(sum(scanned), 0)::int as scanned, coalesce(sum(expected), 0)::int as expected from app.headcount($1, $2::date, $3)`, [messId, first, days])
  const served = plates.scanned || plates.expected
  return { spent: spend.spent as number, unpriced: spend.unpriced as number, plates: served as number, counted: plates.scanned ? 'scanned' as const : 'expected' as const,
    perPlate: served ? spend.spent / served : null }
}
