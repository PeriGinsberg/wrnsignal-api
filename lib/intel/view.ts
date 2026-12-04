// lib/intel/view.ts
//
// Pure helpers for the Company Intel tab (app/dashboard/coach/intel): who may
// open it, and how evidence and contacts read on a company page. No database:
// tested on made-up rows in lib/intel/view.test.ts.

/**
 * Who may open Company Intel: the profile ids in INTEL_VIEWER_PROFILE_IDS
 * (comma separated). The page shows every coach's clients' names, so it is an
 * allowlist, not "any coach". Unset means nobody.
 */
export function isIntelViewer(profileId: string, list = process.env.INTEL_VIEWER_PROFILE_IDS): boolean {
  return (list ?? "").split(",").map((s) => s.trim()).filter(Boolean).includes(profileId)
}

import { LEGAL_WORDS } from "./names"

const DAY = 86_400_000
export const GIVE_LIMIT = 2
export const GIVE_WINDOW_DAYS = 90
export const REVERIFY_DAYS = 183 // about 6 months

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()

/**
 * The name to show: the stored name without a Workday entity code in front,
 * ".jobs" at the end, or trailing legal and careers words ("Tapestry, Inc.",
 * "KPMG Careers", "1000 Merck Sharp & Dohme LLC"). Case and the rest of the
 * spelling are kept. The sync already prefers a clean spelling when one exists;
 * this covers companies that never had one.
 */
export function displayName(name: string): string {
  let s = name.trim().replace(/^(?:\d{4,}|[A-Za-z]{2}\d{3,})\s+(?=[A-Za-z])/, "").replace(/\.jobs$/i, "")
  const t = s.split(/\s+/)
  const droppable = (w: string) => { const n = squash(w).replace(/ /g, ""); return !n || LEGAL_WORDS.has(n) }
  while (t.length > 1 && droppable(t[t.length - 1])) t.pop()
  s = t.join(" ").replace(/[\s,;:|\-–—]+$/, "")
  return s || name.trim()
}

/** "May 29" this year, "May 29, 2025" otherwise. */
export function shortDate(iso: string, now = Date.now()): string {
  const d = new Date(iso)
  const sameYear = d.getFullYear() === new Date(now).getFullYear()
  return d.toLocaleDateString("en-US", sameYear ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" })
}

/** One role across spellings: case, punctuation, (brackets) and requisition numbers do not count. */
export function roleKey(title: string | null | undefined): string {
  return squash((title ?? "").replace(/\([^)]*\)/g, " ").replace(/\b[a-z]{0,4}[-_]?\d{3,}[a-z0-9-]*\b/gi, " "))
}

export type EvidenceRow = { job_title: string | null; company_name: string | null; location: string | null; saved_at: string }
export type RoleGroup = { key: string; role: string; count: number; lastSeen: string; example: string }

/** Jobs we have proof of, by role: most saved first, then most recent. */
export function groupRoles(rows: EvidenceRow[]): RoleGroup[] {
  const by = new Map<string, EvidenceRow[]>()
  for (const r of rows) {
    const k = roleKey(r.job_title)
    if (!k) continue
    by.set(k, [...(by.get(k) ?? []), r])
  }
  return [...by].map(([key, rs]) => {
    const spell = new Map<string, number>()
    for (const r of rs) { const t = r.job_title!.trim(); spell.set(t, (spell.get(t) ?? 0) + 1) }
    const role = [...spell].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0][0]
    const newest = [...rs].sort((a, b) => b.saved_at.localeCompare(a.saved_at))[0]
    return { key, role, count: rs.length, lastSeen: newest.saved_at, example: newest.job_title!.trim() }
  }).sort((a, b) => b.count - a.count || b.lastSeen.localeCompare(a.lastSeen))
}

/**
 * One row per job: saved jobs with the same title, location and day are the
 * same posting saved by several clients. Newest first; `clients` counts
 * distinct clients (a client saving it twice is still one).
 */
