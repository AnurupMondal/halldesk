import { asMe, isUuid, loadCollege } from '@/lib/college'

// Everything the admin can see for this college, one JSON file: a backup the college keeps, or
// what it takes with it. Photos and files (bytea) and link secrets (token, hash, secret columns)
// are left out; row-level security still decides each row.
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
      college: (await db.query(`select id, name, modules, created_at from colleges where id = $1`, [cid])).rows,
    }
    for (const [t, c] of tables) out[t] = (await db.query(`select ${c.map(q).join(', ')} from ${q(t)} where college_id = $1 limit 100000`, [cid])).rows
    return out
  })
  const day = new Date().toISOString().slice(0, 10)
  return new Response(JSON.stringify({ exported_at: new Date().toISOString(), format: 'halldesk-export-1', tables: scrub(data) }, null, 1), {
    headers: { 'content-type': 'application/json; charset=utf-8', 'content-disposition': `attachment; filename="halldesk-export-${day}.json"`, 'cache-control': 'no-store' },
  })
}
