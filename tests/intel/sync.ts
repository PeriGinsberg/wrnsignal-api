#!/usr/bin/env tsx
// tests/intel/sync.ts
//
// The intel sync from the command line: the same run as the nightly route
// (/api/internal/intel/sync), recorded in intel_sync_runs with trigger
// 'script', plus a full report for review. Rules: lib/intel/plan.ts. Writes:
// lib/intel/sync.ts. Decisions: docs/intel-database-decisions.md.
//
// DRY RUN BY DEFAULT: reads only, writes the report to tests/intel/out/ and
// prints what a run would add. --apply runs one recorded sync; on prod it also
// needs --confirm prod. Safe to re-run: a second run adds nothing.
//
// Credentials come from the shell, never a .env file:
//   SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL), SUPABASE_SERVICE_ROLE_KEY
//
//   NODE_OPTIONS=--use-system-ca npx tsx tests/intel/sync.ts --target dev
//   NODE_OPTIONS=--use-system-ca npx tsx tests/intel/sync.ts --target dev --apply
//   NODE_OPTIONS=--use-system-ca npx tsx tests/intel/sync.ts --target prod --apply --confirm prod
//
// Then verify with tests/intel/backfill-check.ts.
//
// Output (contact names inside, so the folder is gitignored):
//   report.md, companies.csv, merges.csv, review.csv, personal-contacts.csv,
//   excluded-profiles.csv, and run-log.md after --apply.

import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { buildPlan, load, norm, type Loaded, type Plan } from "../../lib/intel/plan"
import { countOps, diff, loadState } from "../../lib/intel/sync"
import { runIntelSync } from "../../lib/intel/run"
import { arg, connect } from "./cli"

const apply = process.argv.includes("--apply")
const outDir = arg("--out") ?? join("tests", "intel", "out")

