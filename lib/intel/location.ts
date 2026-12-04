// lib/intel/location.ts
//
// Where a saved job is, for its intel evidence row. A saved job's own location
// field is filled only when JobFit found a city or the client typed one, so
// most jobs need a fallback. The rule (Peri, 2026-12-04), first real place wins:
//
//   1. signal_applications.location (the client's own value when they edited it)
//   2. the JobFit city: job_signals.location.city on the run named by
//      jobfit_run_id, then on the newest run whose application_id is the job
//   3. the job queue posting: postings.location through posting_matches,
//      oldest match first; "2 Locations" is a count, not a place, and
//      "Anywhere" reads as Remote
//   4. "Remote", only when the first run with a known work mode says remote.
//      Hybrid and on-site without a city say nothing about where.
//
// The "Location:" line in the job description is not used: too noisy.
// Migration 20261212_intel_job_evidence_location_fallbacks.sql is the same rule
// in SQL for the backfill; tests/intel/locations-dry-run.ts checks they agree.

import type { SupabaseClient } from "@supabase/supabase-js"

export type RunLoc = { id: string; application_id: string | null; created_at: string; city: string | null; mode: string | null }
export type LocationSources = { saved: string | null; runs: RunLoc[]; postings: (string | null)[] }

const NOT_A_PLACE = new Set(["unclear", "null", "undefined", "n/a", "none"])
export const realText = (v: unknown): string | null => {
  const s = String(v ?? "").trim()
  return s && !NOT_A_PLACE.has(s.toLowerCase()) ? s : null
}
const postingPlace = (v: string | null): string | null => {
  const s = realText(v)
  if (!s || /^[0-9]+\s+locations?$/i.test(s)) return null
  return /^anywhere\b/i.test(s) ? "Remote" : s
}

/** Runs in preference order: the one jobfit_run_id names, then newest first. */
export function orderRuns(runs: RunLoc[], jobfitRunId: string | null): RunLoc[] {
  const seen = new Set<string>()
  return [...runs]
    .sort((a, b) => Number(b.id === jobfitRunId) - Number(a.id === jobfitRunId) || b.created_at.localeCompare(a.created_at))
    .filter((r) => !seen.has(r.id) && !!seen.add(r.id))
}

export type LocationSource = "saved job" | "jobfit city" | "job queue posting" | "remote"

/** The location and which step gave it. */
export function pickLocationWithSource(s: LocationSources): { location: string; source: LocationSource } | null {
  const saved = realText(s.saved)
  if (saved) return { location: saved, source: "saved job" }
  for (const r of s.runs) { const c = realText(r.city); if (c) return { location: c, source: "jobfit city" } }
  for (const p of s.postings) { const c = postingPlace(p); if (c) return { location: c, source: "job queue posting" } }
  const mode = s.runs.map((r) => realText(r.mode)).find(Boolean)
  return mode?.toLowerCase() === "remote" ? { location: "Remote", source: "remote" } : null
}

export const pickLocation = (s: LocationSources): string | null => pickLocationWithSource(s)?.location ?? null

/** Everything pickLocation needs, for the given saved jobs. */
export async function loadLocationSources(
  db: SupabaseClient,
  apps: { id: string; location: string | null; jobfit_run_id: string | null }[],
): Promise<Map<string, LocationSources>> {
  const chunks = <T>(xs: T[]) => Array.from({ length: Math.ceil(xs.length / 150) }, (_, i) => xs.slice(i * 150, i * 150 + 150))
  const fetch = async <T>(ids: string[], q: (c: string[]) => PromiseLike<{ data: T[] | null; error: any }>) => {
    const out: T[] = []
    for (const c of chunks(ids)) { const { data, error } = await q(c); if (error) throw new Error(error.message); out.push(...(data ?? [])) }
    return out
  }
  const sel = "id, application_id, created_at, city:result_json->job_signals->location->>city, mode:result_json->job_signals->location->>mode"
  const appIds = apps.map((a) => a.id)
  const runIds = [...new Set(apps.map((a) => a.jobfit_run_id).filter(Boolean))] as string[]
  const [byId, byApp, matches] = await Promise.all([
    fetch<RunLoc>(runIds, (c) => db.from("jobfit_runs").select(sel).in("id", c)),
    fetch<RunLoc>(appIds, (c) => db.from("jobfit_runs").select(sel).in("application_id", c)),
    fetch<{ id: string; signal_application_id: string; posting_id: string; created_at: string }>(appIds, (c) =>
      db.from("posting_matches").select("id, signal_application_id, posting_id, created_at").in("signal_application_id", c)),
  ])
  const postings = await fetch<{ id: string; location: string | null }>([...new Set(matches.map((m) => m.posting_id))], (c) =>
    db.from("postings").select("id, location").in("id", c))
  const postingLoc = new Map(postings.map((p) => [p.id, p.location]))
  const runById = new Map(byId.map((r) => [r.id, r]))
  const runsOfApp = new Map<string, RunLoc[]>()
  for (const r of byApp) runsOfApp.set(r.application_id!, [...(runsOfApp.get(r.application_id!) ?? []), r])
  const matchesOf = new Map<string, typeof matches>()
  for (const m of matches) matchesOf.set(m.signal_application_id, [...(matchesOf.get(m.signal_application_id) ?? []), m])

  return new Map(apps.map((a) => {
    const own = a.jobfit_run_id ? runById.get(a.jobfit_run_id) : undefined
    const runs = orderRuns([...(own ? [own] : []), ...(runsOfApp.get(a.id) ?? [])], a.jobfit_run_id)
    const ms = [...(matchesOf.get(a.id) ?? [])].sort((x, y) => x.created_at.localeCompare(y.created_at) || x.id.localeCompare(y.id))
    return [a.id, { saved: a.location, runs, postings: ms.map((m) => postingLoc.get(m.posting_id) ?? null) }]
  }))
}
