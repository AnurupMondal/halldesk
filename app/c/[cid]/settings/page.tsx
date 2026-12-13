import { applyToken } from '@/lib/applications'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { DownloadButton } from '@/components/download-button'
import { GlassButton } from '@/components/liquid-glass'
import { ActionForm, CopyLink, FileField, SelectField, TextField } from '@/components/form'
import { ModuleSwitches } from '@/components/module-switches'
import { Empty, PageTitle, Panel } from '@/components/shell'
import { asMe, loadCollege } from '@/lib/college'
import { listHalls, listPeople, ROLE_NAMES, ROLES } from '@/lib/hall'
import { listMesses } from '@/lib/money'
import { getRules, MEAL_NAMES, MEALS } from '@/lib/meals'
import { setApplicationsAction, addRoomsAction, finishSetup, importRoomsAction, inviteAction, removeMemberAction, saveHallAction, saveModules } from '../actions'
import { saveChequeLayoutAction, saveMessAction } from '../money-actions'
import { saveRulesAction } from '../meal-actions'

const STEPS = [
  { key: 'modules', name: 'Modules' },
  { key: 'halls', name: 'Halls and rooms' },
  { key: 'rules', name: 'Rules' },
  { key: 'people', name: 'People' },
] as const

export default async function Settings({ params, searchParams }: PageProps<'/c/[cid]/settings'>) {
  const { cid } = await params
  const { step: raw } = await searchParams
  const { college, has, on } = await loadCollege(cid)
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
            className={`rounded-full border px-4 py-2 text-sm ${s.key === step ? 'border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)]' : 'border-[var(--rule)] bg-[var(--field)] text-[var(--muted-ink)]'}`}>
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
      {step === 'modules' && on('payouts') && (
        <Panel title="Cheque printing" className="mt-6">
          <p className="mb-4 text-sm text-[var(--muted-ink)]">Payout cheques print on a standard 202 × 92 mm leaf. If your printer places the text off, move it here: positive numbers move right and down.</p>
          <ActionForm action={saveChequeLayoutAction.bind(null, cid)} submit="Save position" tone="plain" className="grid gap-4 sm:grid-cols-2">
            <TextField label="Move right (mm)" name="x" type="number" min={-50} max={50} defaultValue={String(college.cheque_offset_x_mm)} />
            <TextField label="Move down (mm)" name="y" type="number" min={-50} max={50} defaultValue={String(college.cheque_offset_y_mm)} />
          </ActionForm>
        </Panel>
      )}
      {step === 'halls' && <HallsStep cid={cid} messOn={on('mess')} perMeal={college.mess_billing === 'per_meal'} />}
      {step === 'rules' && <RulesStep cid={cid} messOn={on('mess')} leaveOn={on('leave')} />}
      {step === 'people' && <PeopleStep cid={cid} messOn={on('mess')} />}

      <div className="mt-8 flex items-center justify-between border-t border-[var(--rule)] pt-6">
        {index > 0 ? <Link className="text-sm text-[var(--muted-ink)] underline" href={`${base}?step=${STEPS[index - 1].key}`}>← {STEPS[index - 1].name}</Link> : <span />}
        {index < STEPS.length - 1 ? (
          <GlassButton asChild size="lg"><Link href={`${base}?step=${STEPS[index + 1].key}`}>Next: {STEPS[index + 1].name} →</Link></GlassButton>
        ) : setup ? (
          <form action={finishSetup.bind(null, cid)}>
            <GlassButton type="submit" size="lg" material="tinted" className="bg-[var(--accent-fill)] text-white">Finish setup</GlassButton>
          </form>
        ) : <span />}
      </div>
    </>
  )
}

