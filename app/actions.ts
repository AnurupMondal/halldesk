'use server'

import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import type { FormState } from '@/components/form'
import { auth } from '@/lib/auth'
import { acceptInvite, createCollege } from '@/lib/hall'
import { requireUser } from '@/lib/session'

export async function createCollegeAction(_: FormState, data: FormData): Promise<FormState> {
  const user = await requireUser()
  const name = String(data.get('name') ?? '').trim()
  if (!name) return { error: 'Give the college a name' }
  const id = await createCollege(user, name)
  redirect(`/c/${id}/settings`)
}

export async function acceptInviteAction(token: string): Promise<FormState> {
  const user = await requireUser()
  let collegeId: string
  try {
    collegeId = await acceptInvite(token, user)
  } catch (e) {
    return { error: (e as Error).message }
  }
  redirect(`/c/${collegeId}`)
}

export async function signOutAction() {
  await auth.api.signOut({ headers: await headers() })
  redirect('/sign-in')
}
