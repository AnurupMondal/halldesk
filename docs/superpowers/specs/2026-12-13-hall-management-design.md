# Hall Management System: design

Date: 2026-12-13. Status: awaiting approval.

Lines marked **(my call)** are choices Claude made that the owner has not confirmed.

## Intent

One web app a college uses to run its halls of residence and its messes, for
students, the hall office, the Hall Management Center (HMC) and the mess
managers (caterers).

Why: existing hostel products cover the basics (rooms, fees, leave, menus,
QR scan at the counter). None of the ones surveyed covered the HMC accounts
side (grants, daily-wage payroll, petty expenses, audit statements), tied an
approved leave to a mess rebate, or held caterers to account. This system
does all three, and lets people use it through their own AI agents.

## Goals

- Every feature in the owner's HMC spec (listed under Modules).
- A daily mess loop: students skip meals or go on leave, the mess manager
  sees real headcount, bills work themselves out.
- Approved leave credits the mess rebate automatically.
- First-time setup by the college admin: choose modules, enter the
  college's own rules. No code change per college.
- An MCP server, so any account holder can connect an AI agent that acts
  as them.
- Money records that resist fraud and stand up to audit.

## Non-goals (first version)

- Native mobile apps. The web app is phone-first instead.
- Hardware: turnstiles, biometric or face scanners.
- Links to a college's existing ERP or student records system.
- SMS or WhatsApp messages (email only at first).
- Tenders and cost-per-plate comparison between colleges. The data model
  allows them later; nothing is built for them now.

## Anti-goals

- An agent, or any user, seeing or changing something its owner's role
  does not allow.
- A money entry that can be edited or deleted without trace.
- A switched-off module that leaves broken screens or wrong bills.
- A setup so long the admin gives up before finishing.

## Constraints