async function HallsStep({ cid, messOn, perMeal }: { cid: string; messOn: boolean; perMeal: boolean }) {
  const { halls, messes } = await asMe(async (db) => ({ halls: await listHalls(db, cid), messes: messOn ? await listMesses(db, cid) : [] }))
  const hallOptions = halls.map((h) => ({ value: h.id, label: h.name }))
  const messOptions = [{ value: 'none', label: 'No mess' }, ...messes.map((m) => ({ value: m.id, label: m.name }))]
  return (
    <div className="grid gap-6">
      {messOn && (
        <Panel title="Messes">
          <p className="mb-4 text-sm text-[var(--muted-ink)]">Every hall eats at one mess; a mess can serve several halls. {perMeal ? 'The college bills per meal: residents pay the meal rate for each meal not skipped and not on leave.' : 'The monthly rate is each resident’s starting mess charge.'}</p>
          {messes.map((m) => (
            <ActionForm key={m.id} action={saveMessAction.bind(null, cid, m.id)} submit="Save mess" tone="plain" className="mb-4 grid gap-4 border-b border-[var(--rule)] pb-4 md:grid-cols-3 md:items-end">
              <TextField label={`Name · serves ${m.halls.join(', ') || 'no hall yet'}`} name="name" defaultValue={m.name} required />
              <TextField label="Monthly rate (₹)" name="monthly_rate" type="number" min={0} step="1" defaultValue={String(m.monthly_rate)} />
              <TextField label="Cheque payee" name="payee_name" defaultValue={m.payee_name ?? ''} placeholder="Caterer’s name on the cheque" />
              {perMeal && <MealRates rates={m.meal_rates ?? {}} />}
            </ActionForm>
          ))}
          <ActionForm action={saveMessAction.bind(null, cid, undefined)} submit="Add mess" className="grid gap-4 md:grid-cols-3 md:items-end">
            <TextField label="New mess name" name="name" required placeholder="e.g. Central Mess" />
            <TextField label="Monthly rate (₹)" name="monthly_rate" type="number" min={0} step="1" placeholder="0" />
            <TextField label="Cheque payee" name="payee_name" placeholder="Caterer’s name on the cheque" />
            {perMeal && <MealRates rates={{}} />}
          </ActionForm>
        </Panel>
      )}
      {halls.length ? halls.map((h) => (
        <Panel key={h.id}>
          <div className="mb-4 flex items-baseline justify-between">
            <h2 className="text-lg font-semibold">{h.name}</h2>
            <span className="mono-label">{h.rooms} rooms · {h.beds} beds · {h.occupied} occupied</span>
          </div>
          <ActionForm action={saveHallAction.bind(null, cid, h.id)} submit="Save hall" tone="plain" className={`grid gap-4 md:items-end ${messOn ? 'md:grid-cols-5' : 'md:grid-cols-4'}`}>
            <TextField label="Name" name="name" defaultValue={h.name} required />
            <TextField label="Single room rent (₹/month)" name="rent_single" type="number" min={0} step="1" defaultValue={String(h.rent_single)} />
            <TextField label="Twin room rent (₹/month)" name="rent_twin" type="number" min={0} step="1" defaultValue={String(h.rent_twin)} />
            <TextField label="Amenity charge (₹/month)" name="amenity_charge" type="number" min={0} step="1" defaultValue={String(h.amenity_charge)} />
            {messOn && <SelectField label="Eats at" name="mess" options={messOptions} defaultValue={h.mess_id ?? 'none'} />}
          </ActionForm>
        </Panel>
      )) : <Empty>No halls yet. Add the first one below.</Empty>}

      <div className="grid gap-6 md:grid-cols-2">
        <Panel title="Add a hall">
          <ActionForm action={saveHallAction.bind(null, cid, undefined)} submit="Add hall">
            <TextField label="Name" name="name" required placeholder="e.g. Nilgiri Hall" />
            <div className="grid grid-cols-3 gap-3">
              <TextField label="Single rent ₹" name="rent_single" type="number" min={0} placeholder="0" />
              <TextField label="Twin rent ₹" name="rent_twin" type="number" min={0} placeholder="0" />
              <TextField label="Amenities ₹" name="amenity_charge" type="number" min={0} placeholder="0" />
            </div>
            {messOn && messes.length > 0 && <SelectField label="Eats at" name="mess" options={messOptions} defaultValue="none" />}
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

async function RulesStep({ cid, messOn, leaveOn }: { cid: string; messOn: boolean; leaveOn: boolean }) {
  if (!messOn && !leaveOn) return <Empty>Nothing to set here yet. Rules appear when Mess or Leave is switched on.</Empty>
  const r = await asMe((db) => getRules(db, cid))
  return (
    <Panel>
      <ActionForm action={saveRulesAction.bind(null, cid)} submit="Save rules">
        {messOn && (
          <>
            <h2 className="text-lg font-semibold">Meals</h2>
            <p className="-mt-2 text-sm text-[var(--muted-ink)]">When each meal is served. Leave a meal empty if your mess does not serve it.</p>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {MEALS.map((m) => <TextField key={m} label={MEAL_NAMES[m]} name={`time_${m}`} type="time" defaultValue={r.meal_times[m] ?? ''} />)}
            </div>
            <TextField label="Students can skip a meal until this many hours before it" name="skip_cutoff_hours" type="number" min={0} max={48} defaultValue={String(r.skip_cutoff_hours)} />
            <SelectField label="How the mess is billed" name="mess_billing" defaultValue={r.mess_billing}
              options={[{ value: 'monthly', label: 'A monthly rate, less a rebate for leave' }, { value: 'per_meal', label: 'Per meal: every meal not skipped and not on leave' }]} />
            <p className="-mt-2 text-sm text-[var(--muted-ink)]">Per meal bills a meal whether or not it was scanned, because it was cooked. Set each mess’s meal rates under Halls and rooms.</p>
          </>
        )}
        {leaveOn && (
          <>
            <h2 className="mt-4 text-lg font-semibold">Leave</h2>
            <SelectField label="A parent must agree before the warden approves" name="parent" defaultValue={r.leave_parent_approval ? 'yes' : 'no'}
              options={[{ value: 'no', label: 'No, the warden decides' }, { value: 'yes', label: 'Yes, by an emailed link' }]} />
          </>
        )}
        {messOn && leaveOn && r.mess_billing === 'monthly' && (
          <>
            <h2 className="mt-4 text-lg font-semibold">Mess rebate for leave</h2>
            <p className="-mt-2 text-sm text-[var(--muted-ink)]">Taken off the next mess bill for approved leave. Early or late returns correct it.</p>
            <div className="grid gap-3 md:grid-cols-3">
              <TextField label="Only for leave of at least (days)" name="rebate_min_days" type="number" min={1} defaultValue={String(r.rebate_min_days)} />
              <TextField label="Rebate per day (₹)" name="rebate_per_day" type="number" min={0} step="1" defaultValue={String(r.rebate_per_day)} />
              <TextField label="At most this many days a month" name="rebate_cap_days" type="number" min={1} defaultValue={r.rebate_cap_days ? String(r.rebate_cap_days) : ''} placeholder="No cap" />
            </div>
          </>
        )}
      </ActionForm>
    </Panel>
  )
}

async function PeopleStep({ cid, messOn }: { cid: string; messOn: boolean }) {
  const { members, invites, halls, messes, applyAt } = await asMe(async (db) => ({
    ...(await listPeople(db, cid)), halls: await listHalls(db, cid), messes: messOn ? await listMesses(db, cid) : [], applyAt: await applyToken(db, cid),
  }))
  const origin = process.env.BETTER_AUTH_URL ?? 'http://localhost:3000'
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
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
          <SelectField label="Role" name="role" options={ROLES.filter((r) => r !== 'student' && (messOn || r !== 'mess_manager')).map((r) => ({ value: r, label: ROLE_NAMES[r] }))} defaultValue="hall_warden" />
          <SelectField label="Hall (for wardens and clerks)" name="hall" options={halls.map((h) => ({ value: h.id, label: h.name }))} placeholder="Choose a hall" />
          {messOn && <SelectField label="Mess (for mess managers)" name="mess" options={messes.map((m) => ({ value: m.id, label: m.name }))} placeholder="Choose a mess" />}
        </ActionForm>
      </Panel>
      <Panel title="Your college's data" className="md:col-span-2">
        <p className="mb-4 text-sm text-[var(--muted-ink)]">Download everything HallDesk holds for this college as one JSON file, to keep as a backup or to take elsewhere. Photos, bills and link secrets are left out.</p>
        <DownloadButton href={`/c/${cid}/settings/export`}>Download all data</DownloadButton>
      </Panel>
      <Panel title="Online applications" className="md:col-span-2">
        <p className="mb-4 text-sm text-[var(--muted-ink)]">Let new students apply for a hall seat with a link: they sign in, fill a short form, and you or a hall clerk admit or decline them on the Students page. Closing applications stops the link working.</p>
        {applyAt ? (
          <div className="grid gap-3">
            <CopyLink url={`${origin}/apply/${applyAt}`} />
            <ActionForm action={setApplicationsAction.bind(null, cid, false)} submit="Close applications" tone="plain" />
          </div>
        ) : <ActionForm action={setApplicationsAction.bind(null, cid, true)} submit="Open applications" />}
      </Panel>
    </div>
  )
}

function MealRates({ rates }: { rates: Partial<Record<string, number>> }) {
  return (
    <div className="grid grid-cols-2 gap-3 md:col-span-3 md:grid-cols-4">
      {MEALS.map((m) => <TextField key={m} label={`${MEAL_NAMES[m]} (₹ a meal)`} name={`rate_${m}`} type="number" min={0} step="0.5" defaultValue={rates[m] != null ? String(rates[m]) : ''} />)}
    </div>
  )
}
