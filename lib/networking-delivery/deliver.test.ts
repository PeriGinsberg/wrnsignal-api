#!/usr/bin/env tsx
// Deliver's guards. Run: npx tsx lib/networking-delivery/deliver.test.ts
//
// No Drive, GHL or email call may happen when the board has no message library,
// and a delivered campaign is never delivered (or emailed) a second time.

import type { SupabaseClient } from "@supabase/supabase-js"
import { deliverCampaign, NO_LIBRARY_MESSAGE } from "./deliver"

let pass = 0
let fail = 0
function ok(label: string, cond: boolean) {
  if (cond) { pass++; console.log(`  ok    ${label}`) }
  else { fail++; console.error(`  FAIL  ${label}`) }
}

/** Answers the two reads deliverCampaign makes first; records every table touched. */
function fakeDb(opts: { messages: number; delivery: Record<string, unknown> | null }) {
  const touched: string[] = []
  const db = {
    from(table: string) {
      touched.push(table)
      const q: any = {
        select: () => q, eq: () => q, in: () => q, is: () => q, order: () => q, limit: () => q,
        update: () => q, insert: () => q, upsert: () => q, single: async () => ({ data: null, error: null }),
        maybeSingle: async () => ({ data: table === "networking_deliveries" ? opts.delivery : null, error: null }),
        then: (res: any) => res({ count: opts.messages, error: null }),
      }
      return q
    },
  }
  return { db: db as unknown as SupabaseClient, touched }
}

const args = { coachClientId: "cc1", clientProfileId: "p1", actorId: "a1", clientName: "Test Client" }

async function main() {
  {
    const { db, touched } = fakeDb({ messages: 0, delivery: null })
    const r = await deliverCampaign(db, args)
    ok("no library: refused", !r.ok)
    ok("no library: 409 with the reason", !r.ok && r.status === 409 && r.error === NO_LIBRARY_MESSAGE)
    ok("no library: nothing written", touched.every((t) => t === "networking_deliveries" || t === "network_message_library"))
    ok("no library: no delivery row started", touched.filter((t) => t === "networking_deliveries").length === 1)
  }
  {
    const delivery = { id: "d1", delivered_at: "2026-12-11T00:00:00Z", client_email_sent_count: 1 }
    const { db, touched } = fakeDb({ messages: 6, delivery })
    const r = await deliverCampaign(db, args)
    ok("already delivered: returns the delivery", r.ok && r.delivery.id === "d1")
    ok("already delivered: no further reads or writes", touched.length === 1)
  }
  console.log(`\n${pass} passed, ${fail} failed`)
  if (fail) process.exit(1)
}

main().catch((e) => { console.error(e); process.exit(1) })
