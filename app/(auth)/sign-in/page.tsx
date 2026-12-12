import { Suspense } from 'react'
import { AuthForm } from '@/components/auth-form'

export default function SignIn() {
  return (
    <>
      <h2 className="mb-6 text-2xl font-semibold tracking-tight">Sign in</h2>
      <Suspense><AuthForm mode="sign-in" /></Suspense>
    </>
  )
}