- React with shadcn and Liquid Glass UI components, copied verbatim and
  customised only through props and classes (owner's standing preference).
  Visual direction references https://www.agooddesigner.in/.
- Phone-first for students and the counter scan; desktop for office work.
- Holds personal data (address, phone, photograph) and money, so access
  rules are enforced in the database, not only in the screens.
- Complaints can be filed at any hour.
- India first: rupees, amounts in words using lakh and crore, and an
  April to March financial year by default (changeable at setup). **(my call)**

## Approaches

1. **One app, modules as switches (chosen).** One database and one set of
   permission rules shared by the screens and the agent connection. The
   links between modules (leave to rebate, mess charge to dues, payroll to
   grant spending) are plain queries.
2. **Separate apps for hostel, mess and accounts.** Each is simpler alone,
   but the links between them become integration work, and the links are
   the reason this product exists.
3. **Extend OpenEduCat's open-source hostel module.** Basics come free, but
   the accounts side, the daily mess loop and the agent connection would be
   bolted onto another product's design and stack, and the owner's UI
   preferences could not apply.

The owner chose 1 ("One app").

## Colleges and tenancy

One hosted app serves many colleges. Every record belongs to one college and
no college can see another's data. **(my call)** The owner asked to keep the
cross-college ideas, which need this, and retrofitting it later is costly.
A person signs up, creates their college, and becomes its admin.

Halls and messes: every hall is served by exactly one mess, and a mess may
serve one hall or several. Students eat at their hall's mess. **(my call)**
Headcount and mess charges are kept per mess with a subtotal per hall.

Accounts: everyone signs in with an email address. Admitting a student (or
importing one from CSV) creates their account and emails them an invite.
**(my call)**

## Roles

| Role | Scope | Main jobs |
|---|---|---|
| College admin | whole college | setup, modules, rules, user accounts |
| Controlling warden (HMC) | all halls | occupancy, grants, approvals, consolidated accounts |
| Hall warden | own hall | occupancy, leave approval, complaints and ATRs, spending, statements |
| Hall clerk | own hall | admission, allotment, payments at the office, staff leave, petty expenses |
| Mess manager | own mess | menu, headcount, counter scan, mess charges, extras |
| Student | self | dues, meals, leave, complaints, ratings |

One person can hold more than one role. Parents and staff (attendants,
gardeners) do not get accounts. **(my call)** A parent approves leave through
a one-time emailed link.

## First-time setup

A wizard the college admin completes once; everything in it stays editable
under Settings.

1. College name and the admin's account.
2. Modules: a list with a switch each and a one-line description.
3. Halls: name, rooms, room type (single or twin), rent per room type,
   amenity charge. Rooms and students can be imported from a CSV file.
4. Rules for the modules switched on: meal times and skip cutoff, rebate
   rule, who approves leave, whether a parent must approve, daily-wage
   defaults.
5. Invite wardens, clerks and mess managers by email.

Defaults are filled in so the wizard can be finished in minutes. **(my call)**

Module behaviour:

- Core is always on: halls, rooms, people, roles, the audit log.
- Switching a module off hides its screens, its agent tools and its
  charges. Its data is kept, and comes back if it is switched on again.
- A module that needs another says so and switches it on with consent
  (payouts need charges and mess; reports need at least one money module).

## Modules

### 1. Admission and allotment
- Clerk records: admission note reference, name, permanent address,
  contact number, photograph, the student's email, and a parent's email
  when the college requires parent approval for leave.
- Clerk allots a hall and room; capacity (single or twin) is enforced.
- Printable allotment letter.
- Room changes and vacating keep history.
- Occupancy: hall warden sees own hall; controlling warden sees all halls.

### 2. Charges and payments
- Monthly dues = room rent (by hall and room type) + amenity charge (fixed
  per hall) + mess charge.
- A monthly bill run per hall produces each student's dues. A student
  admitted mid-month pays rent by the day. **(my call)**
- The clerk records payments made at the hall office (cash, cheque or bank
  transfer reference) and issues a numbered receipt.
- Unpaid dues carry forward. A payment clears the oldest month first; a
  part-payment within a month is split across rent, amenity and mess in
  proportion to what is owed on each. **(my call)**
- Online payment needs a payment provider account. It is a later piece;
  the provider is the owner's choice when that piece is planned.

### 3. Mess
- Mess manager publishes the weekly menu.
- Student can skip any meal until the cutoff set at setup.
- Student shows a QR code on their phone; mess staff scan it at the
  counter. One scan per student per meal.
- Headcount for each meal over the next seven days = residents entitled to
  eat, minus skips, minus those on leave.
- Monthly mess charge is worked out from the college's rule, then the mess
  manager reviews it, may adjust any student's figure with a reason, and
  finalises it. Finalising posts it to dues.
- Default rule: a fixed monthly rate, reduced only by leave rebates. A
  skipped meal improves headcount but does not reduce the bill. **(my call)**
  The college can instead choose a per-meal rate at setup; it then bills
  every meal the student did not skip and was not on leave for, scanned or
  not, because that meal was cooked for them. **(my call)**
- If daily tracking is switched off, the mess manager simply types each
  student's monthly charge, as the HMC spec describes.
- Extras and guest meals: priced items added to a student's bill at the
  counter.
- Students rate a meal from 1 to 5 with an optional comment.

### 4. Leave and gate pass
- Student applies with dates and a reason.
- If the college requires it, a parent approves through an emailed link.
- Warden approves or rejects.
- An approved leave shows as a pass on the student's phone; the hall
  office marks the student out and back in.
- If Mess is on: meals in the leave period are skipped automatically and
  the rebate is credited under the college's rule. The rule has three
  settings: the minimum number of consecutive days of leave, the rebate
  per day, and an optional cap on rebate days per month. **(my call)** An
  early or late return corrects both.

### 5. Complaints
- Student files a complaint at any hour: repair (lights, taps, water
  filter, room), staff behaviour (attendants, mess staff), or other, with
  an optional photo.
- Status: open, in progress, closed.
- Warden posts one or more Action Taken Reports; the student sees them.
  ATRs are printable.
- Staff-behaviour complaints are visible only to wardens, never to the
  mess manager. **(my call)**

### 6. Staff and payroll
- Add staff with name, job, hall and daily pay; remove them when they leave.
- Clerk records each staff member's leave days.
- Monthly payroll = daily pay × days worked, where days worked is the
  calendar days in the month minus recorded leave days. All leave is
  unpaid, as the HMC spec's per-day pay implies. One consolidated list
  for all halls.
- Printable salary cheques.

### 7. Grants and expenses
- Controlling warden records the annual grant and distributes it among
  halls.
- Wardens record spending against their hall's share. Salaries from
  payroll count against it automatically.
- Clerk records petty expenses (repairs, newspaper and magazine
  subscriptions) with category, amount, date and an optional bill photo.
- Spending beyond a hall's share is recorded but flagged to the
  controlling warden, not blocked. **(my call)** The books must show what
  actually happened.

### 8. Mess manager payouts
- Per mess per month, with a subtotal per hall: total mess charges
  collected, meaning money actually received from students, as the HMC
  spec says.
- Printable collection sheet and printable cheque.
- The signature is taken on paper; the clerk then marks the cheque as
  handed over, with the date.

### 9. Reports
- Live statement of accounts per hall: dues collected, grant received,
  salaries, expenses, payouts.
- Annual consolidated statement for all halls, printable for approval and
  audit.

### 10. Caterer scorecard (later piece)
- Per mess per month: average meal rating, complaints about the mess and
  how quickly they closed, scan counts against headcount.
- A caterer's scorecards can follow them to another college on the
  platform, with their consent.

### 11. Hall life (later piece)
- Notices, visitor log, hall council and mess committee elections, events,
  lost and found.

### 12. Agent access (MCP)
See below.

## Money safety

- The ledger only grows. No entry is edited or deleted; a mistake is fixed
  by a reversing entry with a reason.
- Every entry records who made it, when, and whether it came from the web
  app or an agent.
- Payouts and payroll need two people: the hall clerk prepares and the
  hall warden approves. Someone holding both roles cannot approve what
  they prepared; the controlling warden approves instead. **(my call)**
- Grant distribution is done by the controlling warden alone, since no
  role sits above them, and every change is logged. **(my call)**
- A hall's bill run is finalised once per month. Reopening it needs the
  controlling warden and is logged.
- Receipt numbers run in sequence with no gaps, per hall, restarting each
  financial year. **(my call)**
- Cheques print the payee, date, and amount in figures and words. Print
  position is adjustable at setup to fit the college's cheque leaves.

## Agent access (MCP)

- The app exposes one MCP server address. A person adds it to their AI
  agent and signs in with their own account.
- "Anyone" means anyone with an account. There is no anonymous access.
  **(my call)**
- The agent can do exactly what that person can do in the web app, under
  the same database rules, and its actions appear in the audit log marked
  as coming from an agent.
- Tools follow modules: a module that is off exposes none.
- Examples: a student's agent can read the menu and dues, skip a meal,
  apply for leave, file a complaint. A warden's can list complaints, post
  an ATR, read occupancy and statements. A mess manager's can read
  headcount and edit the menu.
- Not available to agents in the first version: approving payouts or
  payroll, distributing the grant, finalising or reopening a bill run, reversing
  entries, and changing roles or settings. These need a click in the web
  app. **(my call)**
- Each person can see and disconnect their connected agents from their
  profile.

## How it gets made (all Claude's calls)

- Next.js web app with React, shadcn and Liquid Glass UI.
- Supabase for the database (Postgres), sign-in, file storage (photos, bill
  images) and row-level security for the role and college rules.
- The MCP server is a route inside the same app, over HTTP, with per-user
  sign-in. The builder checks the current MCP specification for the sign-in
  flow when planning that part.
- Letters, sheets, cheques and statements print from the browser with print
  styles; no PDF library.
- Hosted on Vercel.

## Build order

Each piece gets its own plan, adds its own agent tools, and is usable when
it lands.

1. Sign-up, college, setup wizard, modules, roles, halls, rooms, people,
   admission, allotment, occupancy, audit log, and the MCP server with
   sign-in and this piece's tools.
2. Charges, dues, payments, receipts, and mess manager payouts, with the
   mess charge typed in monthly.
3. The daily mess loop, leave and gate pass, and the rebate link.
4. Complaints and ATRs.
5. Staff and payroll, grants and expenses, reports.
6. Later, in an order to be agreed: online payment, caterer scorecard,
   hall life, SMS or WhatsApp, tenders and cross-college comparison.

## Left to the builder

- Table and screen design within the rules above.
- The exact tool list per role for the MCP server.
- Layout of the printed letter, sheet, cheque and statements.
- The CSV column format for importing rooms and students.
