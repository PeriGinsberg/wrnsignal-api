#!/usr/bin/env tsx
// tests/intel/backfill-dry-run.ts
//
// DRY RUN ONLY. Reads signal_applications, network_companies, network_contacts,
// employer_aliases and client_profiles, and reports what the intel backfill
// (supabase/migrations/20261208_intel_database.sql,
// docs/intel-database-decisions.md) WOULD create. It never writes: every call
// below is a select.
//
// Credentials come from the shell, never a .env file:
//   SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL), SUPABASE_SERVICE_ROLE_KEY
//
//   NODE_OPTIONS=--use-system-ca npx tsx tests/intel/backfill-dry-run.ts --target prod
//
// --target must match the database: dev is zydrqckpwidipwbhrfgd, prod is
// ejhnokcnahauvrcbcmic (DEVELOPMENT.md). A mismatch aborts.
//
// Output (contact names inside, so the folder is gitignored):
//   tests/intel/out/report.md              summary, step counts, 10 sample merges, top Review
//   tests/intel/out/companies.csv          every company the backfill would create
//   tests/intel/out/merges.csv             every auto-merge, spelling by spelling
//   tests/intel/out/review.csv             every Review item
//   tests/intel/out/personal-contacts.csv  kept contacts that still look like a client's own network
//   tests/intel/out/excluded-profiles.csv  profiles treated as test accounts
//
// Decided 2026-12-03 and applied here:
//   - test profiles (clone, Test, demo...) are left out entirely
//   - contacts: skip every client-added row and every relationship 'personal'
//   - aggregators and hiring software never count as an employer's board
//   - names lose Workday entity codes ("1000 Merck..."), trailing "Careers"
//     and ".jobs", and legal words before they are compared
// The website lookup is not part of a dry run: its candidates are Review items,
// and the report shows the count if every one of them merged.
//
// COMPANY COUNT BY STEP. Steps 1-4 each map the previous step's key to a new
// key, so their counts can only go down. Step 5 (employer from the job link)
// can add a company: one "Rippling Recruiting" can be several real employers.

import { createClient } from "@supabase/supabase-js"
import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"

const REFS = { dev: "zydrqckpwidipwbhrfgd", prod: "ejhnokcnahauvrcbcmic" } as const
const arg = (n: string) => (process.argv.includes(n) ? process.argv[process.argv.indexOf(n) + 1] : undefined)
const target = arg("--target") as keyof typeof REFS
const outDir = arg("--out") ?? join("tests", "intel", "out")
const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL
const key = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!target || !REFS[target]) throw new Error("Pass --target dev or --target prod")
if (!url || !key) throw new Error("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the shell")
if (!url.includes(REFS[target])) throw new Error(`--target ${target} but SUPABASE_URL is ${url}. Aborting.`)

const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })

async function all<T>(table: string, cols: string): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from(table).select(cols).order("id").range(from, from + 999)
    if (error) throw new Error(`${table}: ${error.message}`)
    out.push(...((data ?? []) as T[]))
    if (!data || data.length < 1000) return out
  }
}

// ── test profiles ────────────────────────────────────────────────────────────
const TEST_NAME = /test|clone|demo|fixture|smoke|probe|sample|dummy|fake/i
const TEST_EMAIL = /\+test|test@|@example\.|\.test$|probe|clone|demo|fixture/i

