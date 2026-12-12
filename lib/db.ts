import { Pool, type PoolClient } from 'pg'

const g = globalThis as unknown as { hallPool?: Pool }
// One pool per process, kept across dev hot reloads.
export const pool = (g.hallPool ??= new Pool({ connectionString: process.env.DATABASE_URL, options: '-c timezone=Asia/Kolkata' }))

async function transaction<T>(fn: (c: PoolClient) => Promise<T>, setup?: (c: PoolClient) => Promise<unknown>) {
  const c = await pool.connect()
  try {
    await c.query('begin')
    if (setup) await setup(c)
    const result = await fn(c)
    await c.query('commit')
    return result
  } catch (e) {
    await c.query('rollback')
    throw e
  } finally {
    c.release()
  }
}

/** Runs fn as this person: Postgres row-level security decides what they can read and change. */
export function withUser<T>(userId: string, via: 'web' | 'agent', fn: (c: PoolClient) => Promise<T>) {
  return transaction(fn, async (c) => {
    await c.query(`select set_config('app.user_id', $1, true), set_config('app.via', $2, true)`, [userId, via])
    await c.query('set local role app_user')
  })
}

/**
 * Bypasses row-level security. Only for creating a college, accepting an invite and tests.
 * `actor` is recorded in the audit log.
 */
export function asSystem<T>(fn: (c: PoolClient) => Promise<T>, actor?: string) {
  return transaction(fn, actor
    ? (c) => c.query(`select set_config('app.user_id', $1, true), set_config('app.via', 'web', true)`, [actor])
    : undefined)
}