export function mergeJobs<E extends { job_title: string | null; location: string | null; saved_at: string; client: string }>(rows: E[]): (E & { clients: number })[] {
  const by = new Map<string, { row: E; who: Set<string> }>()
  for (const r of [...rows].sort((a, b) => b.saved_at.localeCompare(a.saved_at))) {
    const k = `${squash(r.job_title ?? "")}|${squash(r.location ?? "")}|${r.saved_at.slice(0, 10)}`
    const g = by.get(k)
    if (g) g.who.add(r.client)
    else by.set(k, { row: r, who: new Set([r.client]) })
  }
  return [...by.values()].map((g) => ({ ...g.row, clients: g.who.size }))
}

/** Only http(s) links reach an href; "linkedin.com/in/x" gets https:// in front. */
export function safeUrl(u: string | null | undefined): string | null {
  const s = (u ?? "").trim()
  if (/^https?:\/\/\S+$/i.test(s)) return s
  return /^(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+\/\S*$/i.test(s) ? `https://${s}` : null
}

/** Where saved jobs were, most frequent first; spellings that differ only in case or punctuation are one. */
export function topLocations(rows: EvidenceRow[]): { location: string; count: number }[] {
  const by = new Map<string, { location: string; count: number }>()
  for (const r of rows) {
    const t = (r.location ?? "").trim()
    const k = squash(t)
    if (!k) continue
    const cur = by.get(k)
    if (cur) cur.count++
    else by.set(k, { location: t, count: 1 })
  }
  return [...by.values()].sort((a, b) => b.count - a.count || a.location.localeCompare(b.location))
}

/** The company's own job board, for the boards whose address the slug fully names. */
export function boardUrl(source: string | null, slug: string | null): string | null {
  if (!source || !slug || !/^[a-z0-9][a-z0-9_.-]*$/i.test(slug)) return null
  switch (source) {
    case "greenhouse": return `https://job-boards.greenhouse.io/${slug}`
    case "lever": return `https://jobs.lever.co/${slug}`
    case "ashby": return `https://jobs.ashbyhq.com/${slug}`
    case "smartrecruiters": return `https://jobs.smartrecruiters.com/${slug}`
    case "rippling": return `https://ats.rippling.com/${slug}/jobs`
    case "workable": return `https://apply.workable.com/${slug}`
    case "jobvite": return `https://jobs.jobvite.com/${slug}`
    case "bamboohr": return `https://${slug}.bamboohr.com/careers`
    case "breezy": return `https://${slug}.breezy.hr`
    case "recruitee": return `https://${slug}.recruitee.com`
    case "teamtailor": return `https://${slug}.teamtailor.com/jobs`
    default: return null // Workday and iCIMS addresses need more than the slug
  }
}

export function websiteUrl(domain: string | null): string | null {
  const d = (domain ?? "").trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, "")
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(d) ? `https://${d}` : null
}

/** A contact goes to at most GIVE_LIMIT clients in GIVE_WINDOW_DAYS. */
export function giveStatus(givenAt: string[], now = Date.now()): { recent: number; atLimit: boolean; freeOn: string | null } {
  const recent = givenAt.map((g) => Date.parse(g)).filter((t) => now - t <= GIVE_WINDOW_DAYS * DAY).sort((a, b) => a - b)
  const atLimit = recent.length >= GIVE_LIMIT
  // Free again when enough of the window's gives age out.
  const freeOn = atLimit ? new Date(recent[recent.length - GIVE_LIMIT] + GIVE_WINDOW_DAYS * DAY).toISOString() : null
  return { recent: recent.length, atLimit, freeOn }
}

/** Contacts expire: re-verify after about 6 months. */
export function verifyState(verifiedAt: string | null, now = Date.now()): "never" | "stale" | "current" {
  if (!verifiedAt) return "never"
  return now - Date.parse(verifiedAt) > REVERIFY_DAYS * DAY ? "stale" : "current"
}
