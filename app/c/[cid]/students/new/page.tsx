import { notFound } from 'next/navigation'
import { ActionForm, FileField, SelectField, TextArea, TextField } from '@/components/form'
import { PageTitle, Panel } from '@/components/shell'
import { asMe, loadCollege } from '@/lib/college'
import { listRooms } from '@/lib/hall'
import { admitAction } from '../../actions'

export default async function Admit({ params }: PageProps<'/c/[cid]/students/new'>) {
  const { cid } = await params
  const { canAdmit, hallIds } = await loadCollege(cid)
  if (!canAdmit) notFound()
  const rooms = await asMe((db) => listRooms(db, cid, { vacantOnly: true }))
  const mine = hallIds.length ? rooms.filter((r) => hallIds.includes(r.hall_id)) : rooms

  return (
    <>
      <PageTitle label="Admission" light="Admit a" bold="student">
        They get an invite link to create their account. You can allot a room now or later.
      </PageTitle>
      <Panel className="max-w-3xl">
        <ActionForm action={admitAction.bind(null, cid)} submit="Admit student" className="grid gap-5 md:grid-cols-2">
          <TextField label="Admission note reference" name="admission_note_ref" placeholder="From the admission unit" />
          <TextField label="Full name" name="name" required autoComplete="off" />
          <TextField label="Student email" name="email" type="email" required />
          <TextField label="Contact number" name="contact_number" type="tel" pattern="[0-9 +()-]{7,}" />
          <TextField label="Parent email (for leave approval)" name="parent_email" type="email" />
          <FileField label="Photograph" name="photo" accept="image/jpeg,image/png,image/webp" hint="JPEG, PNG or WebP, up to 2 MB." />
          <div className="md:col-span-2"><TextArea label="Permanent address" name="permanent_address" /></div>
          <div className="md:col-span-2">
            <SelectField label="Allot a room now (optional)" name="room" placeholder={mine.length ? 'Choose a vacant room' : 'No vacant rooms'}
              options={mine.map((r) => ({ value: r.id, label: `${r.hall} · ${r.number} · ${r.type} · ${r.capacity - r.taken} free` }))} />
          </div>
        </ActionForm>
      </Panel>
    </>
  )
}
