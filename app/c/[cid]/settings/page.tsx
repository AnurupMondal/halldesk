import Link from 'next/link'
import { notFound } from 'next/navigation'
import { GlassButton } from '@/components/liquid-glass'
import { ActionForm, CopyLink, FileField, SelectField, TextField } from '@/components/form'
import { ModuleSwitches } from '@/components/module-switches'
import { Empty, PageTitle, Panel } from '@/components/shell'
import { asMe, loadCollege } from '@/lib/college'
import { listHalls, listPeople, ROLE_NAMES, ROLES } from '@/lib/hall'
import { addRoomsAction, finishSetup, importRoomsAction, inviteAction, removeMemberAction, saveHallAction, saveModules } from '../actions'

const STEPS = [
  { key: 'modules', name: 'Modules' },
  { key: 'halls', name: 'Halls and rooms' },
  { key: 'people', name: 'People' },
] as const

export default async function Settings({ params, searchParams }: PageProps<'/c/[cid]/settings'>) {
  const { cid } = await params
  const { step: raw } = await searchParams
  const { college, has } = await loadCollege(cid)
  if (!has('admin')) notFound()
  const step = STEPS.find((s) => s.key === raw)?.key ?? 'modules'
  const index = STEPS.findIndex((s) => s.key === step)
  const setup = !college.setup_done
  const base = `/c/${cid}/settings`

  return (
    <>
      <PageTitle label={setup ? `Setup · step ${index + 1} of ${STEPS.length}` : 'Settings'} light={setup ? 'Set up' : 'Settings for'} bold={college.name}>
        {setup ? 'Choose what you use, add your halls, and invite the people who run them. Everything here can be changed later.' : null}
      </PageTitle>

      <nav className="mb-8 flex flex-wrap gap-2" aria-label="Settings sections">
        {STEPS.map((s, i) => (
          <Link key={s.key} href={`${base}?step=${s.key}`} aria-current={s.key === step ? 'step' : undefined}
            className={`rounded-full border px-4 py-2 text-sm ${s.key === step ? 'border-[var(--ink)] bg-[var(--ink)] text-white' : 'border-[var(--rule)] bg-white/70 text-[var(--muted-ink)]'}`}>
            <span className="font-mono text-xs opacity-70">0{i + 1}</span> {s.name}
          </Link>
        ))}
      </nav>

      {step === 'modules' && (
        <Panel>
          <ActionForm action={saveModules.bind(null, cid)} submit="Save modules">
            <TextField label="College name" name="name" defaultValue={college.name} required />
            <ModuleSwitches initial={college.modules} />
          </ActionForm>
        </Panel>
      )}
      {step === 'halls' && <HallsStep cid={cid} />}
      {step === 'people' && <PeopleStep cid={cid} />}

      <div className="mt-8 flex items-center justify-between border-t border-[var(--rule)] pt-6">
        {index > 0 ? <Link className="text-sm text-[var(--muted-ink)] underline" href={`${base}?step=${STEPS[index - 1].key}`}>← {STEPS[index - 1].name}</Link> : <span />}
        {index < STEPS.length - 1 ? (
          <GlassButton asChild size="lg"><Link href={`${base}?step=${STEPS[index + 1].key}`}>Next: {STEPS[index + 1].name} →</Link></GlassButton>
        ) : setup ? (
          <form action={finishSetup.bind(null, cid)}>
            <GlassButton type="submit" size="lg" material="tinted" className="bg-[var(--accent-ink)] text-white">Finish setup</GlassButton>
          </form>
        ) : <span />}
      </div>
    </>
  )
}