const cell = (v: unknown) => { const s = v == null ? "" : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
const csv = (head: string[], rows: unknown[][]) => [head, ...rows].map((r) => r.map(cell).join(",")).join("\n") + "\n"

async function main() {
  const { db, target } = connect()
  if (apply && target === "prod" && arg("--confirm") !== "prod") throw new Error("Writing to prod needs --confirm prod")
  console.log(`[intel sync] target=${target}, ${apply ? "APPLY (writes)" : "dry run, read-only"}`)
  const d = await load(db)
  const plan = buildPlan(d)
  const md = report(d, plan, target)
  console.log(md.split("## 10 sample merges")[0])
  if (!apply) {
    const ops = diff(d, plan, await loadState(db))
    console.log("A run now would do:", JSON.stringify(countOps(ops), null, 2))
    if (ops.warnings.length) console.log("Warnings:\n  " + ops.warnings.join("\n  "))
    console.log(`Full report and CSVs in ${outDir}. Nothing written.`)
    return
  }
  const out = await runIntelSync(db, "script")
  const log = `# Run log (${new Date().toISOString().slice(0, 16)}Z)\n\n${JSON.stringify(out, null, 2)}\n`
  writeFileSync(join(outDir, "run-log.md"), log)
  console.log(JSON.stringify(out, null, 2))
  if (out.status === "failed") process.exit(1)
}

// ── report ───────────────────────────────────────────────────────────────────
function report(d: Loaded, p: Plan, target: string): string {
  mkdirSync(outDir, { recursive: true })
  const who = new Map(d.profiles.map((x) => [x.id, x.name ?? x.id]))
  const ncoName = new Map(d.ncos.map((c) => [c.id, c.name]))
  const list = [...p.cos.values()].sort((a, b) => b.appIds.length - a.appIds.length || a.key.localeCompare(b.key))
  const merges = list.filter((c) => new Set([...c.spellings.keys()].map(norm)).size > 1)
  writeFileSync(join(outDir, "companies.csv"), csv(["name", "key", "saved_jobs", "clients", "spellings", "boards", "last_saved", "only_on_networking_boards"],
    list.map((c) => [c.name, c.key, c.appIds.length, c.clients.size, c.spellings.size, [...c.boards].join(" "), c.lastSeen.slice(0, 10), c.boardOnly])))
  writeFileSync(join(outDir, "merges.csv"), csv(["company", "spelling", "rows", "joined_by"],
    merges.flatMap((c) => [...c.spellings].map(([s, v]) => [c.name, s, v.n, v.via]))))
  writeFileSync(join(outDir, "review.csv"), csv(["type", "detail"], p.review.map((r) => [r.type, r.detail])))
  writeFileSync(join(outDir, "personal-contacts.csv"), csv(["network_contact_id", "client", "contact", "title", "company", "relationship", "added_by", "why_flagged"],
    p.personal.map(({ ct, why }) => [ct.id, who.get(ct.client_profile_id), `${ct.first_name} ${ct.last_name}`, ct.title,
      ct.company_id ? ncoName.get(ct.company_id) : "", ct.relationship, ct.created_by_role, why])))
  writeFileSync(join(outDir, "excluded-profiles.csv"), csv(["profile_id", "name", "email", "saved_jobs", "board_companies", "contacts"],
    p.testProfiles.map((x) => [x.id, x.name, x.email, d.apps.filter((a) => a.profile_id === x.id).length,
      d.ncos.filter((c) => c.client_profile_id === x.id).length, d.ncts.filter((c) => c.client_profile_id === x.id).length])))

  const sample = merges.length <= 10 ? merges : Array.from({ length: 10 }, (_, i) => merges[Math.floor((i * merges.length) / 10)])
  const reviewTypes = p.review.reduce((m, r) => m.set(r.type, (m.get(r.type) ?? 0) + 1), new Map<string, number>())
  const gives = p.groups.reduce((n, g) => n + g.gives.length, 0)
  const now = Date.now(), D90 = 90 * 864e5
  const atLimit = p.groups.filter((g) => g.gives.filter((x) => now - Date.parse(x.at) <= D90).length >= 2).length
  let prev = Infinity
  const md = [
    `# Intel backfill (${target}, ${new Date().toISOString().slice(0, 16)}Z)`, "",
    "## Company count by step",
    ...p.steps.map(([s, n]) => { const flag = n > prev ? "  << WENT UP" : ""; prev = n; return `- ${s}: ${n}${flag}` }),
    `- **Final: ${p.cos.size}** (${list.filter((c) => !c.boardOnly).length} with saved jobs, ${list.filter((c) => c.boardOnly).length} only on networking boards)`,
    `- If the website lookup merged every near-duplicate candidate: ${p.ifLookupMergedAll}`, "",
    "## Companies",
    `- Test profiles left out: ${p.testProfiles.length} (excluded-profiles.csv)`,
    `- Saved jobs to link: ${p.appKey.size}; board companies to link: ${p.ncoKey.size}`,
    `- Auto-merges: ${merges.length} companies gather ${merges.reduce((n, c) => n + c.spellings.size, 0)} spellings`,
    `- Employer taken from the job link: ${p.fromLink}; dropped (no name, no employer in link): ${p.dropped}; junk rows: ${p.junkRows}`,
    `- Sites with 4+ unrelated names, treated as aggregators: ${p.newAggregators.length ? p.newAggregators.join(", ") : "none"}`, "",
    "## Review", `- Items: ${p.review.length}`, ...[...reviewTypes].map(([t, n]) => `  - ${t}: ${n}`), "",
    "## Contacts",
    ...p.contactSteps.map(([s, n]) => `- ${s}: ${n}`),
    `- Shared contacts to create: ${p.groups.length} (${p.groups.filter((g) => g.gives.length > 1).length} on 2+ clients' boards)`,
    `- Gives rows (contact x client): ${gives}; at the 2-in-90 limit today: ${atLimit}`,
    `- Kept contacts that look personal (shared, as decided): ${p.personal.length} (personal-contacts.csv)`, "",
    "## 10 sample merges",
    ...sample.map((c) => `- **${c.name}** <- ${[...c.spellings].map(([s, v]) => `"${s}" (${v.n}, ${v.via})`).join(", ")}`), "",
    "## Top 15 Review items",
    ...p.review.slice(0, 15).map((r) => `- ${r.type}: ${r.detail}`), "",
  ].join("\n")
  writeFileSync(join(outDir, "report.md"), md)
  return md
}


main().catch((e) => { console.error(e); process.exit(1) })
