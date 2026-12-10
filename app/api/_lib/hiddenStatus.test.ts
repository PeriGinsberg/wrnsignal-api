#!/usr/bin/env tsx
// Run: npx tsx app/api/_lib/hiddenStatus.test.ts
import { withHiddenInfo } from "./hiddenStatus"

let pass = 0
let fail = 0
function eq(label: string, got: unknown, want: unknown) {
  if (JSON.stringify(got) === JSON.stringify(want)) pass++
  else {
    fail++
    console.log(`FAIL ${label}\n  got:  ${JSON.stringify(got)}\n  want: ${JSON.stringify(want)}`)
  }
}

// A fake Supabase client: history rows and profile names.
function fakeSb(history: any[], profiles: any[]) {
  return {
    from(table: string) {
      const rows = table === "signal_applications_status_history" ? history : profiles
      const q: any = {
        select: () => q,
        in: (_c: string, ids: string[]) => {
          q.rows = rows.filter((r) => ids.includes(r.application_id ?? r.id))
          return q
        },
        order: () => q,
        then: (res: any) => res({ data: [...q.rows].sort((a, b) => String(b.changed_at).localeCompare(String(a.changed_at))), error: null }),
      }
      return q
    },
  } as any
}

const CLIENT = "client-1"
const COACH = "coach-1"
const apps = [
  { id: "a1", profile_id: CLIENT, application_status: "not_interested" },
  { id: "a2", profile_id: CLIENT, application_status: "closed" },
  { id: "a3", profile_id: CLIENT, application_status: "applied" },
  { id: "a4", profile_id: CLIENT, application_status: "closed" },
]
const history = [
  { application_id: "a1", from_status: null, to_status: "saved", changed_at: "2026-12-01T00:00:00Z", changed_by: CLIENT },
  { application_id: "a1", from_status: "applied", to_status: "not_interested", changed_at: "2026-12-09T10:00:00Z", changed_by: CLIENT },
  { application_id: "a2", from_status: "interviewing", to_status: "closed", changed_at: "2026-12-08T10:00:00Z", changed_by: COACH },
  // a4: closed, then not_interested, then closed again: restore skips hidden statuses.
  { application_id: "a4", from_status: "not_interested", to_status: "closed", changed_at: "2026-12-09T11:00:00Z", changed_by: CLIENT },
]
const profiles = [{ id: CLIENT, name: "Ann Client" }, { id: COACH, name: "Erin Coach" }]

async function main() {
  const out = await withHiddenInfo(fakeSb(history, profiles), apps)
  eq("client marked Not interested", out[0].hidden, { at: "2026-12-09T10:00:00Z", by_role: "client", by_name: "Ann Client", restore_to: "applied" })
  eq("coach marked Closed", out[1].hidden, { at: "2026-12-08T10:00:00Z", by_role: "coach", by_name: "Erin Coach", restore_to: "interviewing" })
  eq("an active job is unchanged", out[2], apps[2])
  eq("restore never goes to another hidden status", out[3].hidden?.restore_to, "saved")
  eq("nothing hidden: no history read", await withHiddenInfo({ from: () => { throw new Error("read") } } as any, [apps[2]]), [apps[2]])
  console.log(`${pass} passed, ${fail} failed`)
  if (fail) process.exit(1)
}
main()
