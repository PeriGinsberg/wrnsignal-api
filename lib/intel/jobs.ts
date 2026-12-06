// lib/intel/jobs.ts
//
// The Intel Jobs view: saved jobs (intel_job_evidence) grouped into one row per
// job. Pure, so it is tested on made-up saves (lib/intel/jobs.test.ts).
//
// The rule (chosen 2026-12-06 from tests/intel/results/jobs-dedupe-report.txt):
// two saves are one job when they are at the same company (after merges) with
// the same title, OR when their links name the same posting. City plays no
// part: over half of saves have none, and two cities on one link is usually one
// posting open in both. Placeholder titles ("(Unknown Role)") never join on
// title, and a link that names no single posting (a careers home page, a
// ZipRecruiter share redirect) never joins on link.

import type { FilterJob } from "./filters"
import { jobMetros, jobRegions } from "./regions"

export type JobSave = {
  id: string
  companyId: string // already followed to the company kept after merges
  clientId: string | null
  byCoach?: boolean // added in Intel by a coach, no client (intel_job_evidence.source 'coach')
  title: string | null
  url: string | null
  savedAt: string
  location: string | null
  aiCities: string[] | null
  workMode: string | null
  role: string | null
}

export type IntelJob = {
  key: string // the group's oldest save id: stable while saves only join
  companyId: string
  title: string
  city: string | null
  clients: number
  clientIds: string[] // distinct, newest save first
  byCoach: boolean // a coach added it in Intel (one of its saves has no client by design)
  saves: number
  lastSaved: string
  links: string[] // one per posting, newest save first
  saveIds: string[]
  savedJobs: FilterJob[]
}

// a link reduced to the posting: host + path, plus the query keys that carry a job id
const ID_KEYS = /^(gh_jid|jk|vjk|jobid|job_id|jid|currentjobid|id|reqid|req_id|requisitionid|postingid|pid|ajid)$/i
export function postingKey(u: string | null | undefined): string | null {
  if (!u) return null
  try {
    const x = new URL(u.trim())
    if (!/^https?:$/.test(x.protocol)) return null
    const host = x.hostname.toLowerCase().replace(/^www\./, "")
    const path = x.pathname.replace(/\/+$/, "").toLowerCase()
    if (host.endsWith("linkedin.com")) {
      const id = path.match(/\/jobs\/view\/(?:[^/]*-)?(\d{6,})/)?.[1] ?? x.searchParams.get("currentJobId")
      if (id) return `linkedin/${id}`
    }
    const gh = x.searchParams.get("gh_jid") ?? (/greenhouse\.io$/.test(host) ? path.match(/\/jobs\/(\d{6,})$/)?.[1] : null)
    if (gh && /greenhouse\.io$/.test(host)) return `greenhouse/${gh}`
    const keep = [...x.searchParams].filter(([k]) => ID_KEYS.test(k)).map(([k, v]) => `${k.toLowerCase()}=${v}`).sort()
    return `${host}${path}${keep.length ? "?" + keep.join("&") : ""}`
  } catch {
    return null
  }
}
/** The key names one posting, not a careers home page, a search or a share redirect. */
export function namesOnePosting(key: string | null): boolean {
  if (!key) return false
  if (/^(linkedin|greenhouse)\/\d/.test(key)) return true
  if (/job-redirect|\/share$/.test(key)) return false
  return /\d{4,}|[?&](gh_jid|jk|vjk|id|jobid|jid)=/.test(key) || /\/(job|jobs|posting|postings|careers?|p)\/[^/?]*[a-z0-9-]{12,}/.test(key)
}

