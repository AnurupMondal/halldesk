// A demo college with halls, rooms, a mess, students in rooms, this month's bill, payments,
// staff, notices (one to confirm), complaints, leave, a guest room booking, an expected visitor, a late
// entry, tonight's roll call and a room under repair, so the app can be shown full.
// Run with `npm run demo -- you@example.com` after signing up with that email; you become its
// admin. Everything goes through the app's own functions as you, except what only students can
// do (filing complaints, applying for leave), which is added directly since demo students have
// no accounts.
import { pool, withUser, asSystem } from '../lib/db'
import * as hall from '../lib/hall'
import * as money from '../lib/money'
import * as meals from '../lib/meals'
import * as accounts from '../lib/accounts'
import * as life from '../lib/life'
import * as stock from '../lib/stock'
import * as upkeep from '../lib/upkeep'
import * as facilities from '../lib/facilities'
import * as parcels from '../lib/parcels'
import { MODULES } from '../lib/modules'

const email = process.argv[2] ?? process.env.DEV_ADMIN_EMAIL
if (!email) throw new Error('Give the email of an account: npm run demo -- you@example.com')
const { rows: [user] } = await pool.query(`select id, name, email from "user" where lower(email) = lower($1)`, [email])
if (!user) throw new Error(`No account for ${email}. Sign up in the app first.`)

const STUDENTS = [
  'Aarav Sharma', 'Diya Patel', 'Ishaan Nair', 'Meera Iyer', 'Kabir Singh', 'Ananya Rao', 'Rohan Das', 'Saanvi Gupta',
  'Vihaan Menon', 'Aditi Kulkarni', 'Arjun Reddy', 'Kavya Joshi', 'Nikhil Bose', 'Pooja Pillai',
]
const MENU: Record<string, string[]> = {
  breakfast: ['Idli, sambar, chutney', 'Poha, banana', 'Aloo paratha, curd', 'Upma, boiled egg', 'Dosa, chutney', 'Bread, omelette', 'Puri, bhaji'],
  lunch: ['Rice, dal, cabbage poriyal', 'Rajma chawal, salad', 'Rice, sambar, beans', 'Veg pulao, raita', 'Rice, dal tadka, aloo gobi', 'Curd rice, pickle, rasam', 'Chicken biryani, raita'],
  snacks: ['Samosa, tea', 'Biscuits, coffee', 'Pakora, tea', 'Sprouts chaat', 'Vada, tea', 'Fruit', 'Bhel puri'],
  dinner: ['Chapati, paneer butter masala', 'Rice, egg curry', 'Chapati, mixed veg', 'Fried rice, manchurian', 'Chapati, chana masala', 'Rice, fish curry', 'Chapati, dal makhani'],
}

const college = await hall.createCollege(user, 'Demo Institute of Technology')
const today = money.today()
const month = `${today.slice(0, 7)}-01`

