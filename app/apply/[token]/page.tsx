import type { Metadata } from 'next'
import Link from 'next/link'
import { ActionForm, TextArea, TextField } from '@/components/form'
import { GlassButton } from '@/components/liquid-glass'
import { PageTitle, Panel } from '@/components/shell'
import { TopBar } from '@/components/top-bar'
import { applicationForm } from '@/lib/applications'
import { withUser } from '@/lib/db'
import { requireUser } from '@/lib/session'
import { applyAction, withdrawApplicationAction } from './actions'

export const metadata: Metadata = { title: 'HallDesk · apply for a hall seat', robots: { index: false, follow: false } }

// An applicant opens the link the college shared and signs in; the office checks their ID before admitting (emails are not verified yet).
export default async function Apply({ params }: PageProps<'/apply/[token]'>) {
  const { token } = await params
  const user = await requireUser(`/apply/${token}`)
  const form = /^[0-9a-f]{64}$/.test(token) ? await withUser(user.id, 'web', (db) => applicationForm(db, token)) : undefined

  return (
    <>
      <TopBar user={user} />
      <main className="mx-auto w-full max-w-3xl px-6 py-12">
        {!form ? (
          <PageTitle bold="Applications are closed.">This link is not valid, or the college is not taking applications now. Ask the hall office.</PageTitle>
        ) : form.already_student ? (
          <PageTitle label={form.college} light="You are" bold="a student here.">
            <span className="mt-4 block"><GlassButton asChild size="lg"><Link href={`/c/${form.college_id}`}>Open {form.college}</Link></GlassButton></span>
          </PageTitle>
        ) : form.blocked && form.status !== 'pending' ? (
          <PageTitle label={form.college} light="You cannot" bold="apply here.">
            {form.blocked === 'staff'
              ? 'You work at this college, so you cannot apply for a seat with this account.'
              : `The hall office already has a student record for ${user.email}. If it is yours, open the invite link they sent you to join; otherwise ask the hall office.`}
          </PageTitle>
        ) : form.status === 'pending' ? (
          <>
            <PageTitle label={form.college} light="Your application" bold="is with the hall office.">You will see their answer here. You can withdraw it until they decide.</PageTitle>
            <ActionForm action={withdrawApplicationAction.bind(null, token, form.application_id!)} submit="Withdraw application" tone="plain" />
          </>
        ) : (
          <>
            <PageTitle label={form.college} light="Apply for" bold="a hall seat.">
              {form.status === 'declined' ? `Your last application was declined${form.decision_note ? `: ${form.decision_note}` : ''}. You can apply again.` : `You are signed in as ${user.email}; the hall office will use that address.`}
            </PageTitle>
            <Panel>
              <ActionForm action={applyAction.bind(null, token)} submit="Send application" className="grid gap-4">
                <TextField label="Full name" name="name" defaultValue={user.name} required maxLength={120} />
                <div className="grid gap-4 sm:grid-cols-2">
                  <TextField label="Phone" name="phone" type="tel" />
                  <TextField label="Parent’s email" name="parent_email" type="email" />
                </div>
                <TextArea label="Home address" name="address" maxLength={500} />
                <TextField label="Room you would like" name="preference" maxLength={200} placeholder="e.g. A single room in Nilgiri Hall" />
                <TextArea label="Anything the hall office should know" name="note" maxLength={1000} />
              </ActionForm>
            </Panel>
          </>
        )}
      </main>
    </>
  )
}
