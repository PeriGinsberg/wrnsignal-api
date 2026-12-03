#!/usr/bin/env tsx
// tests/intel/backfill-check.ts
//
// READ-ONLY. After tests/intel/sync.ts --apply, checks the database against
// the same plan (tests/intel/plan.ts). Prints PASS / FAIL per check and exits 1
// on any FAIL.
//
//   NODE_OPTIONS=--use-system-ca npx tsx tests/intel/backfill-check.ts --target dev
//
// Credentials come from the shell: SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL),
// SUPABASE_SERVICE_ROLE_KEY, and for the access check NEXT_PUBLIC_SUPABASE_ANON_KEY
// (or SUPABASE_ANON_KEY). Without an anon key that check is reported SKIPPED.
//
// Counts are compared with "at least": rows added to SIGNAL after the backfill
// ran are not linked yet (the nightly job will do that), so a later check can
// see more plan rows than links. The rule checks (nothing excluded got shared)
// must be exact.

import { createClient } from "@supabase/supabase-js"
import { all, buildPlan, load } from "../../lib/intel/plan"
import { connect } from "./cli"

async function main() {
  const { db, target, url } = connect()
  console.log(`[intel check] target=${target}, read-only`)
  const d = await load(db)
  const p = buildPlan(d)
  const [cos, aliases, cts, gives, appLinks, ncoLinks, nctLinks, evidence, runs] = await Promise.all([
    all<{ id: string; name: string; merged_into_id: string | null }>(db, "intel_companies", "id, name, merged_into_id"),
    all<{ id: string; company_id: string }>(db, "intel_company_aliases", "id, company_id"),
    all<{ id: string; source: string }>(db, "intel_contacts", "id, source"),
    all<{ id: string; contact_id: string; client_profile_id: string | null; source: string }>(db, "intel_contact_gives", "id, contact_id, client_profile_id, source"),
    all<{ id: string; profile_id: string; intel_company_id: string | null }>(db, "signal_applications", "id, profile_id, intel_company_id"),
    all<{ id: string; client_profile_id: string; intel_company_id: string | null }>(db, "network_companies", "id, client_profile_id, intel_company_id"),
    all<{ id: string; client_profile_id: string; created_by_role: string; relationship: string | null; first_name: string; last_name: string; intel_contact_id: string | null }>(
      db, "network_contacts", "id, client_profile_id, created_by_role, relationship, first_name, last_name, intel_contact_id"),
    all<{ id: string; signal_application_id: string | null; company_id: string }>(db, "intel_job_evidence", "id, signal_application_id, company_id"),
    all<{ id: string; status: string; started_at: string; error: string | null }>(db, "intel_sync_runs", "id, status, started_at, error"),
  ])

  let failed = 0
  const check = (ok: boolean, what: string, detail = "") => { if (!ok) failed++; console.log(`${ok ? "PASS" : "FAIL"}  ${what}${detail ? `  (${detail})` : ""}`) }
  const isTest = new Set(p.testProfiles.map((x) => x.id))
  const appCo = new Map(appLinks.map((a) => [a.id, a.intel_company_id]))
  const ncoCo = new Map(ncoLinks.map((a) => [a.id, a.intel_company_id]))
  const nctCt = new Map(nctLinks.map((a) => [a.id, a.intel_contact_id]))
  const gives_ = p.groups.reduce((n, g) => n + g.gives.length, 0)

  // Counts.
  check(cos.length >= p.cos.size, "intel_companies count", `${cos.length} in the table, plan ${p.cos.size}`)
  check(cts.length >= p.groups.length, "intel_contacts count", `${cts.length} in the table, plan ${p.groups.length}`)
  check(gives.length >= gives_, "intel_contact_gives count", `${gives.length} in the table, plan ${gives_}`)
  check(cos.every((c) => !c.merged_into_id), "no company merged yet (merges are Review's job)")

  // Every planned link is there, and each plan company is one intel company.
  const appMissing = [...p.appKey.keys()].filter((id) => !appCo.get(id)).length
  const ncoMissing = [...p.ncoKey.keys()].filter((id) => !ncoCo.get(id)).length
  check(appMissing === 0, "every planned saved job is linked", `${p.appKey.size - appMissing} of ${p.appKey.size}`)
  check(ncoMissing === 0, "every planned board company is linked", `${p.ncoKey.size - ncoMissing} of ${p.ncoKey.size}`)
  let split = 0
  const seen = new Map<string, string>()
  let shared = 0
  for (const c of p.cos.values()) {
    const ids = new Set([...c.appIds.map((i) => appCo.get(i)), ...c.ncoIds.map((i) => ncoCo.get(i))].filter(Boolean) as string[])
    if (ids.size > 1) split++
    for (const id of ids) { if (seen.has(id) && seen.get(id) !== c.key) shared++; seen.set(id, c.key) }
  }
  check(split === 0, "no planned company is split across two intel companies", `${split}`)
  check(shared === 0, "no intel company holds two planned companies", `${shared}`)
  const withAlias = new Set(aliases.map((a) => a.company_id))
  const noAlias = cos.filter((c) => !withAlias.has(c.id)).map((c) => c.name)
  check(noAlias.length === 0, "every company has at least one alias", noAlias.length ? `${noAlias.length}: ${noAlias.slice(0, 5).join(", ")}` : "")

  // Nothing that must stay out got in.
  check(appLinks.filter((a) => isTest.has(a.profile_id) && a.intel_company_id).length === 0, "no test profile's saved job is linked")
  check(ncoLinks.filter((a) => isTest.has(a.client_profile_id) && a.intel_company_id).length === 0, "no test profile's board company is linked")
  const badContacts = nctLinks.filter((c) => c.intel_contact_id && (
    isTest.has(c.client_profile_id) || c.created_by_role === "client" || c.relationship === "personal" ||
    (c.first_name.trim().toLowerCase() === "test" && c.last_name.trim().toLowerCase() === "test")))
  check(badContacts.length === 0, "no client-added, 'personal', test-profile or junk contact is shared", `${badContacts.length}`)
  const missingCt = p.groups.flatMap((g) => g.rows).filter((r) => !nctCt.get(r.id)).length
  check(missingCt === 0, "every planned contact row is linked", `${missingCt} missing`)
  const ctSplit = p.groups.filter((g) => new Set(g.rows.map((r) => nctCt.get(r.id))).size > 1).length
  check(ctSplit === 0, "each shared contact's rows point at one intel contact", `${ctSplit}`)
  check(gives.filter((g) => g.client_profile_id && isTest.has(g.client_profile_id)).length === 0, "no give to a test profile")

  // Evidence and the run log (20261210).
  const evOf = new Map(evidence.filter((e) => e.signal_application_id).map((e) => [e.signal_application_id!, e.company_id]))
  const evMissing = [...p.appKey.keys()].filter((id) => !evOf.has(id)).length
  check(evMissing === 0, "every planned saved job has evidence", `${p.appKey.size - evMissing} of ${p.appKey.size}`)
  const evWrong = [...p.appKey.keys()].filter((id) => evOf.has(id) && evOf.get(id) !== appCo.get(id)).length
  check(evWrong === 0, "evidence sits on the saved job's company", `${evWrong} elsewhere`)
  const last = [...runs].sort((a, b) => b.started_at.localeCompare(a.started_at))[0]
  check(!last || last.status !== "failed", "the last sync run did not fail", last ? `${last.status} at ${last.started_at}${last.error ? `: ${last.error}` : ""}` : "no runs yet")
  check(!runs.some((x) => x.status === "running" && Date.now() - Date.parse(x.started_at) > 15 * 60_000), "no sync run stuck in 'running'")

  // Clients cannot read the new tables (RLS on, no policies).
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? process.env.SUPABASE_ANON_KEY
  if (!anon) console.log("SKIPPED  access check (no NEXT_PUBLIC_SUPABASE_ANON_KEY in the shell)")
  else {
    const pub = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } })
    for (const t of ["intel_companies", "intel_company_aliases", "intel_contacts", "intel_contact_gives", "intel_job_evidence", "intel_sync_runs"]) {
      const { data, error } = await pub.from(t).select("id").limit(1)
      check(!!error || (data ?? []).length === 0, `a signed-out request reads nothing from ${t}`, error ? `refused: ${error.message}` : "0 rows")
    }
  }

  console.log(failed ? `\n${failed} check(s) FAILED` : "\nAll checks passed")
  process.exit(failed ? 1 : 0)
}

main().catch((e) => { console.error(e); process.exit(1) })
