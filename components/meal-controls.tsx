'use client'

import { useEffect, useEffectEvent, useRef, useState, useTransition } from 'react'
import { GlassButton } from '@/components/liquid-glass'
import { TextField, type FormState } from '@/components/form'
import { GlassSelect } from '@/components/liquid-glass/glass-select'

/** Skip a meal, or take the skip back, until the cutoff. */
export function SkipButton({ action, skipped }: { action: (skip: boolean) => Promise<FormState>; skipped: boolean }) {
  const [pending, start] = useTransition()
  const [error, setError] = useState<string>()
  return (
    <span className="grid justify-items-end gap-1">
      <GlassButton size="sm" type="button" disabled={pending} aria-pressed={skipped}
        onClick={() => start(async () => setError((await action(!skipped))?.error))}>
        {pending ? '…' : skipped ? 'Eat after all' : 'Skip'}
      </GlassButton>
      {error && <span role="alert" className="text-xs text-[var(--danger)]">{error}</span>}
    </span>
  )
}

/** One to five stars for a meal already served. */
export function RateStars({ action, stars }: { action: (stars: number) => Promise<FormState>; stars: number | null }) {
  const [pending, start] = useTransition()
  const [shown, setShown] = useState(stars)
  const [error, setError] = useState<string>()
  return (
    <span className="inline-flex items-center gap-0.5" role="group" aria-label="Rate this meal">
      {[1, 2, 3, 4, 5].map((n) => (
        <button key={n} type="button" disabled={pending} aria-label={`${n} star${n > 1 ? 's' : ''}`} aria-pressed={shown === n}
          className={`text-lg leading-none ${shown && n <= shown ? 'text-amber-500' : 'text-[var(--muted-ink)]/50 hover:text-amber-300'}`}
          onClick={() => start(async () => { const r = await action(n); if (r?.error) setError(r.error); else setShown(n) })}>★</button>
      ))}
      {error && <span role="alert" className="ml-2 text-xs text-[var(--danger)]">{error}</span>}
    </span>
  )
}

type ScanResult = { ok: true; name: string; hall: string; room: string; note: string | null } | { ok: false; error: string }

/** The counter: scan a student's QR with the camera, or type the code under it. */
export function Scanner({ meals, defaultMeal, action }: {
  meals: { meal: string; name: string }[]; defaultMeal: string; action: (meal: string, code: string) => Promise<ScanResult>
}) {
  const [meal, setMeal] = useState(defaultMeal)
  const [result, setResult] = useState<ScanResult>()
  const [pending, start] = useTransition()
  const [camera, setCamera] = useState<'off' | 'on' | 'unsupported'>('off')
  const video = useRef<HTMLVideoElement>(null)
  const last = useRef({ code: '', at: 0 })
  const submit = (code: string) => {
    if (!code.trim()) return
    start(async () => setResult(await action(meal, code)))
  }
  // The camera loop outlives renders; this always sees the meal picked now.
  const onScan = useEffectEvent(submit)

  useEffect(() => {
    if (camera !== 'on') return
    let stream: MediaStream | undefined, timer: ReturnType<typeof setInterval> | undefined, stopped = false
    ;(async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
        if (stopped || !video.current) return
        video.current.srcObject = stream
        await video.current.play()
        // BarcodeDetector is built into Chrome on Android; elsewhere staff type the code.
        const detector = new (window as unknown as { BarcodeDetector: new (o: object) => { detect: (v: HTMLVideoElement) => Promise<{ rawValue: string }[]> } })
          .BarcodeDetector({ formats: ['qr_code'] })
        timer = setInterval(async () => {
          if (!video.current) return
          const [hit] = await detector.detect(video.current).catch(() => [])
          const now = Date.now()
          if (hit && (hit.rawValue !== last.current.code || now - last.current.at > 4000)) {
            last.current = { code: hit.rawValue, at: now }
            onScan(hit.rawValue)
          }
        }, 300)
      } catch {
        setCamera('unsupported')
      }
    })()
    return () => { stopped = true; clearInterval(timer); stream?.getTracks().forEach((t) => t.stop()) }
  }, [camera])

  const canUseCamera = typeof window !== 'undefined' && 'BarcodeDetector' in window

  return (
    <div className="grid gap-6 md:grid-cols-2">
      <div className="grid content-start gap-4">
        <GlassSelect label={<span className="mono-label">Meal</span>} name="meal" options={meals.map((m) => ({ value: m.meal, label: m.name }))}
          value={meal} onValueChange={(v: string | null) => v && setMeal(v)} className="w-full" />
        <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); const f = e.currentTarget; submit(String(new FormData(f).get('code') ?? '')); f.reset() }}>
          <TextField label="Code under the QR" name="code" autoComplete="off" autoCapitalize="characters" placeholder="e.g. 7F3A92C1" />
          <div><GlassButton type="submit" size="lg" disabled={pending}>{pending ? 'Checking…' : 'Let in'}</GlassButton></div>
        </form>
        {canUseCamera && camera !== 'unsupported' && (
          <div className="grid gap-3">
            <GlassButton type="button" size="md" onClick={() => setCamera(camera === 'on' ? 'off' : 'on')}>{camera === 'on' ? 'Stop camera' : 'Scan with camera'}</GlassButton>
            {camera === 'on' && <video ref={video} muted playsInline className="aspect-square w-full rounded-2xl bg-black object-cover" />}
          </div>
        )}
        {camera === 'unsupported' && <p className="text-sm text-[var(--muted-ink)]">The camera is not available here. Type the code instead.</p>}
      </div>

      <div aria-live="polite" className={`grid min-h-56 place-items-center rounded-3xl border p-8 text-center ${
        !result ? 'border-dashed border-[var(--rule)] text-[var(--muted-ink)]'
          : !result.ok ? 'border-[var(--danger)]/30 bg-[var(--danger-soft)] text-[var(--danger)]'
          : result.note ? 'border-[var(--warn)]/30 bg-[var(--warn-soft)] text-[var(--warn)]' : 'border-[var(--ok)]/30 bg-[var(--ok-soft)] text-[var(--ok)]'}`}>
        {!result ? 'Scan a student’s code to let them in.' : !result.ok ? (
          <div><div className="text-2xl font-semibold">Stop</div><p className="mt-2">{result.error}</p></div>
        ) : (
          <div>
            <div className="text-3xl font-semibold">{result.name}</div>
            <p className="mt-1">{result.hall}, room {result.room}</p>
            <p className="mt-3 text-lg font-medium">{result.note ?? 'Enjoy your meal'}</p>
          </div>
        )}
      </div>
    </div>
  )
}
