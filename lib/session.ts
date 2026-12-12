import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { auth } from './auth'

/** The signed-in person, or a redirect to sign in. */
export async function requireUser() {
  const session = await auth.api.getSession({ headers: await headers() })
  if (!session) redirect('/sign-in')
  return session.user
}
