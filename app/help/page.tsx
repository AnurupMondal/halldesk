import type { Metadata } from 'next'
import { PageTitle, Panel } from '@/components/shell'
import { TopBar } from '@/components/top-bar'
import { requireUser } from '@/lib/session'

export const metadata: Metadata = { title: 'HallDesk · help' }

// Where things are, by role. Kept short: each line is a task and the place to do it.
const ROLES: { title: string; who: string; items: [string, string][] }[] = [
  {
    title: 'Student', who: 'Anyone admitted to a hall',
    items: [
      ['See your room, dues and receipts', 'Overview'],
      ['Skip a meal or rate one; show your QR at the counter', 'Meals'],
      ['Ask for leave', 'Leave. If your college asks, your parent approves by a link first, then the warden.'],
      ['Report a broken fan or a mess problem', 'Complaints, with a photo if it helps'],
      ['Ask to change room', 'Overview → Your room → Ask to change room'],
      ['Book the guest room for family', 'Hall life → Guest rooms'],
      ['Tell the gate whom to expect', 'Hall life → Visitors'],
      ['Let a parent see how you are doing', 'Overview → Share with a parent (a link that works 30 days)'],
      ['Print your ID card or allotment letter', 'Overview → Your room'],
      ['Download everything the hall holds about you', 'Overview → Your contact details'],
      ['Switch between light and dark', 'The button next to Sign out: Auto follows your device, then Light, then Dark'],
    ],
  },
  {
    title: 'Hall clerk and warden', who: 'Run one hall',
    items: [
      ['Admit a student, or a whole list from a spreadsheet', 'Students → Admit a student; the spreadsheet import is on the Students page'],
      ['Admit online applicants', 'Students → Applications (the admin opens applications in Settings → People)'],
      ['Allot, move or vacate', 'A student’s page; Students → Allot several at the start of term, Vacate several at the end'],
      ['Take a room out of service for repairs', 'Occupancy → Rooms out of service'],
      ['See a room’s history and list what it is handed over with', 'Occupancy → click the room'],
      ['Night roll call and the late-entry register', 'Roll call'],
      ['Approve leave; mark students out and back', 'Leave'],
      ['Send a worker to a complaint and report what was done', 'Complaints → the complaint (wardens; mess managers for mess complaints)'],
      ['Record a payment and print the receipt', 'A student’s page → Record payment'],
      ['Remind everyone who owes', 'Dues → Reminder slips (print, or email from your own mail)'],
      ['Sign visitors in and out', 'Hall life → Visitors'],
      ['Post a notice residents must confirm', 'Hall life → tick “Residents must confirm”'],
      ['Start the day', 'Overview → Print the morning report'],
    ],
  },
  {
    title: 'Mess manager', who: 'Runs a mess for the caterer',
    items: [
      ['Today’s numbers, by meal and by diet', 'Mess → Headcount'],
      ['Scan students at the counter', 'Mess → Counter'],
      ['Set the weekly menu', 'Mess → Menu'],
      ['Record groceries received and issued; see what is running low', 'Mess → Store'],
      ['Put today’s menu and numbers on a TV at the entrance', 'Mess → Headcount → Open the entrance screen'],
      ['See the scorecard and share it with another college', 'Mess → Scorecard'],
    ],
  },
  {
    title: 'Admin and controlling warden', who: 'Set up and oversee the college',
    items: [
      ['Switch modules on or off; halls, rooms, rules', 'Settings'],
      ['Invite wardens, clerks and mess managers', 'Settings → People'],
      ['Run the monthly room bill; finalise the mess bill', 'Dues for rent and amenities; Mess for the mess bill'],
      ['Payroll, grants and expenses, mess payouts', 'Payroll, Grants, Payouts (two people: one prepares, another approves)'],
      ['Statements for audit', 'Reports'],
      ['Run a catering tender and compare bids', 'Mess → Tenders'],
      ['Book the common room or a court', 'Hall life → Facilities'],
      ['Log a parcel or see one waiting for you', 'Hall life → Parcels'],
      ['Download all your college’s data', 'Settings → People → Your college’s data'],
      ['Plan and print the staff duty roster', 'Payroll → Staff and leave days → Weekly duty roster'],
      ['Plan water tank cleaning, fire checks and other upkeep', 'Occupancy → Preventive upkeep'],
      ['Record a room inspection on your rounds', 'Occupancy → the room'],
      ['A month in each hall for the wardens’ meeting', 'Reports → Month in the halls'],
      ['Who changed what, and whether a person or an agent did it', 'Audit log'],
      ['Erase a former student’s personal details', 'Their page, once they have left and owe nothing'],
    ],
  },
]

export default async function Help() {
  const user = await requireUser('/help')
  return (
    <>
      <TopBar user={user} />
      <main className="mx-auto w-full max-w-6xl px-6 py-12">
        <PageTitle label="Help" light="Where to" bold="find things">
          Each line is a task and where to do it. You only see the parts your role and your college’s switched-on modules allow. Any of it can also be done by an AI agent you connect (see AI agents).
        </PageTitle>
        <div className="grid gap-6 md:grid-cols-2">
          {ROLES.map((r) => (
            <Panel key={r.title} title={r.title}>
              <p className="mono-label mb-3">{r.who}</p>
              <dl>
                {r.items.map(([task, where]) => (
                  <div key={task} className="grid gap-1 border-t border-[var(--rule)] py-2.5 sm:grid-cols-[1fr_1fr] sm:gap-4">
                    <dt className="text-[15px]">{task}</dt>
                    <dd className="text-sm text-[var(--muted-ink)]">{where}</dd>
                  </div>
                ))}
              </dl>
            </Panel>
          ))}
        </div>
      </main>
    </>
  )
}
