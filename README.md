# HallDesk

Hall (hostel) and mess management for colleges, used by the hall office, wardens, mess managers
(caterers) and students. One web app, phone-first, plus an MCP server so anyone with an account can
connect an AI agent that acts as them.

The design is in [docs/superpowers/specs/2026-12-13-hall-management-design.md](docs/superpowers/specs/2026-12-13-hall-management-design.md).

## Screenshots

| Admin overview | Dark mode |
|---|---|
| ![Admin overview](docs/screenshots/admin-dashboard.png) | ![Admin overview in dark mode](docs/screenshots/admin-dashboard-dark.png) |
| **Student meals** | **Mess screen at the entrance** |
| ![Student meals](docs/screenshots/student-meals.png) | ![Mess screen](docs/screenshots/admin-mess-screen-one.png) |

All 67 screenshots, admin and student: [docs/screenshots](docs/screenshots/README.md).

## Run it locally

You need Node 22 or later. Postgres comes from npm; nothing else to install.

1. `npm install`
2. Create `.env.local`:
   ```
   DATABASE_URL=postgres://postgres:postgres@localhost:5433/hall
   BETTER_AUTH_SECRET=<any long random string>
   BETTER_AUTH_URL=http://localhost:3000
   ```
3. `npm run db`: starts Postgres 18 on port 5433 and leaves it running. It keeps its binaries and
   data in `~/.hall-pg` in your home folder (Windows cannot run them from deep inside
   `node_modules`). Delete that folder to start over.
4. `npm run migrate`: creates the tables. Run it again after pulling new migrations.
5. `npm run dev` and open http://localhost:3000. Sign up, create your college, and the setup wizard
   walks you through modules, halls, rooms, rules and people.

To see it full of data: sign up, then run `npm run demo -- you@example.com` with that email. It
creates "Demo Institute of Technology" with two halls, a mess and its weekly menu, students in
rooms, this month's bill, payments, staff, notices (one to confirm), complaints (one assigned to a
worker), leave, a guest room booking, an expected visitor, tonight's roll call, a late entry, a room
out of service, a furnished and inspected room, a stocked mess store with two items running low,
upkeep jobs (one overdue), a bookable badminton court and a parcel at the desk, with you as
its admin. Run it again for another copy.

Tests: `npm test` (Vitest). They use the separate `hall_test` database and reset it each run.

## What it does

The admin switches modules on in the setup wizard; a switched-off module disappears from every
screen, bill and agent tool.

