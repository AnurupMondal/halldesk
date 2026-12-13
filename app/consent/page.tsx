import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { verifyOAuthQueryParams } from '@better-auth/oauth-provider'
import { ConsentButtons } from '@/components/consent-buttons'
import { PageTitle, Panel, Wordmark } from '@/components/shell'
import { auth } from '@/lib/auth'

const SCOPE_TEXT: Record<string, string> = {
  openid: 'Know who you are',
  profile: 'See your name',
  email: 'See your email address',
  offline_access: 'Stay connected until you disconnect it',
}

/** Where an AI agent's sign-in asks the person to let it act as them. */
export default async function Consent({ searchParams }: PageProps<'/consent'>) {
  const sp = await searchParams
  const query = new URLSearchParams(Object.entries(sp).flatMap(([k, v]) => (Array.isArray(v) ? v.map((x) => [k, x]) : v ? [[k, v]] : []))).toString()
  const session = await auth.api.getSession({ headers: await headers() })
  if (!session) redirect(`/sign-in?${query}`)
  const valid = await verifyOAuthQueryParams(query, process.env.BETTER_AUTH_SECRET!)
  const clientId = typeof sp.client_id === 'string' ? sp.client_id : ''
  const client = valid && clientId
    ? await auth.api.getOAuthClientPublic({ query: { client_id: clientId }, headers: await headers() }).catch(() => null)
    : null
  const scopes = (typeof sp.scope === 'string' ? sp.scope : '').split(' ').filter(Boolean)

  return (
    <main className="mx-auto grid min-h-dvh max-w-2xl content-center gap-8 px-6">
      <Wordmark />
      {!valid || !client ? (
        <PageTitle bold="This connection request is not valid.">Start connecting the agent again from the agent itself.</PageTitle>
      ) : (
        <>
          <PageTitle label="Connect an AI agent" light="Let" bold={`${client.client_name ?? 'this agent'} act as you?`}>
            It will be able to do what you can do in HallDesk, as {session.user.email}. Everything it changes is marked as an agent in the audit log. You can disconnect it any time from AI agents; it stops working within ten minutes.
          </PageTitle>
          <Panel>
            <ul className="mb-6 grid gap-2 text-sm">
              {scopes.map((s) => <li key={s}>· {SCOPE_TEXT[s] ?? s}</li>)}
              <li>· Read and change hall records you have access to</li>
            </ul>
            <p className="mb-6 text-xs text-[var(--muted-ink)]">The agent named itself; HallDesk has not verified that name. Only allow agents you set up yourself.</p>
            <ConsentButtons />
          </Panel>
        </>
      )}
    </main>
  )
}
