// Creates Better Auth's tables, then the app's (db/migrations). Run with `npm run migrate`.
import { getMigrations } from 'better-auth/db/migration'
import { auth } from '../lib/auth'
import { pool } from '../lib/db'
import { migrate } from '../lib/migrate'

const { runMigrations } = await getMigrations(auth.options)
await runMigrations()
await migrate(pool)
await pool.end()
console.log('Migrations applied')
