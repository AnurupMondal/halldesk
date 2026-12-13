import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { auth } from './auth'

/** The signed-in person, or a redirect to sign in. */
/** The signed-in user; otherwise off to sign in, coming back to `next` (a path on this site) afterwards. */
export async function requireUser(next?: string) {
  const session = await auth.api.getSession({ headers: await headers() })
  if (!session) redirect(next ? `/sign-in?next=${encodeURIComponent(next)}` : '/sign-in')
  return session.user
}
