import { asMe, isUuid, loadCollege } from '@/lib/college'
import { today } from '@/lib/money'

// Everything the admin can see for this college, one JSON file: a backup the college keeps, or
// what it takes with it. Photos and files (bytea) and link secrets (token, hash, secret columns)
// are left out; row-level security still decides each row.
// shortcut: one JSON in memory, each table capped at LIMIT rows (listed under _truncated); stream it for very large colleges.
const LIMIT = 100000
const SECRET = /token|hash|secret/
// Audit snapshots are jsonb: drop secret keys at any depth there too.
const scrub = (v: unknown): unknown => Array.isArray(v) ? v.map(scrub)
  : v && typeof v === 'object' && !(v instanceof Date) ? Object.fromEntries(Object.entries(v).filter(([k]) => !SECRET.test(k)).map(([k, x]) => [k, scrub(x)])) : v

export async function GET(_: Request, ctx: RouteContext<'/c/[cid]/settings/export'>) {
  const { cid } = await ctx.params
  if (!isUuid(cid) || !(await loadCollege(cid)).has('admin')) return new Response('Not found', { status: 404 })
  const data = await asMe(async (db) => {
    const { rows: cols } = await db.query(`
      select c.table_name, c.column_name from information_schema.columns c
      where c.table_schema = 'public' and c.data_type <> 'bytea' and c.column_name !~ '(token|hash|secret)'
        and c.table_name in (select table_name from information_schema.columns where table_schema = 'public' and column_name = 'college_id')
      order by c.table_name, c.ordinal_position`)
    const tables = new Map<string, string[]>()
    for (const { table_name, column_name } of cols) tables.set(table_name, [...(tables.get(table_name) ?? []), column_name])
    const q = (s: string) => `"${s.replace(/"/g, '""')}"`
    const out: Record<string, unknown[]> = {
      college: (await db.query(`select to_jsonb(c) - 'apply_token' as j from colleges c where id = $1`, [cid])).rows.map((r) => r.j),
    }
    // to_jsonb writes dates as YYYY-MM-DD; pg would turn them into local-midnight Dates and shift them.
    const rowsOf = async (sql: string) => (await db.query(`select coalesce(jsonb_agg(to_jsonb(x)), '[]') as j from (${sql} limit ${LIMIT + 1}) x`, [cid])).rows[0].j as unknown[]
    const cut: string[] = []
    const keep = (t: string, rows: unknown[]) => { if (rows.length > LIMIT) { cut.push(t); rows.length = LIMIT } out[t] = rows }
    for (const [t, c] of tables) keep(t, await rowsOf(`select ${c.map(q).join(', ')} from ${q(t)} where college_id = $1 order by 1 desc`))
    // Child tables without their own college_id.
    keep('roll_marks', await rowsOf(`select m.* from roll_marks m join roll_calls r on r.id = m.roll_call_id where r.college_id = $1 order by r.on_date desc`))
    keep('notice_acks', await rowsOf(`select a.* from notice_acks a join notices n on n.id = a.notice_id where n.college_id = $1 order by a.acked_at desc`))
    if (cut.length) out._truncated = cut.map((t) => ({ table: t, kept_newest: LIMIT }))
    return out
  })
  const day = today()
  return new Response(JSON.stringify({ exported_at: new Date().toISOString(), format: 'halldesk-export-1', tables: scrub(data) }, null, 1), {
    headers: { 'content-type': 'application/json; charset=utf-8', 'content-disposition': `attachment; filename="halldesk-export-${day}.json"`, 'cache-control': 'no-store' },
  })
}
