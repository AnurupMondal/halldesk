'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import type { FormState } from '@/components/form'
import { asMe, loadCollege } from '@/lib/college'
import * as hall from '@/lib/hall'
import * as complaints from '@/lib/complaints'

const text = (d: FormData, k: string) => String(d.get(k) ?? '').trim()

export async function fileComplaintAction(cid: string, _: FormState, d: FormData): Promise<FormState> {
  let id: string
  try {
    const photo = d.get('photo')
    let buf: Buffer | undefined, type: string | undefined
    if (photo instanceof File && photo.size) {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(photo.type)) return { error: 'The photo must be a JPEG, PNG or WebP image' }
      if (photo.size > 2 * 1024 * 1024) return { error: 'The photo must be 2 MB or smaller' }
      buf = Buffer.from(await photo.arrayBuffer()); type = photo.type
    }
    id = await asMe((db) => complaints.fileComplaint(db, cid, { category: text(d, 'category'), title: text(d, 'title'), details: text(d, 'details'), photo: buf, photo_type: type }))
  } catch (e) {
    return { error: hall.friendly(e).message }
  }
  revalidatePath(`/c/${cid}/complaints`)
  redirect(`/c/${cid}/complaints/${id}`)
}

export async function postAtrAction(cid: string, id: string, _: FormState, d: FormData): Promise<FormState> {
  try {
    await asMe((db) => complaints.postAtr(db, id, text(d, 'body'), text(d, 'status')))
    revalidatePath(`/c/${cid}/complaints`, 'layout')
    return { ok: 'Report posted. The student can see it now.' }
  } catch (e) {
    return { error: hall.friendly(e).message }
  }
}

export async function assignComplaintAction(cid: string, id: string, _: FormState, d: FormData): Promise<FormState> {
  try {
    if (!(await loadCollege(cid)).on('complaints')) return { error: 'The complaints module is switched off for this college' }
    await asMe((db) => complaints.assignComplaint(db, id, text(d, 'who')))
    revalidatePath(`/c/${cid}/complaints`, 'layout')
    return { ok: 'Assigned. The student can see who is fixing it.' }
  } catch (e) {
    return { error: hall.friendly(e).message }
  }
}
