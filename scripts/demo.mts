// A demo college with halls, rooms, a mess, students in rooms, this month's bill, payments,
// staff, notices, complaints and leave waiting for a decision, so the app can be shown full.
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
  return { nilgiri, kaveri, mess, students }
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
}, user.id)

await withUser(user.id, 'web', (db) => hall.updateCollege(db, college, { setup_done: true }))
await pool.end()
console.log(`Demo college ready: ${process.env.BETTER_AUTH_URL ?? 'http://localhost:3000'}/c/${college}`)