export const normTitle = (t: string | null | undefined) => (t ?? "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim()
const PLACEHOLDER_TITLE = /^(unknown( role)?|n a|none|untitled( job)?|job|position|role)$/
const isUrl = (t: string) => /^https?:\/\//i.test(t.trim())

const mostCommon = (xs: string[]) => {
  const n = new Map<string, number>()
  for (const x of xs) n.set(x, (n.get(x) ?? 0) + 1)
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
}

export function groupJobs(saves: JobSave[]): IntelJob[] {
  const parent = saves.map((_, i) => i)
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])))
  const first = new Map<string, number>()
  const join = (key: string, i: number) => { const j = first.get(key); if (j === undefined) first.set(key, i); else parent[find(i)] = find(j) }
  const keys = saves.map((s) => postingKey(s.url))
  saves.forEach((s, i) => {
    const t = normTitle(s.title)
    if (t && !PLACEHOLDER_TITLE.test(t) && !isUrl(s.title ?? "")) join(`t|${s.companyId}|${t}`, i)
    if (namesOnePosting(keys[i])) join(`l|${keys[i]}`, i)
  })
  const groups = new Map<number, number[]>()
  saves.forEach((_, i) => { const r = find(i); (groups.get(r) ?? groups.set(r, []).get(r)!).push(i) })

  return [...groups.values()].map((idx) => {
    const rows = idx.map((i) => saves[i]).sort((a, b) => b.savedAt.localeCompare(a.savedAt))
    // the title most saves use, real titles over pasted links; ties go to the newest
    const titles = rows.map((r) => (r.title ?? "").trim()).filter((t) => t && !isUrl(t))
    const city = mostCommon(rows.map((r) => r.aiCities?.[0] ?? r.location ?? "").map((c) => c.trim()).filter(Boolean))
    // one link per posting; a link that names no single posting is shown only
    // when the row has nothing better, and never counts as a second posting
    const links: string[] = [], seen = new Set<string>()
    for (const r of rows) {
      const k = postingKey(r.url)
      if (!r.url || !k || !namesOnePosting(k) || seen.has(k)) continue
      seen.add(k); links.push(r.url.trim())
    }
    if (!links.length) { const any = rows.find((r) => postingKey(r.url)); if (any) links.push(any.url!.trim()) }
    // the company of the newest save: a link can join saves filed under two companies
    return {
      key: [...rows].sort((a, b) => a.savedAt.localeCompare(b.savedAt) || a.id.localeCompare(b.id))[0].id,
      companyId: rows[0].companyId,
      title: mostCommon(titles) ?? (rows[0].title?.trim() || "Untitled job"),
      city,
      clients: new Set(rows.map((r) => r.clientId).filter(Boolean)).size,
      clientIds: [...new Set(rows.map((r) => r.clientId).filter((x): x is string => !!x))],
      byCoach: rows.some((r) => r.byCoach === true),
      saves: rows.length,
      lastSaved: rows[0].savedAt,
      links,
      saveIds: rows.map((r) => r.id),
      savedJobs: rows.map((r) => ({
        role: r.role,
        regions: jobRegions({ ai_cities: r.aiCities, location: r.location, work_mode: r.workMode }),
        metros: jobMetros({ ai_cities: r.aiCities, location: r.location }),
        saved: r.savedAt,
      })),
    }
  })
}

/** How many postings a row's links name: "2 postings" when they differ. */
export const postingCount = (j: Pick<IntelJob, "links">) => j.links.length

// Job boards send HTML, often entity-encoded (Greenhouse): show it as plain text.
const decode = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
  .replace(/&nbsp;/g, " ").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/&amp;/g, "&")
export const htmlToText = (h: string) => {
  if (!/<[a-z/][^>]*>|&lt;/i.test(h)) return h
  const t = decode(decode(h))
    .replace(/<\s*br\s*\/?>/gi, "\n").replace(/<li[^>]*>/gi, "\n• ")
    .replace(/<\/li\s*>/gi, "").replace(/<\/(p|div|ul|ol|h[1-6])\s*>/gi, "\n").replace(/<[^>]+>/g, "")
  return t.split("\n").map((l) => l.replace(/[ \t]+/g, " ").trim()).join("\n").replace(/\n{3,}/g, "\n\n").trim()
}
