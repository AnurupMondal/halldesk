import { Suspense } from 'react'
import { AuthForm } from '@/components/auth-form'

export default function SignUp() {
  return (
    <>
      <h2 className="mb-6 text-2xl font-semibold tracking-tight">Create your account</h2>
      <Suspense><AuthForm mode="sign-up" /></Suspense>
    </>
  )
}
