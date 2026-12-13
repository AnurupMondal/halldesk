import { ActionForm } from '@/components/form'
import { Fact, PageTitle, Panel, Wordmark } from '@/components/shell'
import { asSystem } from '@/lib/db'
import { dayName, leaveForParent } from '@/lib/meals'
import { parentDecideAction } from './actions'

// A parent opens this from the email the hall office sent. No account: the link is the key.
export default async function ParentLeave({ params }: PageProps<'/parent/leave/[token]'>) {
  const { token } = await params
  const leave = /^[0-9a-f]{64}$/.test(token) ? await asSystem((c) => leaveForParent(c, token)) : undefined

  return (
    <main className="mx-auto grid min-h-dvh max-w-xl content-center gap-8 px-6">
      <Wordmark />
      {!leave ? (
        <PageTitle bold="This link is not valid.">Ask the hall office for a new one.</PageTitle>
      ) : leave.status !== 'awaiting_parent' ? (
        <PageTitle light="Thank you." bold="This leave has been answered.">
          {leave.status === 'rejected' ? 'It was not approved.' : 'The hall warden decides next, and your ward sees the result on their phone.'}
        </PageTitle>
      ) : (
        <>
          <PageTitle label={`${leave.college} · ${leave.hall}`} light="Leave for" bold={`${leave.student}.`}>
            The college asks a parent to agree before the warden approves leave.
          </PageTitle>
          <Panel>
            <Fact label="Leaving">{dayName(leave.from_date)}</Fact>
            <Fact label="Back">{dayName(leave.to_date)}</Fact>
            <Fact label="Reason">{leave.reason}</Fact>
            <div className="mt-5 flex flex-wrap gap-3">
              <ActionForm action={parentDecideAction.bind(null, token, true)} submit="I agree" />
              <ActionForm action={parentDecideAction.bind(null, token, false)} submit="I do not agree" tone="plain" />
            </div>
          </Panel>
        </>
      )}
    </main>
  )
}