// ── names, one step at a time ────────────────────────────────────────────────
// Step 2: public.ingest_norm_text (20261026_ingest_norm_text_invisibles.sql).
const INVISIBLES = /[­͏؜᠎​-‏‪-‮⁠-⁯︀-️﻿]/g
const norm = (v: string | null | undefined) =>
  (v ?? "").replace(INVISIBLES, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim()

// Step 3, on the normalized name: Workday entity code in front ("1000 merck
// sharp dohme llc", "le001 the team"), legal words, "careers" / "jobs" at the
// end, a leading "the", then spacing and "&"/"and" ("capital one" = "capitalone").
// The code must be 4+ digits or letters+3 digits, so "100 Thieves" and
// "84 Lumber" keep their numbers.
const LEGAL = new Set(["inc", "incorporated", "llc", "ltd", "limited", "corp", "corporation", "co", "company",
  "plc", "lp", "llp", "pllc", "pc", "sa", "ag", "gmbh", "nv", "bv", "na", "usa", "us", "careers", "career", "jobs"])
function clean(n: string): string {
  const t = n.replace(/^(?:\d{4,}|[a-z]{2}\d{3,}) (?=[a-z])/, "")
    .replace(/\bl l c\b/g, "llc").replace(/\bn a\b/g, "na").replace(/\bl p\b/g, "lp").split(" ").filter(Boolean)
  if (t[0] === "the" && t.length > 1) t.shift()
  while (t.length > 1 && LEGAL.has(t[t.length - 1])) t.pop()
  return t.join(" ").replace(/\band\b/g, "").replace(/\s+/g, "")
}

// ── links ────────────────────────────────────────────────────────────────────
type Link =
  | { kind: "board"; source: string; slug: string; names: boolean } // names: the slug is a readable employer name
  | { kind: "repost"; site: string }
  | { kind: "software" } // hiring or payroll software that names no employer
  | null

const NAMED_PATH: Record<string, string> = {
  "boards.greenhouse.io": "greenhouse", "job-boards.greenhouse.io": "greenhouse", "boards.eu.greenhouse.io": "greenhouse",
  "job-boards.eu.greenhouse.io": "greenhouse", "jobs.lever.co": "lever", "jobs.eu.lever.co": "lever",
  "jobs.ashbyhq.com": "ashby", "jobs.smartrecruiters.com": "smartrecruiters", "careers.smartrecruiters.com": "smartrecruiters",
  "ats.rippling.com": "rippling", "apply.workable.com": "workable", "jobs.jobvite.com": "jobvite",
}
const NAMED_SUB: [RegExp, string][] = [
  [/^([a-z0-9-]+)\.wd\d+\.myworkdayjobs\.com$/, "workday"], [/^([a-z0-9-]+)\.bamboohr\.com$/, "bamboohr"],
  [/^([a-z0-9-]+)\.breezy\.hr$/, "breezy"], [/^([a-z0-9-]+)\.recruitee\.com$/, "recruitee"],
  [/^([a-z0-9-]+)\.teamtailor\.com$/, "teamtailor"], [/^(?:careers|jobs|uscareers|external)-([a-z0-9-]+)\.icims\.com$/, "icims"],
]
// Tenant subdomains that are codes rather than names: usable to group names on
// one board, never to name a company.
const CODED_SUB: [RegExp, string][] = [
  [/^([a-z0-9-]+)\.(?:[a-z0-9-]+\.)*oraclecloud\.com$/, "oracle"], [/^([a-z0-9-]+)\.taleo\.net$/, "taleo"],
  [/^([a-z0-9-]+)\.csod\.com$/, "csod"], [/^([a-z0-9-]+)\.avature\.net$/, "avature"],
  [/^([a-z0-9-]+)\.applytojob\.com$/, "jazzhr"], [/^([a-z0-9-]+)\.eightfold\.ai$/, "eightfold"],
  [/^([a-z0-9-]+)\.tal\.net$/, "oleeo"], [/^([a-z0-9-]+)\.recsolu\.com$/, "yello"],
  [/^([a-z0-9-]+)\.viglobalcloud\.com$/, "viglobal"], [/^([a-z0-9-]+)\.icims\.com$/, "icims"],
]
// Hiring or payroll software whose links name no employer we can read.
const SOFTWARE = /(^|\.)(adp\.com|paylocity\.com|paycomonline\.net|ultipro\.com|ukg\.net|dayforcehcm\.com|successfactors\.(com|eu)|myworkdaysite\.com|hirebridge\.com|applicantpro\.com|paycor\.com|recruitingbypaycor\.com|isolvedhire\.com|avahr\.com|teamtailor\.com|cloud\.sap|sap\.com|workable\.com|icims\.com|recsolu\.com|tal\.net|viglobalcloud\.com)$/
// Job boards and aggregators that repost other employers' jobs.
const REPOST = /(^|\.)(linkedin\.com|indeed\.com|glassdoor\.com|ziprecruiter\.com|joinhandshake\.com|simplyhired\.com|monster\.com|builtin[a-z]*\.(com|org)|wellfound\.com|google\.com|dice\.com|careerbuilder\.com|lensa\.com|jooble\.org|talent\.com|levels\.fyi|idealist\.org|usajobs\.gov|handshake\.com|ycombinator\.com|otta\.com|welcometothejungle\.com|efinancialcareers\.com|wayup\.com|ripplematch\.com|jobright\.ai|simplify\.jobs|hiring\.cafe|hiringcafe\.com|jobleads\.com|teamworkonline\.com|bebee\.com|interndock\.com|interninsider\.me|learn4good\.com|mediabistro\.com|tealhq\.com|trabajo\.org|vaia\.com|jobgether\.com|adzuna\.com|ladders\.com|theladders\.com|careerjet\.com|snagajob\.com|joblist\.com|salary\.com|jobilize\.com|remoterocketship\.com|talentify\.io|getwork\.com|recruit\.net|whatjobs\.com|jobsora\.com|upwork\.com|internships\.com|chegg\.com|parker-dewey\.com|parkerdewey\.com|untapped\.io|jobs\.workable\.com)$/

function parseLink(raw: string | null | undefined): Link {
  if (!raw || !raw.trim()) return null
  let u: URL
  try { u = new URL(/^https?:\/\//i.test(raw.trim()) ? raw.trim() : "https://" + raw.trim()) } catch { return null }
  const host = u.hostname.toLowerCase().replace(/^www\./, "")
  const path = u.pathname.split("/").filter(Boolean).map((s) => { try { return decodeURIComponent(s).toLowerCase() } catch { return s.toLowerCase() } })
  if (REPOST.test(host)) return { kind: "repost", site: host }
  const src = NAMED_PATH[host]
  if (src) {
    let slug = path[0]
    if (src === "greenhouse" && slug === "embed") slug = (u.searchParams.get("for") ?? "").toLowerCase()
    if (src === "rippling" && slug && /^[a-z]{2}-[a-z]{2}$/.test(slug)) slug = path[1]
    return slug ? { kind: "board", source: src, slug, names: true } : null
  }
  for (const [re, s] of NAMED_SUB) { const m = host.match(re); if (m) return { kind: "board", source: s, slug: m[1], names: true } }
  for (const [re, s] of CODED_SUB) { const m = host.match(re); if (m) return { kind: "board", source: s, slug: m[1], names: false } }
  if (SOFTWARE.test(host)) return { kind: "software" }
  // The employer's own site: the registrable domain groups names on one board.
  const labels = host.split(".")
  const reg = labels.slice(/\.(co|com|org|ac)\.[a-z]{2}$/.test(host) ? -3 : -2).join(".")
  return { kind: "board", source: "site", slug: reg, names: false }
}
const slugKey = (s: string) => s.replace(/[-_.\s]+/g, "").replace(/\d+$/, "")
const titleFromSlug = (s: string) => s.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())

// A hiring platform saved as the employer ("Rippling Recruiting").
const PLATFORM = "rippling|workday|greenhouse|lever|ashby|icims|smartrecruiters|jobvite|bamboohr|paylocity|paycom|adp|ukg|ultipro|taleo|successfactors|breezy|jazzhr|workable|recruitee|dayforce|teamtailor|oracle cloud|avature|eightfold"
const PLATFORM_NAME = new RegExp(`^(${PLATFORM})( (recruiting|careers|jobs|ats|hiring|hr|talent|job board))+$|^(${PLATFORM})$`)

// ── csv ──────────────────────────────────────────────────────────────────────
const cell = (v: unknown) => { const s = v == null ? "" : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
const csv = (head: string[], rows: unknown[][]) => [head, ...rows].map((r) => r.map(cell).join(",")).join("\n") + "\n"

// ── main ─────────────────────────────────────────────────────────────────────
type App = { id: string; profile_id: string; company_name: string | null; job_title: string | null; job_url: string | null; company_id: string | null; created_at: string }
type NCo = { id: string; client_profile_id: string; name: string; domain: string | null }
type NCt = { id: string; client_profile_id: string; company_id: string | null; first_name: string; last_name: string; title: string | null
  email: string | null; linkedin_url: string | null; relationship: string | null; segment: string | null; source: string | null
  notes: string | null; additional_info: string | null; created_by_role: string; created_at: string }
// One name on one row: a saved job or a networking board company.
type Row = { raw: string; client: string; app?: App; link: Link; nco?: NCo; k2: string; k3: string; k4: string; key: string; fromLink: boolean }

async function main() {
  console.log(`[intel dry run] target=${target}, read-only`)
  const [appsAll, ncosAll, nctsAll, aliases, profiles] = await Promise.all([
    all<App>("signal_applications", "id, profile_id, company_name, job_title, job_url, company_id, created_at"),
    all<NCo>("network_companies", "id, client_profile_id, name, domain"),
    all<NCt>("network_contacts", "id, client_profile_id, company_id, first_name, last_name, title, email, linkedin_url, relationship, segment, source, notes, additional_info, created_by_role, created_at"),
    all<{ alias: string; canonical: string }>("employer_aliases", "id, alias, canonical"),
    all<{ id: string; name: string | null; email: string | null }>("client_profiles", "id, name, email"),
  ])
  const who = new Map(profiles.map((p) => [p.id, p.name ?? p.id]))
  const testProfiles = profiles.filter((p) => TEST_NAME.test(p.name ?? "") || TEST_EMAIL.test(p.email ?? ""))
  const isTest = new Set(testProfiles.map((p) => p.id))
  const apps = appsAll.filter((a) => !isTest.has(a.profile_id))
  const ncos = ncosAll.filter((c) => !isTest.has(c.client_profile_id))
  const aliasKey = new Map<string, string>()
  for (const a of aliases) aliasKey.set(clean(norm(a.alias)), clean(norm(a.canonical)))

  // ── companies, step by step ───────────────────────────────────────────────
  const distinct = (xs: string[]) => new Set(xs.filter(Boolean)).size
  const rawOf = (s: string | null | undefined) => (s ?? "").trim()
  const steps: [string, number][] = []
  steps.push(["0. Raw names, all profiles (exact text)", distinct([...appsAll.map((a) => rawOf(a.company_name)), ...ncosAll.map((c) => rawOf(c.name))])])

  const rows: Row[] = [
    ...apps.map((a) => ({ raw: rawOf(a.company_name), client: a.profile_id, app: a, link: parseLink(a.job_url) })),
    ...ncos.map((c) => ({ raw: rawOf(c.name), client: c.client_profile_id, nco: c, link: null as Link })),
  ].map((r) => {
    const k2 = norm(r.raw), k3 = clean(k2), k4 = aliasKey.get(k3) ?? k3
    return { ...r, k2, k3, k4, key: k4, fromLink: false }
  })
  steps.push(["1. Without test profiles", distinct(rows.map((r) => r.raw))])
  steps.push(["2. Case, punctuation, invisible characters", distinct(rows.map((r) => r.k2))])
  steps.push(["3. Workday codes, legal words, Careers/.jobs, spacing and &", distinct(rows.map((r) => r.k3))])
  steps.push(["4. employer_aliases", distinct(rows.map((r) => r.k4))])

  // Step 5: a platform saved as the employer, or no name at all, takes the
  // employer from the job link; a short link name matches a company we have.
  const known = new Set(rows.map((r) => r.k4).filter(Boolean))
  let fromLink = 0, dropped = 0
  for (const r of rows) {
    const platform = !!r.k2 && PLATFORM_NAME.test(r.k2)
    if (r.k4 && !platform) continue
    if (r.link?.kind === "board" && r.link.names) {
      const sk = slugKey(r.link.slug)
      r.key = known.has(sk) ? sk : aliasKey.get(sk) ?? sk
      r.fromLink = true; fromLink++
    } else if (!r.k4) { r.key = ""; dropped++ }
  }
  steps.push(["5. Employer from the job link (platform names, blank names)", distinct(rows.map((r) => r.key))])

  // ── build the companies ───────────────────────────────────────────────────
  type Co = { key: string; spellings: Map<string, { n: number; via: string }>; apps: number; clients: Set<string>; boards: Set<string>; lastSeen: string; boardOnly: boolean }
  const cos = new Map<string, Co>()
  const viaOf = (r: Row) =>
    r.fromLink ? "employer from job link"
      : r.k2.replace(/\s+/g, "") === r.key ? "same name (case, punctuation)"
      : r.k3 === r.key ? "codes, legal words, Careers/.jobs, spacing"
      : "employer_aliases"
  for (const r of rows) {
    if (!r.key) continue
    let c = cos.get(r.key)
    if (!c) { c = { key: r.key, spellings: new Map(), apps: 0, clients: new Set(), boards: new Set(), lastSeen: "", boardOnly: true }; cos.set(r.key, c) }
    const name = r.fromLink && !r.raw ? titleFromSlug((r.link as any).slug) : r.fromLink && known.has(r.key) ? "" : r.raw
    if (name) { const s = c.spellings.get(name) ?? { n: 0, via: viaOf(r) }; s.n++; c.spellings.set(name, s) }
    c.clients.add(r.client)
    if (r.app) { c.boardOnly = false; c.apps++; if (r.app.created_at > c.lastSeen) c.lastSeen = r.app.created_at }
    if (r.link?.kind === "board") c.boards.add(`${r.link.source}:${slugKey(r.link.slug)}`)
  }
  for (const c of cos.values()) if (!c.spellings.size) c.spellings.set(titleFromSlug(c.key), { n: 1, via: "employer from job link" })

  // ── Review ────────────────────────────────────────────────────────────────
  const review: { type: string; detail: string; weight: number }[] = []
  for (const r of rows) if (r.app && r.k2 && PLATFORM_NAME.test(r.k2) && !r.fromLink)
    review.push({ type: "platform saved as employer, link names no employer", detail: `"${r.raw}" (${r.app.job_title ?? ""}) ${r.app.job_url ?? ""}`, weight: 1 })

  const keyOfApp = new Map(rows.filter((r) => r.app).map((r) => [r.app!.id, r.key]))
  const keyOfNco = new Map(rows.filter((r) => r.nco).map((r) => [r.nco!.id, r.key]))
  let linked = 0
  for (const a of apps) {
    if (!a.company_id) continue
    linked++
    const bk = keyOfNco.get(a.company_id), ak = keyOfApp.get(a.id)
    if (bk && ak && bk !== ak)
      review.push({ type: "application and its board company disagree (board wins)", detail: `saved "${a.company_name}" vs board "${ncos.find((n) => n.id === a.company_id)?.name}"`, weight: 2 })
  }

  // Two names on one employer board: parent and brand, or a wrong link. A
  // company's own site with 4+ unrelated names on it is an aggregator we have
  // not listed yet: reported, not reviewed.
  const byBoard = new Map<string, Set<string>>()
  for (const c of cos.values()) for (const b of c.boards) { const s = byBoard.get(b) ?? new Set(); s.add(c.key); byBoard.set(b, s) }
  const newAggregators: string[] = []
  for (const [b, ks] of byBoard) {
    if (ks.size < 2) continue
    if (b.startsWith("site:") && ks.size >= 4) { newAggregators.push(`${b.slice(5)} (${ks.size} names)`); continue }
    review.push({ type: "one employer board, several names (parent/brand?)", detail: `${b}: ${[...ks].map((k) => displayName(cos.get(k)!)).join(" | ")}`, weight: 3 + ks.size })
  }

  // Remaining near-duplicates (one name is the start of another): what the
  // website lookup would settle. Union-find gives the count if all merged.
  const parent = new Map<string, string>()
  const find = (k: string): string => { const p = parent.get(k) ?? k; if (p === k) return k; const r = find(p); parent.set(k, r); return r }
  const words = (c: Co) => norm(displayName(c)).replace(/^the /, "").split(" ")
  const byFirst = new Map<string, Co[]>()
  for (const c of cos.values()) { const t = words(c)[0]; if (t) { const l = byFirst.get(t) ?? []; l.push(c); byFirst.set(t, l) } }
  for (const group of byFirst.values()) {
    if (group.length < 2 || group.length > 40) continue
    const toks = group.map((c) => ({ c, t: words(c) }))
    for (const x of toks) for (const y of toks) {
      if (x.t.length >= y.t.length || x.t.join(" ").length < 5) continue
      if (x.t.every((w, i) => y.t[i] === w)) {
        review.push({ type: "near-duplicate names (website lookup)", detail: `${displayName(x.c)} | ${displayName(y.c)}`, weight: Math.min(x.c.apps, y.c.apps) })
        parent.set(find(y.c.key), find(x.c.key))
      }
    }
  }
  const ifLookupMergedAll = new Set([...cos.keys()].map(find)).size

  // ── contacts ──────────────────────────────────────────────────────────────
  const cSteps: [string, number][] = [["All network_contacts", nctsAll.length]]
  const ncts1 = nctsAll.filter((c) => !isTest.has(c.client_profile_id)); cSteps.push(["Without test profiles", ncts1.length])
  const ncts2 = ncts1.filter((c) => c.created_by_role !== "client"); cSteps.push(["Without client-added", ncts2.length])
  const ncts = ncts2.filter((c) => c.relationship !== "personal"); cSteps.push(["Without relationship 'personal'", ncts.length])

  const PERSONAL_REL = new Set(["affinity", "referred"])
  const PERSONAL_WORDS = /\b(family|friend|friends|alum|alumni|alumna|alumnus|mom|dad|mother|father|uncle|aunt|cousin|brother|sister|sibling|neighbou?r|parent|relative|classmate|roommate|fraternity|sorority|church|godparent|godfather|godmother|in-law|grandparent|grandfather|grandmother|personal)\b/i
  const liKey = (u: string | null) => {
    const m = (u ?? "").toLowerCase().match(/linkedin\.com\/in\/([^/?#\s]+)/)
    if (!m) return null
    try { return decodeURIComponent(m[1]).replace(/\/$/, "") } catch { return m[1] }
  }
  const groups = new Map<string, NCt[]>()
  for (const ct of ncts) {
    const li = liKey(ct.linkedin_url)
    const ck = ct.company_id ? keyOfNco.get(ct.company_id) : undefined
    const g = li ? `li:${li}` : ck ? `nm:${ck}|${norm(ct.first_name)}|${norm(ct.last_name)}` : `solo:${ct.id}`
    const l = groups.get(g) ?? []; l.push(ct); groups.set(g, l)
  }
  let crossClient = 0, gives = 0, overLimit = 0, blockedNow = 0, nameOnlyMerges = 0
  const now = Date.now(), D90 = 90 * 864e5
  for (const [g, rs] of groups) {
    const clients = new Map<string, string>()
    for (const r of rs) { const t = clients.get(r.client_profile_id); if (!t || r.created_at < t) clients.set(r.client_profile_id, r.created_at) }
    gives += clients.size
    if (clients.size > 1) { crossClient++; if (g.startsWith("nm:")) nameOnlyMerges++ }
    const ts = [...clients.values()].map((t) => Date.parse(t)).sort((a, b) => a - b)
    if (ts.some((t, i) => i >= 2 && t - ts[i - 2] <= D90)) overLimit++
    if (ts.filter((t) => now - t <= D90).length >= 2) blockedNow++
  }
  const personal = ncts.flatMap((ct) => {
    const why: string[] = []
    if (ct.relationship && PERSONAL_REL.has(ct.relationship)) why.push(`relationship=${ct.relationship}`)
    for (const f of ["segment", "source", "title", "notes", "additional_info"] as const) {
      const m = (ct[f] ?? "").match(PERSONAL_WORDS); if (m) why.push(`${f} says "${m[0]}"`)
    }
    return why.length ? [{ ct, why: why.join("; ") }] : []
  })

  // ── output ────────────────────────────────────────────────────────────────
  mkdirSync(outDir, { recursive: true })
  const list = [...cos.values()].sort((a, b) => b.apps - a.apps || a.key.localeCompare(b.key))
  const merges = list.filter((c) => new Set([...c.spellings.keys()].map(norm)).size > 1)
  writeFileSync(join(outDir, "companies.csv"), csv(["name", "key", "saved_jobs", "clients", "spellings", "boards", "last_saved", "only_on_networking_boards"],
    list.map((c) => [displayName(c), c.key, c.apps, c.clients.size, c.spellings.size, [...c.boards].join(" "), c.lastSeen.slice(0, 10), c.boardOnly])))
  writeFileSync(join(outDir, "merges.csv"), csv(["company", "spelling", "rows", "joined_by"],
    merges.flatMap((c) => [...c.spellings].map(([s, v]) => [displayName(c), s, v.n, v.via]))))
  review.sort((a, b) => b.weight - a.weight)
  writeFileSync(join(outDir, "review.csv"), csv(["type", "detail"], review.map((r) => [r.type, r.detail])))
  writeFileSync(join(outDir, "personal-contacts.csv"), csv(["network_contact_id", "client", "contact", "title", "company", "relationship", "added_by", "why_flagged"],
    personal.map(({ ct, why }) => [ct.id, who.get(ct.client_profile_id), `${ct.first_name} ${ct.last_name}`, ct.title,
      ct.company_id ? ncos.find((n) => n.id === ct.company_id)?.name : "", ct.relationship, ct.created_by_role, why])))
  writeFileSync(join(outDir, "excluded-profiles.csv"), csv(["profile_id", "name", "email", "saved_jobs", "board_companies", "contacts"],
    testProfiles.map((p) => [p.id, p.name, p.email, appsAll.filter((a) => a.profile_id === p.id).length,
      ncosAll.filter((c) => c.client_profile_id === p.id).length, nctsAll.filter((c) => c.client_profile_id === p.id).length])))

  const sample = merges.length <= 10 ? merges : Array.from({ length: 10 }, (_, i) => merges[Math.floor((i * merges.length) / 10)])
  const reviewTypes = review.reduce((m, r) => m.set(r.type, (m.get(r.type) ?? 0) + 1), new Map<string, number>())
  const single = list.filter((c) => c.clients.size === 1 && c.apps + (c.boardOnly ? 1 : 0) <= 1).length
  let prev = Infinity
  const md = [
    `# Intel backfill dry run (${target}, ${new Date().toISOString().slice(0, 16)}Z)`, "",
    "## Company count by step",
    ...steps.map(([s, n]) => { const flag = n > prev ? "  << WENT UP" : ""; prev = n; return `- ${s}: ${n}${flag}` }),
    `- **Final: ${cos.size}** (${list.filter((c) => !c.boardOnly).length} with saved jobs, ${list.filter((c) => c.boardOnly).length} only on networking boards)`,
    `- If the website lookup merged every near-duplicate candidate: ${ifLookupMergedAll}`,
    `- Companies seen once (one client, one row): ${single}`, "",
    "## Companies",
    `- Test profiles left out: ${testProfiles.length} (excluded-profiles.csv)`,
    `- Saved jobs read: ${apps.length} (${linked} already linked to a board company); board companies read: ${ncos.length}`,
    `- Auto-merges: ${merges.length} companies gather ${merges.reduce((n, c) => n + c.spellings.size, 0)} spellings`,
    `- Employer taken from the job link: ${fromLink}; dropped (no name, no employer in link): ${dropped}`,
    `- Saved jobs whose link is a reposting site: ${rows.filter((r) => r.link?.kind === "repost").length}`,
    `- Sites with 4+ unrelated names, treated as aggregators: ${newAggregators.length ? newAggregators.join(", ") : "none"}`, "",
    "## Review", `- Items: ${review.length}`, ...[...reviewTypes].map(([t, n]) => `  - ${t}: ${n}`), "",
    "## Contacts",
    ...cSteps.map(([s, n]) => `- ${s}: ${n}`),
    `- Shared contacts to create: ${groups.size} (${crossClient} on 2+ clients' boards, ${nameOnlyMerges} of those matched on company + name only)`,
    `- Gives rows (contact x client): ${gives}`,
    `- Already over 2-in-90 at some point: ${overLimit}; at the limit today from backfilled gives: ${blockedNow}`,
    `- Kept contacts that still look personal (affinity, referred, alum...): ${personal.length} (personal-contacts.csv)`, "",
    "## 10 sample merges",
    ...sample.map((c) => `- **${displayName(c)}** <- ${[...c.spellings].map(([s, v]) => `"${s}" (${v.n}, ${v.via})`).join(", ")}`), "",
    "## Top 15 Review items",
    ...review.slice(0, 15).map((r) => `- ${r.type}: ${r.detail}`), "",
  ].join("\n")
  writeFileSync(join(outDir, "report.md"), md)
  console.log(md.split("## 10 sample merges")[0])
  console.log(`Full report and CSVs in ${outDir}`)
}

function displayName(c: { spellings: Map<string, { n: number }> }): string {
  return [...c.spellings].sort((a, b) => b[1].n - a[1].n || a[0].length - b[0].length)[0][0]
}

main().catch((e) => { console.error(e); process.exit(1) })
