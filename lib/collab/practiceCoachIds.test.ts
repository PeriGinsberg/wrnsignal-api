// Run: npx tsx lib/collab/practiceCoachIds.test.ts
//
// A principal must see her delegate's sourced jobs as coach-sourced, and the
// delegate must see hers. Acting ids alone only run delegate to principal.

import { practiceCoachIds, type Delegation } from "./delegation"

let failures = 0
function ok(label: string, cond: boolean) {
  if (!cond) { failures++; console.error(`  FAIL  ${label}`) } else console.log(`  ok    ${label}`)
}

function fake(tables: Record<string, any[]>) {
  return {
    from(table: string) {
      let rows = tables[table] ?? []
      const q: any = {
        select: () => q,
        eq: (c: string, v: any) => { rows = rows.filter((r) => r[c] === v); return q },
        in: (c: string, vs: any[]) => { rows = rows.filter((r) => vs.includes(r[c])); return q },
        then: (res: any) => res({ data: rows, error: null }),
      }
      return q
    },
  } as any
}

const PRINCIPAL = "coach-1", DELEGATE = "coach-2", OTHER_DELEGATE = "coach-3", REVOKED = "coach-4", STRANGER = "coach-9"
const db = fake({
  coach_delegates: [
    { principal_coach_profile_id: PRINCIPAL, delegate_coach_profile_id: DELEGATE, status: "active" },
    { principal_coach_profile_id: PRINCIPAL, delegate_coach_profile_id: OTHER_DELEGATE, status: "active" },
    { principal_coach_profile_id: PRINCIPAL, delegate_coach_profile_id: REVOKED, status: "revoked" },
  ],
})
const d = (callerId: string, principalIds: string[]): Delegation =>
  ({ callerId, principalIds, actingIds: [callerId, ...principalIds], isDelegate: principalIds.length > 0 })

;(async () => {
  const principal = await practiceCoachIds(db, d(PRINCIPAL, []))
  ok("principal includes her active delegates", principal.includes(DELEGATE) && principal.includes(OTHER_DELEGATE))
  ok("principal excludes revoked delegates", !principal.includes(REVOKED))

  const delegate = await practiceCoachIds(db, d(DELEGATE, [PRINCIPAL]))
  ok("delegate includes her principal and herself", delegate.includes(PRINCIPAL) && delegate.includes(DELEGATE))
  ok("delegate includes the other delegate in the practice", delegate.includes(OTHER_DELEGATE))

  const stranger = await practiceCoachIds(db, d(STRANGER, []))
  ok("a coach with no delegates is only herself", stranger.join() === STRANGER)

  console.log(failures ? `\n${failures} failed` : "\nall passed")
  if (failures) process.exit(1)
})()
