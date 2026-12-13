'use server'

import { revalidatePath } from 'next/cache'
import type { FormState } from '@/components/form'
import { applyForHall, withdrawApplication } from '@/lib/applications'
import { withUser } from '@/lib/db'
import { friendly } from '@/lib/hall'
import { requireUser } from '@/lib/session'

const text = (d: FormData, k: string) => String(d.get(k) ?? '').trim()

export async function applyAction(token: string, _: FormState, d: FormData): Promise<FormState> {
  const user = await requireUser(`/apply/${token}`)
  if (!text(d, 'name')) return { error: 'Give your full name' }
  try {
    await withUser(user.id, 'web', (db) => applyForHall(db, token, {
      name: text(d, 'name'), phone: text(d, 'phone'), parent_email: text(d, 'parent_email'), address: text(d, 'address'), preference: text(d, 'preference'), note: text(d, 'note'),
    }))
  } catch (e) {
    return { error: friendly(e).message }
  }
  revalidatePath(`/apply/${token}`)
  return { ok: 'Sent. The hall office will reply here.' }
}

export async function withdrawApplicationAction(token: string, id: string): Promise<FormState> {
  const user = await requireUser(`/apply/${token}`)
  try {
    await withUser(user.id, 'web', (db) => withdrawApplication(db, id))
  } catch (e) {
    return { error: friendly(e).message }
  }
  revalidatePath(`/apply/${token}`)
  return { ok: 'Withdrawn.' }
}
