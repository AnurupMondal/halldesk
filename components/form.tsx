'use client'

import { startTransition, useActionState, useEffect, useRef, type ReactNode, type TextareaHTMLAttributes } from 'react'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { GlassButton } from '@/components/liquid-glass'
import { GlassInput, GlassInputError, type GlassInputProps } from '@/components/liquid-glass/glass-input'
import { GlassSelect } from '@/components/liquid-glass/glass-select'

export type FormState = { error?: string; ok?: string; link?: string } | undefined
export type FormAction = (state: FormState, data: FormData) => Promise<FormState>

/** A form posting to a server action, showing its error or success line under the fields. */
export function ActionForm({ action, submit, children, className = 'grid gap-4', tone = 'primary' }: {
  action: FormAction; submit: string; children?: ReactNode; className?: string; tone?: 'primary' | 'plain' | 'danger'
}) {
  const [state, formAction, pending] = useActionState(action, undefined)
  const form = useRef<HTMLFormElement>(null)
  // React resets a form after every action, which would wipe what was typed when the action
  // returns an error. So we submit ourselves and clear the fields only on success.
  useEffect(() => { if (state?.ok) form.current?.reset() }, [state])
  const buttonClass = tone === 'primary' ? 'bg-[var(--accent-fill)] text-white' : tone === 'danger' ? 'bg-red-600 text-white' : ''
  return (
    <form ref={form} action={formAction} className={className} onSubmit={(e) => {
      e.preventDefault()
      const data = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter)
      startTransition(() => formAction(data))
    }}>
      {children}
      {state?.error && <p role="alert" className="text-sm text-[var(--danger)]">{state.error}</p>}
      {state?.ok && (
        <p role="status" className="text-sm text-[var(--ok)]">
          {state.ok}
          {state.link && <CopyLink url={state.link} />}
        </p>
      )}
      <div>
        <GlassButton type="submit" size="lg" material={tone === 'plain' ? 'clear' : 'tinted'} className={buttonClass} disabled={pending}>
          {pending ? 'Working…' : submit}
        </GlassButton>
      </div>
    </form>
  )
}

export function TextField({ label, name, className = 'w-full min-w-0', ...rest }: { label: string; name: string } & Omit<GlassInputProps, 'name'>) {
  return (
    <Field name={name} className="grid min-w-0 gap-1.5">
      <FieldLabel className="mono-label">{label}</FieldLabel>
      <GlassInput size="lg" className={className} clearLabel={`Clear ${label.toLowerCase()}`} {...rest} />
      <GlassInputError match="valueMissing">Fill this in.</GlassInputError>
      <GlassInputError match="typeMismatch">Check the format.</GlassInputError>
      <GlassInputError match="tooShort">Too short.</GlassInputError>
    </Field>
  )
}

export function SelectField({ label, name, options, defaultValue, placeholder }: {
  label: string; name: string; options: { value: string; label: string }[]; defaultValue?: string; placeholder?: string
}) {
  return <GlassSelect label={<span className="mono-label">{label}</span>} name={name} options={options} defaultValue={defaultValue ?? null} placeholder={placeholder} className="w-full" />
}

export function TextArea({ label, name, ...rest }: { label: string; name: string } & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <label className="grid gap-1.5">
      <span className="mono-label">{label}</span>
      <textarea name={name} rows={3} className="rounded-2xl border border-[var(--rule)] bg-[var(--field)] px-4 py-3 text-[15px] outline-none focus:border-[var(--accent-ink)]" {...rest} />
    </label>
  )
}

export function FileField({ label, name, accept, hint }: { label: string; name: string; accept: string; hint?: string }) {
  return (
    <label className="grid gap-1.5">
      <span className="mono-label">{label}</span>
      <input type="file" name={name} accept={accept} className="text-sm file:mr-3 file:rounded-full file:border-0 file:bg-[var(--ink)] file:px-4 file:py-2 file:text-[var(--paper)]" />
      {hint && <span className="text-xs text-[var(--muted-ink)]">{hint}</span>}
    </label>
  )
}

/** A link someone must send on (invite links, until email is set up), with a copy button. */
export function CopyLink({ url }: { url: string }) {
  return (
    <span className="mt-2 flex min-w-0 max-w-full items-center gap-2">
      <code className="min-w-0 truncate rounded-lg bg-[var(--field)] px-2 py-1 text-xs text-[var(--ink)]">{url}</code>
      <GlassButton type="button" size="sm" onClick={() => navigator.clipboard.writeText(url)}>Copy</GlassButton>
    </span>
  )
}
