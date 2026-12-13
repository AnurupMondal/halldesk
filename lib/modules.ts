/** Every module the admin can switch on. `ready` marks the ones built so far. */
export const MODULES = [
  { key: 'admission', name: 'Admission and allotment', description: 'Admit students, allot rooms, print allotment letters, see occupancy.', core: true, ready: true, requires: [] },
  { key: 'charges', name: 'Charges and payments', description: 'Room rent, amenity and mess charges, monthly dues, receipts.', ready: true, requires: [] },
  { key: 'mess', name: 'Mess', description: 'Weekly menu, skipping meals, QR scan at the counter, headcount, ratings and the monthly mess bill.', ready: true, requires: [] },
  { key: 'leave', name: 'Leave and gate pass', description: 'Leave with parent and warden approval; meals skipped and rebate credited automatically; night roll call.', ready: true, requires: [] },
  { key: 'complaints', name: 'Complaints', description: 'Repairs and staff complaints at any hour, with Action Taken Reports.', ready: true, requires: [] },
  { key: 'payroll', name: 'Staff and payroll', description: 'Daily-wage staff, leave days, monthly payroll and salary cheques.', ready: true, requires: [] },
  { key: 'grants', name: 'Grants and expenses', description: 'Annual grant split among halls, spending and petty expenses.', ready: true, requires: [] },
  { key: 'payouts', name: 'Mess manager payouts', description: 'Mess charges collected per hall, collection sheet and cheque.', ready: true, requires: ['charges', 'mess'] },
  { key: 'reports', name: 'Reports', description: 'Live statements per hall and the annual statement for audit.', ready: true, requires: ['charges'] },
  { key: 'scorecard', name: 'Caterer scorecard', description: 'Monthly ratings, complaints and scan counts per mess.', ready: true, requires: ['mess', 'complaints'] },
  { key: 'hall_life', name: 'Hall life', description: 'Notices, visitor log, guest rooms, elections, events, lost and found.', ready: true, requires: [] },
] as const

export type ModuleKey = (typeof MODULES)[number]['key']

/** Adds whatever the chosen modules depend on, and the core module. */
export function withRequirements(keys: string[]): ModuleKey[] {
  const on = new Set<string>(['admission', ...keys])
  for (let changed = true; changed;) {
    changed = false
    for (const m of MODULES) if (on.has(m.key)) for (const r of m.requires) if (!on.has(r)) { on.add(r); changed = true }
  }
  return MODULES.filter((m) => on.has(m.key)).map((m) => m.key)
}