const ids = await withUser(user.id, 'web', async (db) => {
  await hall.updateCollege(db, college, { modules: MODULES.map((m) => m.key) })
  const mess = await money.saveMess(db, college, { name: 'Central Mess', monthly_rate: 3200, payee_name: 'Annapurna Caterers' })
  const nilgiri = await hall.saveHall(db, college, { name: 'Nilgiri Hall', rent_single: 4200, rent_twin: 3100, amenity_charge: 650, mess_id: mess })
  const kaveri = await hall.saveHall(db, college, { name: 'Kaveri Hall', rent_single: 4000, rent_twin: 3000, amenity_charge: 600, mess_id: mess })
  await hall.addRooms(db, college, nilgiri, '101-106', 'twin')
  await hall.addRooms(db, college, nilgiri, '201-203', 'single')
  await hall.addRooms(db, college, kaveri, '101-105', 'twin')
  for (const [w, _] of MENU.breakfast.entries()) for (const meal of Object.keys(MENU)) await meals.setMenu(db, mess, w + 1, meal, MENU[meal][w])

  const rooms = (await hall.listRooms(db, college)).filter((r) => r.type === 'twin')
  const students: { id: string; hall: string }[] = []
  for (const [i, name] of STUDENTS.entries()) {
    const handle = name.toLowerCase().replace(/\s+/g, '.')
    const s = await hall.admitStudent(db, college, {
      name, email: `${handle}@demo.halldesk.test`, contact_number: `98${String(40000000 + i * 1371).padStart(8, '0')}`,
      parent_email: `parent.${handle}@demo.halldesk.test`, admission_note_ref: `ADM/2026/${String(101 + i).padStart(4, '0')}`,
    })
    if (i < STUDENTS.length - 2) {  // the last two wait for a room
      const room = rooms[Math.floor(i / 2)]
      await hall.allotRoom(db, s.id, room.id)
      students.push({ id: s.id, hall: room.hall_id })
    }
  }

  for (const h of [nilgiri, kaveri]) {
    if (students.some((s) => s.hall === h)) await money.finaliseBillRun(db, h, month)
  }
  for (const [i, s] of students.entries()) {
    if (i % 3 === 2) continue  // a third still owe
    const due = (await money.studentDues(db, s.id)).due
    if (due > 0) await money.recordPayment(db, s.id, i % 2 ? { amount: due, method: 'cash' } : { amount: Math.min(due, 2000), method: 'transfer', reference: `UTR${600100 + i}` })
  }

  for (const [h, name, job, pay] of [[nilgiri, 'Lakshmi Devi', 'Sweeper', 520], [nilgiri, 'Ramesh Kumar', 'Night attendant', 600], [kaveri, 'Shankar Rao', 'Electrician', 750]] as const) {
    await accounts.addStaff(db, college, { hall_id: h, name, job, daily_pay: pay, joined_on: '2026-06-01' })
  }
  await life.postNotice(db, college, { title: 'Water supply off on Sunday, 7 am to 11 am', body: 'Tank cleaning in both halls. Store water on Saturday night.', pinned: true })
  await life.postNotice(db, college, { title: 'Hall day cultural evening', body: 'Music, dance and a play by first years. Dinner served late.', event_at: `${meals.addDays(today, 6)}T18:30:00+05:30`, place: 'Nilgiri lawn' })
  await life.postNotice(db, college, { title: 'Gate closes at 10 pm from Monday', body: 'Please come in by 10 pm. Late entries are recorded and shown to parents.', needs_ack: true })
  const guestRoom = await life.addGuestRoom(db, college, nilgiri, 'Guest room G1', 900)
  const n203 = (await hall.listRooms(db, college)).find((r) => r.hall_id === nilgiri && r.number === '203')!
  await hall.setRoomService(db, n203.id, 'Bathroom tiles being replaced')
  await meals.recordLateEntry(db, students[4].id, new Date(Date.now() - 9 * 3600e3), 'Train was late')
  await meals.takeRoll(db, kaveri, today, [students[6].id])
  // The store, a furnished room, and emergency details on one record.
  for (const [name, unit, low, inQty, outQty, price] of [['Basmati rice', 'kg', 40, 150, 95, 110], ['Toor dal', 'kg', 15, 40, 28, 140], ['Sunflower oil', 'litre', 10, 30, 12, 160], ['Milk', 'litre', 20, 60, 45, 56]] as const) {
    const item = await stock.addStockItem(db, mess, name, unit, low)
    await stock.moveStock(db, item, inQty, 'Bill from Sharma Traders', meals.addDays(today, -6), inQty * price)
    await stock.moveStock(db, item, -outQty, '', meals.addDays(today, -1))
  }
  const k101 = (await hall.listRooms(db, college)).find((r) => r.hall_id === kaveri && r.number === '101')!
  for (const [item, qty, note] of [['Bed with mattress', 2, ''], ['Study table', 2, 'One top scratched'], ['Chair', 2, ''], ['Ceiling fan', 1, ''], ['Room keys', 2, '']] as const) {
    await hall.addRoomItem(db, k101.id, item, qty, note)
  }
  // Upkeep: one job overdue, one due soon, one never recorded.
  await upkeep.addUpkeep(db, kaveri, 'Clean the overhead water tank', 90, meals.addDays(today, -104))
  await upkeep.addUpkeep(db, kaveri, 'Check fire extinguishers', 180, meals.addDays(today, -170))
  await upkeep.addUpkeep(db, nilgiri, 'Pest control', 60, null)
  // A bookable court, a parcel at the desk, and an inspection of Kaveri 101.
  await facilities.addFacility(db, kaveri, 'Badminton court', '06:00', '21:00', 60)
  await parcels.logParcel(db, students[0].id, 'India Post', 'Small box from home')
  await hall.inspectRoom(db, k101.id, 4, 'Tidy; one chair loose')
  const first = await hall.getStudent(db, college, students[0].id)
  await hall.updateStudent(db, college, students[0].id, { name: first!.name, contact_number: first!.contact_number ?? '', permanent_address: first!.permanent_address ?? '',
    parent_email: first!.parent_email ?? '', admission_note_ref: first!.admission_note_ref ?? '', blood_group: 'B+', emergency_contact: 'Rekha Sharma (mother), 98450 12345' })
  return { nilgiri, kaveri, mess, students, guestRoom }
})

