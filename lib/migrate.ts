import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import type { Pool } from 'pg'

const dir = path.join(process.cwd(), 'db', 'migrations')

/** Applies db/migrations/*.sql in name order, each once. */
export async function migrate(pool: Pool) {
  await pool.query(`create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())`)
  const done = new Set((await pool.query(`select name from schema_migrations`)).rows.map((r) => r.name))
  for (const name of (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort()) {
    if (done.has(name)) continue
    const sql = await readFile(path.join(dir, name), 'utf8')
    const c = await pool.connect()
    try {
      await c.query('begin')
      await c.query(sql)
      await c.query(`insert into schema_migrations(name) values ($1)`, [name])
      await c.query('commit')
    } catch (e) {
      await c.query('rollback')
      throw new Error(`Migration ${name} failed: ${(e as Error).message}`)
    } finally {
      c.release()
    }
  }
}
