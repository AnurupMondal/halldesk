'use server'

import { revalidatePath } from 'next/cache'
import type { FormState } from '@/components/form'
import { asSystem } from '@/lib/db'
import { friendly } from '@/lib/hall'
import { parentDecide } from '@/lib/meals'

export async function parentDecideAction(token: string, approve: boolean): Promise<FormState> {
  try {
    await asSystem((c) => parentDecide(c, token, approve))
    revalidatePath(`/parent/leave/${token}`)
    return { ok: 'Thank you.' }
  } catch (e) {
    return { error: friendly(e).message }
  }
}
