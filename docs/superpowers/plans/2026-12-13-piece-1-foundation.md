# Piece 1: Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** A college can sign up, set itself up, admit and allot students, see occupancy and the audit log, and do the same through an AI agent over MCP.

**Architecture:** One Next.js app. Postgres holds everything; row-level security (RLS) enforces college and role rules for every query made on a user's behalf, whether from a page, a server action or an MCP tool. A trigger writes the audit log, so nothing can change without a trace.

**Tech Stack:** Next.js 16.5 (App Router, server actions), React 19, Tailwind 4, Liquid Glass UI, Better Auth 1.7 (email and password, `@better-auth/mcp` OAuth for agents), `@modelcontextprotocol/server` 2.5, `pg`, Postgres 18 (local: `embedded-postgres`), Vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-hall-management-design.md`

## Global Constraints

- Liquid Glass files in `components/liquid-glass/` are never edited.
- Every app-table query on behalf of a person runs through `withUser()`; only sign-up, invite acceptance and migrations use `asSystem()`.
- `DATABASE_URL` is the only database setting, so the app moves to Supabase or any hosted Postgres unchanged.
- No email provider yet: invite links are shown to the person who created them. `shortcut:` comment marks it.
- Photos are stored in Postgres (`bytea`, at most 2 MB). `shortcut:` comment marks it.

## Review Focus

1. A twin room offered a third student, including two clerks allotting at once → refused by the database.
2. A hall clerk or warden reading another hall's students, or anyone reading another college → no rows.
3. An agent calling a tool its person's role does not allow → refused with the reason, nothing written.
4. A CSV with quoted commas in addresses, blank lines, or Windows line endings → imported correctly.
5. Someone editing or deleting an audit row → refused.

---

### Task 1: Database schema, RLS and helpers

**Files:** `db/schema.sql`, `lib/db.ts`, `scripts/db.mjs` (start local Postgres and apply schema), `tests/db.test.ts`

**Produces:**
- `withUser<T>(userId: string, via: 'web' | 'agent', fn: (c: PoolClient) => Promise<T>): Promise<T>`: transaction, `SET LOCAL ROLE app_user`, sets `app.user_id` and `app.via`.
- `asSystem<T>(fn: (c: PoolClient) => Promise<T>): Promise<T>`: transaction, no RLS.
- Tables: `colleges(id, name, modules text[], fy_start_month, setup_done)`, `memberships(college_id, user_id, role, hall_id)`, `halls(college_id, name, rent_single, rent_twin, amenity_charge)`, `rooms(hall_id, number, type single|twin)`, `students(...admission fields, photo bytea, user_id)`, `allotments(student_id, room_id, hall_id, start_date, end_date)`, `invites(email, role, hall_id, student_id, token, accepted_at)`, `audit_log(actor, via, action, entity, entity_id, details, at)`.
- Roles: `admin`, `controlling_warden`, `hall_warden`, `hall_clerk`, `student`.

- [ ] Tests (against a throwaway database): twin room refuses a third active allotment; one active allotment per student; clerk of hall A sees unallotted students and hall A's students but not hall B's; member of college X sees nothing of college Y; student sees only themself; every insert writes an `audit_log` row with actor and via; `update`/`delete` on `audit_log` fails as `app_user`.
- [ ] Run, see them fail; write schema and helpers; run, see them pass; commit.

### Task 2: CSV parser

**Files:** `lib/csv.ts`, `tests/csv.test.ts`

**Produces:** `parseCsv(text: string): Record<string, string>[]` (header row gives keys, trimmed, lower-cased).

- [ ] Tests: quoted field with comma and doubled quote; CRLF; blank lines skipped; missing trailing cells become `''`.
- [ ] Implement; pass; commit.

### Task 3: Sign-in and accounts

**Files:** `lib/auth.ts`, `lib/auth-client.ts`, `app/api/auth/[...all]/route.ts`, `app/(auth)/sign-in/page.tsx`, `app/(auth)/sign-up/page.tsx`, `app/consent/page.tsx`, `app/invite/[token]/page.tsx`, `lib/session.ts`

**Produces:** `requireUser(): Promise<{ id: string; email: string; name: string }>` (redirects to `/sign-in`).

- Better Auth with `emailAndPassword`, `jwt()`, `mcp({ loginPage: '/sign-in', consentPage: '/consent', resource: <origin>/api/mcp })`, `cimd(...)`, `nextCookies()` last. Tables via `getMigrations` in `scripts/db.mjs`.
- Invite page: signed-in user whose email matches accepts → membership created (and `students.user_id` set for a student invite) via `asSystem`.

### Task 4: College creation, setup wizard and settings

**Files:** `app/page.tsx` (my colleges / create one), `app/c/[cid]/layout.tsx` (nav by role), `app/c/[cid]/setup/*`, `lib/modules.ts`, `app/c/[cid]/actions.ts`

- Module list (key, name, description, requires) for all 11 modules; core always on.
- Setup steps: modules → halls and rooms (add hall with rents and amenity charge; add rooms by range or CSV `hall,room,type`) → invite staff → done. Each step is also a Settings page.

### Task 5: Students, admission, allotment, letter, occupancy, audit

**Files:** `app/c/[cid]/students/*`, `app/c/[cid]/occupancy/page.tsx`, `app/c/[cid]/audit/page.tsx`, `lib/hall.ts` (data functions shared by pages and MCP tools)

**Produces (all take a `PoolClient` from `withUser`):** `listHalls`, `listRooms(hallId, vacantOnly)`, `listStudents(collegeId, {hallId, q})`, `getStudent(id)`, `admitStudent(collegeId, input)`, `allotRoom(studentId, roomId)`, `vacateRoom(studentId)`, `occupancy(collegeId)`, `auditLog(collegeId, limit)`.

- Admission form includes photo; admitting creates a student invite. CSV import of students `name,email,contact_number,permanent_address,parent_email,admission_note_ref,hall,room`.
- Allotment letter page prints cleanly.

### Task 6: MCP server

**Files:** `app/api/mcp/route.ts`, `lib/mcp-tools.ts`

- `requireMcpAuth(auth, handler, { resource })`; handler builds an `McpServer` whose tools call `lib/hall.ts` inside `withUser(sub, 'agent', ...)`.
- Tools: `list_colleges`, `list_halls`, `list_rooms`, `list_students`, `get_student`, `admit_student`, `allot_room`, `vacate_room`, `occupancy`, `audit_log`. No settings, roles or module tools.
- Test: unauthenticated POST gets 401 with `WWW-Authenticate`.

### Task 7: End to end

- Start the local database and dev server; in the browser: sign up, create a college, run setup with two halls, admit two students, allot both to one twin room, try a third (refused), print the letter, check occupancy and audit log. Run the unit tests and `next build`.
