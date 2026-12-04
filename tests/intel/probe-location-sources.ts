#!/usr/bin/env tsx
// tests/intel/probe-location-sources.ts
//
// READ-ONLY. Every place SIGNAL keeps a saved job's location, and how many
// saved jobs (signal_applications) and intel evidence rows have each one:
//
//   A  signal_applications.location             (text the tracker shows)
//   B  signal_applications.application_location (WHERE FOUND: LinkedIn, Company
//                                                Website... a channel, not a place)
//   C  jobfit_runs.result_json.job_signals.location.city, via jobfit_run_id
//   D  the same, via jobfit_runs.application_id (runs pointing at the job)
//   E  ...location.mode (remote / hybrid / in_person) when there is no city
//   F  postings.location, via posting_matches.signal_application_id
//   G  supporter_job_suggestions.location, via application_id
//   H  a "Location:" line in jobfit_runs.job_description
//
// Then how many evidence rows a place (A, C, D, F, G, H) would fill, in order.
// Prints counts and a few sample values; no client names.
//
//   NODE_OPTIONS=--use-system-ca npx tsx tests/intel/probe-location-sources.ts --target prod

import { connect } from "./cli"

const real = (v: unknown) => { const s = String(v ?? "").trim(); return s && !/^(unclear|null|undefined|n\/a)$/i.test(s) ? s : "" }
const LOC_LINE = /^\s*(?:job\s+)?locations?\s*[:\-]\s*(.{2,80})$/im

async function all<T>(q: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: any }>): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await q(from, from + 999)
    if (error) throw new Error(error.message)
    out.push(...(data ?? []))
    if ((data ?? []).length < 1000) return out
  }
}
async function inChunks<T>(ids: string[], q: (chunk: string[]) => PromiseLike<{ data: T[] | null; error: any }>): Promise<T[]> {
  const out: T[] = []
  for (let i = 0; i < ids.length; i += 150) {
    const { data, error } = await q(ids.slice(i, i + 150))
    if (error) throw new Error(error.message)
    out.push(...(data ?? []))
  }
  return out
}

async function main() {
  const { db, target } = connect()
  console.log(`[probe location sources] target=${target}, read-only`)

  const apps = await all<any>((f, t) => db.from("signal_applications").select("id, location, application_location, jobfit_run_id").order("id").range(f, t))
  const ev = await all<any>((f, t) => db.from("intel_job_evidence").select("id, signal_application_id, location").order("id").range(f, t))
  const appIds = apps.map((a) => a.id)
  const runIds = [...new Set(apps.map((a) => a.jobfit_run_id).filter(Boolean))] as string[]

  const sel = "id, application_id, loc:result_json->job_signals->location, job_description"
  const runsById = await inChunks<any>(runIds, (c) => db.from("jobfit_runs").select(sel).in("id", c))
  const runsByApp = await inChunks<any>(appIds, (c) => db.from("jobfit_runs").select(sel).in("application_id", c))
  const pm = await inChunks<any>(appIds, (c) => db.from("posting_matches").select("signal_application_id, posting_id").in("signal_application_id", c))
  const postings = await inChunks<any>([...new Set(pm.map((m) => m.posting_id))] as string[], (c) => db.from("postings").select("id, location").in("id", c))
  const sup = await inChunks<any>(appIds, (c) => db.from("supporter_job_suggestions").select("application_id, location").in("application_id", c))

  const runOf = new Map(runsById.map((r) => [r.id, r]))
  const appRuns = new Map<string, any[]>()
  for (const r of runsByApp) appRuns.set(r.application_id, [...(appRuns.get(r.application_id) ?? []), r])
  const postLoc = new Map(postings.map((p) => [p.id, real(p.location)]))
  const pmLoc = new Map<string, string>()
  for (const m of pm) if (postLoc.get(m.posting_id)) pmLoc.set(m.signal_application_id, postLoc.get(m.posting_id)!)
  const supLoc = new Map(sup.filter((s) => real(s.location)).map((s) => [s.application_id, real(s.location)]))

  type Src = { A: string; B: string; C: string; D: string; E: string; F: string; G: string; H: string }
  const src = new Map<string, Src>()
  for (const a of apps) {
    const r1 = a.jobfit_run_id ? runOf.get(a.jobfit_run_id) : undefined
    const rs = [r1, ...(appRuns.get(a.id) ?? [])].filter(Boolean)
    const city = (r: any) => real(r?.loc?.city)
    const jd = rs.map((r) => (String(r.job_description ?? "").match(LOC_LINE)?.[1] ?? "").trim()).find(Boolean) ?? ""
    src.set(a.id, {
      A: real(a.location), B: real(a.application_location),
      C: city(r1), D: rs.map(city).find(Boolean) ?? "",
      E: rs.map((r) => real(r?.loc?.mode)).find(Boolean) ?? "",
      F: pmLoc.get(a.id) ?? "", G: supLoc.get(a.id) ?? "", H: jd,
    })
  }

  const KEYS: (keyof Src)[] = ["A", "B", "C", "D", "E", "F", "G", "H"]
  const NAME: Record<keyof Src, string> = {
    A: "signal_applications.location", B: "application_location (channel, not a place)",
    C: "jobfit job_signals.location.city (jobfit_run_id)", D: "jobfit city (any run linked either way)",
    E: "jobfit location.mode (remote/hybrid/in_person)", F: "postings.location (sourced jobs)",
    G: "supporter_job_suggestions.location", H: '"Location:" line in job_description',
  }
  const evApps = ev.map((e) => e.signal_application_id).filter((id) => src.has(id))
  console.log(`\nsaved jobs: ${apps.length}; jobfit runs linked: ${runsById.length} by jobfit_run_id, ${runsByApp.length} by application_id`)
  console.log(`evidence rows: ${ev.length}; with location now: ${ev.filter((e) => real(e.location)).length}; saved job still there: ${evApps.length}`)
  console.log(`\n${"source".padEnd(52)} saved jobs   evidence rows   samples`)
  for (const k of KEYS) {
    const nApps = apps.filter((a) => src.get(a.id)![k]).length
    const nEv = evApps.filter((id) => src.get(id)![k]).length
    const samples = [...new Set(apps.map((a) => src.get(a.id)![k]).filter(Boolean))].slice(0, 4).join(" | ")
    console.log(`${k} ${NAME[k].padEnd(50)} ${String(nApps).padStart(10)}   ${String(nEv).padStart(13)}   ${samples.slice(0, 90)}`)
  }

  const counts = new Map<string, number>()
  for (const v of apps.map((a) => src.get(a.id)!.B)) counts.set(v || "(blank)", (counts.get(v || "(blank)") ?? 0) + 1)
  console.log(`\nB values: ${[...counts].sort((a, b) => b[1] - a[1]).map(([v, n]) => `${v} ${n}`).join(", ")}`)

  console.log("\nevidence rows a place would fill, adding sources in order:")
  let filled = new Set<string>()
  for (const k of ["A", "D", "F", "G", "H", "E"] as (keyof Src)[]) {
    filled = new Set([...filled, ...evApps.filter((id) => src.get(id)![k])])
    console.log(`  + ${k}: ${filled.size} of ${ev.length}`)
  }
  const disagree = apps.filter((a) => { const s = src.get(a.id)!; return s.A && s.D && s.A.toLowerCase() !== s.D.toLowerCase() }).length
  console.log(`\nA and D both set but different: ${disagree}`)
}

main().catch((e) => { console.error(e); process.exit(1) })
