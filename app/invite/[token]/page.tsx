import Link from 'next/link'
import { headers } from 'next/headers'
import { GlassButton } from '@/components/liquid-glass'
import { ActionForm } from '@/components/form'
import { PageTitle, Panel, Wordmark } from '@/components/shell'
import { acceptInviteAction } from '@/app/actions'
import { auth } from '@/lib/auth'
import { getInvite, ROLE_NAMES } from '@/lib/hall'

export default async function InvitePage({ params }: PageProps<'/invite/[token]'>) {
  const { token } = await params
  const invite = await getInvite(token)
  const session = await auth.api.getSession({ headers: await headers() })
  const back = encodeURIComponent(`/invite/${token}`)

  return (
    <main className="mx-auto grid min-h-dvh max-w-2xl content-center gap-8 px-6">
      <Wordmark />
      {!invite ? (
        <PageTitle bold="This invite link is not valid.">Ask the person who sent it for a new one.</PageTitle>
      ) : invite.accepted_at ? (
        <PageTitle bold="This invite has been used.">
          <Link className="underline" href="/">Go to your colleges</Link>
        </PageTitle>
      ) : (
        <>
          <PageTitle label={invite.college} light="You're invited as" bold={`${ROLE_NAMES[invite.role]}${invite.hall ? `, ${invite.hall}` : ''}.`}>
            This invite is for <b>{invite.email}</b>.
          </PageTitle>
          <Panel>
            {session ? (
              <ActionForm action={acceptInviteAction.bind(null, token)} submit="Accept invite">
                <p className="text-sm text-[var(--muted-ink)]">Signed in as {session.user.email}.</p>
              </ActionForm>
            ) : (
              <div className="flex flex-wrap gap-3">
                <GlassButton asChild size="lg" material="tinted" className="bg-[var(--accent-fill)] text-white">
                  <Link href={`/sign-up?email=${encodeURIComponent(invite.email)}&next=${back}`}>Create account</Link>
                </GlassButton>
                <GlassButton asChild size="lg">
                  <Link href={`/sign-in?email=${encodeURIComponent(invite.email)}&next=${back}`}>I have an account</Link>
                </GlassButton>
              </div>
            )}
          </Panel>
        </>
      )}
    </main>
  )
}
