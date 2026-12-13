import { headers } from 'next/headers'
import { revalidatePath } from 'next/cache'
import { GlassButton } from '@/components/liquid-glass'
import { CopyLink } from '@/components/form'
import { Empty, Fact, PageTitle, Panel } from '@/components/shell'
import { TopBar } from '@/components/top-bar'
import { auth, mcpResource } from '@/lib/auth'
import { requireUser } from '@/lib/session'
import { asSystem } from '@/lib/db'
import { toolCatalog } from '@/lib/mcp-tools'

async function disconnect(id: string, clientId: string) {
  'use server'
  const user = await requireUser()
  // Deleting the consent leaves the agent's refresh token working, so it could keep getting new
  // access tokens. Revoke its tokens first, so a failed consent delete can't leave them live;
  // an access token already issued lapses within ten minutes. Only this user's tokens are touched.
  await asSystem((c) => c.query(`
    with r as (delete from "oauthRefreshToken" where "clientId" = $1 and "userId" = $2)
    delete from "oauthAccessToken" where "clientId" = $1 and "userId" = $2`, [clientId, user.id]))
  await auth.api.deleteOAuthConsent({ body: { id }, headers: await headers() })
  revalidatePath('/agents')
}

export default async function Agents() {
  const user = await requireUser()
  const h = await headers()
  const consents = await auth.api.getOAuthConsents({ headers: h })
  const tools = toolCatalog()
  const clients = await Promise.all(consents.map((c) =>
    auth.api.getOAuthClientPublic({ query: { client_id: c.clientId }, headers: h }).catch(() => null)))

  return (
    <>
      <TopBar user={user} />
      <main className="mx-auto w-full max-w-6xl px-6 py-12">
        <PageTitle label="Model Context Protocol" light="Connect your" bold="AI agent">
          Add HallDesk to any agent that speaks MCP. It signs in as you and can do exactly what you can do here, nothing more. Its changes are marked in the audit log.
        </PageTitle>
        <div className="grid gap-6 md:grid-cols-2">
          <Panel title="Server address">
            <CopyLink url={mcpResource} />
            <ol className="mt-6 grid gap-3 text-sm text-[var(--muted-ink)]">
              <li><b className="text-[var(--ink)]">1.</b> In your agent, add a remote MCP server with this address.</li>
              <li><b className="text-[var(--ink)]">2.</b> It opens HallDesk to sign in. Sign in as yourself.</li>
              <li><b className="text-[var(--ink)]">3.</b> Check the agent&apos;s name and press Allow.</li>
              <li><b className="text-[var(--ink)]">4.</b> Ask it things like “Who in Nilgiri Hall still needs a room?”</li>
            </ol>
          </Panel>
          <Panel title="Connected agents">
            {consents.length ? consents.map((c, i) => (
              <div key={c.id} className="flex items-center justify-between gap-4 border-t border-[var(--rule)] py-3">
                <div>
                  <div className="font-medium">{clients[i]?.client_name ?? c.clientId}</div>
                  <div className="mono-label">Allowed {new Date(c.createdAt).toLocaleDateString('en-IN', { dateStyle: 'medium' })}</div>
                </div>
                <form action={disconnect.bind(null, c.id, c.clientId)}><GlassButton type="submit" size="sm">Disconnect</GlassButton></form>
              </div>
            )) : <Empty>No agents connected yet.</Empty>}
            <div className="mt-4"><Fact label="What agents cannot do">Change settings or roles, finalise bills, approve payouts, reverse payments</Fact></div>
          </Panel>
        </div>
        <Panel title={`What an agent can do · ${tools.length} tools`} className="mt-6">
          <p className="mb-4 text-sm text-[var(--muted-ink)]">Each one runs as you, so it only works where your role allows and the module is switched on.</p>
          <dl className="grid gap-x-8 sm:grid-cols-2">
            {tools.map((t) => (
              <div key={t.name} className="border-t border-[var(--rule)] py-2.5">
                <dt className="font-mono text-[13px] text-[var(--accent-ink)]">{t.name}</dt>
                <dd className="text-sm text-[var(--muted-ink)]">{t.description}</dd>
              </div>
            ))}
          </dl>
        </Panel>
      </main>
    </>
  )
}
