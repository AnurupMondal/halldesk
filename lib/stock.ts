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
    select m.id, i.name, i.unit, m.qty::float, m.note, m.on_date, app.person_name(m.college_id, m.created_by) as by
    from stock_moves m join stock_items i on i.id = m.item_id where i.mess_id = $1
    order by m.on_date desc, m.created_at desc limit $2`, [messId, limit])
  return rows as { id: string; name: string; unit: string; qty: number; note: string | null; on_date: Date; by: string | null }[]
}

export const addStockItem = async (db: Db, messId: string, name: string, unit: string, lowAt: number | null) =>
  (await call(db.query(`select app.add_stock_item($1, $2, $3, $4) as id`, [messId, name, unit, lowAt]))).rows[0].id as string

/** qty > 0 is a receipt, qty < 0 an issue. */
export const moveStock = async (db: Db, itemId: string, qty: number, note: string, on: string) =>
  (await call(db.query(`select app.move_stock($1, $2, $3, $4) as id`, [itemId, qty, note, on]))).rows[0].id as string