async function HallsStep({ cid }: { cid: string }) {
  const halls = await asMe((db) => listHalls(db, cid))
  const hallOptions = halls.map((h) => ({ value: h.id, label: h.name }))
  return (
    <div className="grid gap-6">
      {halls.length ? halls.map((h) => (
        <Panel key={h.id}>
          <div className="mb-4 flex items-baseline justify-between">
            <h2 className="text-lg font-semibold">{h.name}</h2>
            <span className="mono-label">{h.rooms} rooms · {h.beds} beds · {h.occupied} occupied</span>
          </div>
          <ActionForm action={saveHallAction.bind(null, cid, h.id)} submit="Save hall" tone="plain" className="grid gap-4 md:grid-cols-4 md:items-end">
            <TextField label="Name" name="name" defaultValue={h.name} required />
            <TextField label="Single room rent (₹/month)" name="rent_single" type="number" min={0} step="1" defaultValue={String(h.rent_single)} />
            <TextField label="Twin room rent (₹/month)" name="rent_twin" type="number" min={0} step="1" defaultValue={String(h.rent_twin)} />
            <TextField label="Amenity charge (₹/month)" name="amenity_charge" type="number" min={0} step="1" defaultValue={String(h.amenity_charge)} />
          </ActionForm>
        </Panel>
      )) : <Empty>No halls yet. Add the first one below.</Empty>}

      <div className="grid gap-6 md:grid-cols-2">
        <Panel title="Add a hall">
          <ActionForm action={saveHallAction.bind(null, cid, undefined)} submit="Add hall">
            <TextField label="Name" name="name" required placeholder="e.g. Nilgiri Hall" />
            <div className="grid grid-cols-3 gap-3">
              <TextField label="Single rent ₹" name="rent_single" type="number" min={0} defaultValue="0" />
              <TextField label="Twin rent ₹" name="rent_twin" type="number" min={0} defaultValue="0" />
              <TextField label="Amenities ₹" name="amenity_charge" type="number" min={0} defaultValue="0" />
            </div>
          </ActionForm>
        </Panel>
        <Panel title="Add rooms">
          {halls.length ? (
            <ActionForm action={addRoomsAction.bind(null, cid)} submit="Add rooms">
              <SelectField label="Hall" name="hall" options={hallOptions} defaultValue={halls[0].id} />
              <TextField label="Room numbers" name="range" required placeholder="101-140, or G1, G2, G5-G9" />
              <SelectField label="Type" name="type" options={[{ value: 'twin', label: 'Twin sharing' }, { value: 'single', label: 'Single' }]} defaultValue="twin" />
            </ActionForm>
          ) : <Empty>Add a hall first.</Empty>}
        </Panel>
      </div>

      {halls.length > 0 && (
        <Panel title="Import rooms from a spreadsheet">
          <ActionForm action={importRoomsAction.bind(null, cid)} submit="Import rooms" tone="plain">
            <FileField label="CSV file" name="file" accept=".csv,text/csv" hint="Columns: hall, room, type (single or twin). Halls must already exist; rooms already there are skipped." />
          </ActionForm>
        </Panel>
      )}
    </div>
  )
}

async function PeopleStep({ cid }: { cid: string }) {
  const { members, invites, halls } = await asMe(async (db) => ({ ...(await listPeople(db, cid)), halls: await listHalls(db, cid) }))
  const origin = process.env.BETTER_AUTH_URL ?? 'http://localhost:3000'
  return (
    <div className="grid gap-6 md:grid-cols-[1.3fr_1fr]">
      <Panel title="People">
        <ul>
          {members.map((m) => (
            <li key={m.id} className="flex items-center justify-between gap-4 border-t border-[var(--rule)] py-3">
              <div>
                <div className="font-medium">{m.name ?? m.email}</div>
                <div className="mono-label">{ROLE_NAMES[m.role]}{m.hall ? ` · ${m.hall}` : ''} · {m.email}</div>
              </div>
              {m.role !== 'admin' && (
                <form action={async () => { 'use server'; await removeMemberAction(cid, m.id) }}>
                  <GlassButton type="submit" size="sm">Remove</GlassButton>
                </form>
              )}
            </li>
          ))}
        </ul>
        {invites.length > 0 && (
          <>
            <h3 className="mb-2 mt-6 font-semibold">Waiting to accept</h3>
            <ul>
              {invites.map((i) => (
                <li key={i.id} className="border-t border-[var(--rule)] py-3">
                  <div className="text-sm">{i.email} <span className="mono-label">· {ROLE_NAMES[i.role]}{i.hall ? ` · ${i.hall}` : ''}</span></div>
                  <CopyLink url={`${origin}/invite/${i.token}`} />
                </li>
              ))}
            </ul>
          </>
        )}
      </Panel>
      <Panel title="Invite someone">
        <p className="mb-4 text-sm text-[var(--muted-ink)]">Students get their invite when they are admitted. Here you invite the people who run the halls.</p>
        <ActionForm action={inviteAction.bind(null, cid)} submit="Create invite">
          <TextField label="Email" name="email" type="email" required />
          <SelectField label="Role" name="role" options={ROLES.filter((r) => r !== 'student').map((r) => ({ value: r, label: ROLE_NAMES[r] }))} defaultValue="hall_warden" />
          <SelectField label="Hall (for wardens and clerks)" name="hall" options={halls.map((h) => ({ value: h.id, label: h.name }))} placeholder="Choose a hall" />
        </ActionForm>
      </Panel>
    </div>
  )
}
