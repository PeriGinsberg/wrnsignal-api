// lib/intel/run.ts
//
// One recorded sync run: the overlap guard, the run log (intel_sync_runs) and
// the "shared tables never shrink" check around lib/intel/sync.ts. Used by the
// nightly route and by tests/intel/sync.ts. Alerting and the Healthchecks ping
// stay in the route: a script run should not page anyone.
//
// After a good sync, Claude tags what is still untagged (lib/intel/tagging.ts
// tagNew): the night's new saved jobs and companies. Only where
// INTEL_TAGGING_ENABLED=true (set on the production project only), so staging,
// which runs this cron against dev, never pays to tag dev rows. A tagging
// failure is a warning on an ok run, never a failed sync: untagged rows are
// picked up the next night.

import type { SupabaseClient } from "@supabase/supabase-js"
import { syncIntel, type Counts, type Totals } from "./sync"
import { tagNew, type TagCounts } from "./tagging"

const STALE_MS = 15 * 60_000
// No new tagging call starts after this much of the run; with a 60 s call
// timeout and one retry the route still ends inside its 300 s limit.
const TAG_BUDGET_MS = 150_000

export type RunOutcome =
  | { status: "ok"; runId: string; counts: Counts & Partial<TagCounts>; totals: Totals; warnings: string[]; ms: number; crashed: string[] }
  | { status: "skipped"; runId: string; reason: string }
  | { status: "failed"; runId: string | null; error: string; crashed: string[] }

export async function runIntelSync(db: SupabaseClient, trigger: "cron" | "manual" | "script"): Promise<RunOutcome> {
  const t0 = Date.now()
  const crashed: string[] = []
  let runId: string | null = null
  try {
    // Overlap guard. A 'running' row younger than 15 minutes is a run in
    // progress; an older one crashed or timed out and is closed as failed.
    const { data: running, error: rErr } = await db.from("intel_sync_runs").select("id, started_at").eq("status", "running")
    if (rErr) throw new Error(`read intel_sync_runs: ${rErr.message}`)
    for (const r of running ?? []) {
      if (Date.now() - Date.parse(r.started_at) < STALE_MS) {
        const { data } = await db.from("intel_sync_runs").insert({ trigger, status: "skipped", finished_at: new Date().toISOString(), error: `run ${r.id} still in progress` }).select("id").single()
        return { status: "skipped", runId: data?.id ?? "", reason: `run ${r.id} started ${r.started_at} is still in progress` }
      }
      crashed.push(`${r.id} (started ${r.started_at})`)
      await db.from("intel_sync_runs").update({ status: "failed", finished_at: new Date().toISOString(), error: "never finished: crashed or timed out" }).eq("id", r.id)
    }

    const { data: run, error: iErr } = await db.from("intel_sync_runs").insert({ trigger }).select("id").single()
    if (iErr) throw new Error(`start intel_sync_runs: ${iErr.message}`)
    runId = run.id

    const result = await syncIntel(db)

    // Nothing here deletes, so a shared table smaller than after the last good
    // run means something else removed rows. That is an alarm, not a quiet night.
    const { data: last } = await db.from("intel_sync_runs").select("totals").eq("status", "ok").order("started_at", { ascending: false }).limit(1).maybeSingle()
    const prev = (last?.totals ?? null) as Totals | null
    if (prev) {
      const shrank = (["companies", "aliases", "contacts", "gives", "evidence"] as const).filter((k) => result.before[k] < (prev[k] ?? 0))
      if (shrank.length) throw new Error(`shared tables shrank since the last good run: ${shrank.map((k) => `${k} ${prev[k]} -> ${result.before[k]}`).join(", ")}`)
    }

    const warnings = [...result.warnings]
    let counts: Counts & Partial<TagCounts> = result.counts
    if (process.env.INTEL_TAGGING_ENABLED === "true") {
      if (!process.env.ANTHROPIC_API_KEY) warnings.push("tagging skipped: no ANTHROPIC_API_KEY")
      else {
        try { counts = { ...counts, ...(await tagNew(db, t0 + TAG_BUDGET_MS)) } }
        catch (e: any) { warnings.push(`tagging failed: ${e?.message ?? e}`) }
      }
    }

    const ms = Date.now() - t0
    const { error: uErr } = await db.from("intel_sync_runs").update({
      status: "ok", finished_at: new Date().toISOString(), counts, totals: result.after, warnings,
    }).eq("id", runId)
    if (uErr) throw new Error(`finish intel_sync_runs: ${uErr.message}`)
    return { status: "ok", runId: runId!, counts, totals: result.after, warnings, ms, crashed }
  } catch (e: any) {
    const error = e?.message ?? String(e)
    if (runId) await db.from("intel_sync_runs").update({ status: "failed", finished_at: new Date().toISOString(), error }).eq("id", runId)
    return { status: "failed", runId, error, crashed }
  }
}