| Module | What it covers |
| --- | --- |
| Your data | The admin downloads everything the college has in HallDesk as one JSON file (Settings → People): a backup or a way out; photos, bills and link secrets left out, secret keys scrubbed from audit snapshots |
| Admission and allotment | Online applications by a shareable link (applicant signs in, office admits or declines; admitting links their account); Admit students, allot rooms (capacity enforced), allotment letters, room history, occupancy, room change requests, vacating several rooms at once, no-dues certificates, printable hall ID cards with the mess QR, students download their own data, admin erases a former student's personal details, student CSV export, rooms taken out of service for repairs (not allotted, not counted vacant), room inspections on the warden's rounds (1-5 score and note; residents see their room's latest), preventive upkeep schedule per hall (water tanks, coolers, fire checks: due dates, overdue in Needs attention, a log of who did what), printable morning report per hall (roll call, late back, guests, visitors, open complaints, meals) |
| Charges and payments | Rent, amenity and mess charges, monthly bill run, payments at the office, numbered receipts, oldest dues cleared first |
| Mess | Catering tenders (bids by monthly and plate rate, caterers' shared scorecard links, award or cancel); store register (receipts with bill amounts and issues, balance, 7-day use, days left, low-stock warning, grocery spend and cost a plate this month); full-screen entrance display (today's menu, meal on now, expected and served, refreshes itself); Plates by diet (veg, non-veg, Jain, vegan) for the cook; Weekly menu, meal skipping until a cutoff, QR scan at the counter, 7-day headcount, ratings, extras and guest meals, monthly mess bill (fixed monthly rate with leave rebate, or per meal) |
| Leave and gate pass | Leave with optional parent approval by link, warden approval, out and back in at the office, automatic meal skips and rebate, night roll call with absentees flagged, late-entry register (student told, three in 30 days marked), a 30-day read-only page for parents (room, dues, leave, nights absent, late entries) |
| Complaints | Repairs, mess, staff behaviour and other, with photo; printable Action Taken Reports. Staff complaints are seen only by wardens |
| Staff and payroll | Daily-wage staff, leave days, a weekly duty roster (morning, evening, night shifts per day, printable), monthly payroll prepared by one person and approved by another, salary cheques |
| Grants and expenses | Annual grant split among halls by the controlling warden, expenses with bill photos, overspending flagged |
| Mess manager payouts | Money actually collected per mess and hall, collection sheet, cheque, handover date |
| Reports | Statement per hall and consolidated, by financial year, printable; month in the halls (moves, complaints and time to close, leave nights, roll absences, late entries, visitors, guest nights) |
| Caterer scorecard | Ratings, meals eaten against expected, mess complaints and time to close; the caterer can share it with another college by link |
| Hall life | Notices residents must confirm reading (the office sees who has not); Guest rooms for visiting family (request, confirm without double-booking, fee marked paid); parcels held at the hall desk (logged by staff, the student sees them waiting on their home page, marked handed over); facility bookings by the slot (common room, courts, music room: residents book up to a week ahead, one slot a day each, others see a slot as taken without a name); Notices and events, visitor log (students can tell the gate whom to expect; one click signs them in), lost and found, hall and mess elections with secret ballot |

Light and dark: the button next to Sign out cycles Auto (follows the device), Light and Dark, kept per
browser. Printed pages (receipts, letters, reports, cheques) stay black on white either way.

Roles: admin, controlling warden, hall warden, hall clerk, mess manager, student. The database
enforces them with row-level security, so the web app and the agent tools get the same answer.

## Money safety

Payments, extras, expenses and payroll lines are append-only: mistakes are reversed by a new entry
with a reason, never edited or deleted. Every change is in the audit log with who made it and
whether it came from the web or an agent. Payroll needs two different people. Grant shares can never
add up to more than was received.

## Connecting an AI agent (MCP)

The server is at `/api/mcp` and signs in with OAuth, so any MCP client that supports remote servers
can connect: add `http://localhost:3000/api/mcp` (or your deployed URL), sign in, and approve. The
agent can do what its owner can do and nothing more; the **AI agents** page lists and disconnects
agents. Voting and sharing a scorecard are kept to the web app, because they need the person
themselves.

Tools (82, listed on the **AI agents** page): colleges, halls, rooms and rooms out of service, hall upkeep, room inspections, parcels, facility slots and booking,
students, admission and online applications, allotment, occupancy, needs attention, audit log, dues,
bills, payments and receipts, messes and mess bills, collections and payouts, menu, meals and skips,
headcount, the mess store, leave, roll call and late entries, complaints, worker assignment and
reports, staff and payroll, grants, expenses, hall statements, extras, scorecard, notices and
confirmations, visitors and expected visitors, guest rooms, parent links, catering tenders, lost and found, and
elections.

## Not built yet

- Online payment: needs a payment provider account (the provider is the college's choice).
  Students pay at the office for now. Advance payments are not supported.
- Email and SMS: there is no mail provider yet, so invite, parent and application links are shared
  by copy or a mailto link, and sign-up emails are not verified. Until they are, the office checks
  an online applicant's college ID before admitting (the Students page says so).
- Fines and damage charges: deliberately left out of the ledger for now; the room's condition on
  leaving and its item list are recorded, so the office can charge through a normal bill line.
- Photos and bills are stored in Postgres (up to 2 MB each). Move them to object storage before
  heavy use.
