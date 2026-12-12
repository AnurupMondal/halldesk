// Local development database: a real Postgres 18 from the embedded-postgres npm binaries.
// Runs on port 5433, creates `hall` and `hall_test`, and stays up until Ctrl+C.
// Tables are created by `npm run migrate`.
import { spawn, execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import pg from 'pg'

// shortcut: Windows cannot launch binaries whose path passes 260 characters, so the binaries and
// data live in ~/.hall-pg instead of node_modules. Not needed once a hosted Postgres is used.
const home = path.join(os.homedir(), '.hall-pg')
const bin = path.join(home, 'pg', 'bin')
const data = path.join(home, 'data')
const exe = (name) => path.join(bin, process.platform === 'win32' ? `${name}.exe` : name)

if (!existsSync(bin)) {
  const pkg = `${process.platform === 'win32' ? 'windows' : process.platform}-${process.arch}`
  const native = path.join(process.cwd(), 'node_modules', '@embedded-postgres', pkg, 'native')
  cpSync(native, path.join(home, 'pg'), { recursive: true })
}
if (!existsSync(data)) {
  mkdirSync(home, { recursive: true })
  const pw = path.join(home, 'pw')
  writeFileSync(pw, 'postgres')
  execFileSync(exe('initdb'), [`--pgdata=${data}`, '--auth=password', '--username=postgres', `--pwfile=${pw}`, '--encoding=UTF8', '--lc-messages=C'], { stdio: 'inherit' })
}

const server = spawn(exe('postgres'), ['-D', data, '-p', '5433'], { stdio: ['ignore', 'inherit', 'inherit'] })
server.on('exit', (code) => process.exit(code ?? 0))
const stop = () => server.kill('SIGINT')
process.on('SIGINT', stop)
process.on('SIGTERM', stop)

const url = (db) => `postgres://postgres:postgres@localhost:5433/${db}`
for (let i = 0; ; i++) {
  const c = new pg.Client(url('postgres'))
  try {
    await c.connect()
    for (const name of ['hall', 'hall_test']) {
      const { rowCount } = await c.query('select 1 from pg_database where datname = $1', [name])
      if (!rowCount) await c.query(`create database ${name}`)
    }
    await c.end()
    break
  } catch (e) {
    await c.end().catch(() => {})
    if (i > 60) throw e
    await new Promise((r) => setTimeout(r, 500))
  }
}
console.log(`Postgres ready on ${url('hall')}`)