// What students would do themselves.
await asSystem(async (c) => {
  await c.query(`update students set diet = (array['veg', 'veg', 'non_veg', 'non_veg', 'non_veg', 'jain', 'vegan'])[1 + abs(hashtext(id::text)) % 7] where college_id = $1`, [college])
  const [a, b, d] = ids.students
  await c.query(`insert into complaints (college_id, student_id, hall_id, mess_id, category, title, details) values
    ($1, $2, $3, null, 'repair', 'Ceiling fan not working in room', 'Fan makes a noise and stops after a few minutes.'),
    ($1, $4, $5, $6, 'mess', 'Dinner rice undercooked', 'Rice was hard on Tuesday and Wednesday nights.')`, [college, a.id, a.hall, b.id, b.hall, ids.mess])
  await c.query(`insert into leaves (college_id, student_id, hall_id, from_date, to_date, reason, status) values ($1, $2, $3, $4, $5, 'Sister''s wedding at home', 'pending')`,
    [college, d.id, d.hall, meals.addDays(today, 3), meals.addDays(today, 8)])
  await c.query(`insert into guest_bookings (college_id, hall_id, guest_room_id, student_id, guest_name, relation, guest_phone, from_date, to_date, fee)
    values ($1, $2, $3, $4, 'Mrs Lakshmi Sharma', 'Mother', '98450 12345', $5, $6, 1800)`, [college, ids.nilgiri, ids.guestRoom, a.id, meals.addDays(today, 5), meals.addDays(today, 7)])
  await c.query(`insert into expected_visits (college_id, hall_id, student_id, name, phone, on_date, note) values ($1, $2, $3, 'Mr Suresh Patel', '98450 67890', $4, 'Father, bringing books')`,
    [college, b.hall, b.id, today])
  const fan = (await c.query(`select id from complaints where college_id = $1 and title like 'Ceiling fan%'`, [college])).rows[0].id
  await c.query(`update complaints set assigned_to = 'Shankar Rao, electrician', status = 'in_progress' where id = $1`, [fan])
  await c.query(`insert into atrs (complaint_id, college_id, body, status_after) values ($1, $2, 'Assigned to Shankar Rao, electrician', 'in_progress')`, [fan, college])
  await c.query(`insert into notice_acks (notice_id, student_id) select n.id, s.id from notices n, unnest($2::uuid[]) s(id) where n.college_id = $1 and n.needs_ack`,
    [college, ids.students.slice(0, 3).map((x) => x.id)])
}, user.id)

await withUser(user.id, 'web', (db) => hall.updateCollege(db, college, { setup_done: true }))
await pool.end()
console.log(`Demo college ready: ${process.env.BETTER_AUTH_URL ?? 'http://localhost:3000'}/c/${college}`)
