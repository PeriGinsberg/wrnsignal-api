// tests/intel/plan.ts
//
// The intel backfill plan: which shared companies and contacts to create from
// signal_applications, network_companies and network_contacts, and which rows
// link to them. Pure: it takes the loaded rows and returns the plan. Both
// backfill.ts (report, then --apply) and backfill-check.ts (verify) build the
// same plan from the same rules, so the check compares the database with
// exactly what the backfill meant to write.
//
// Rules, from docs/intel-database-decisions.md and the 2026-12-03 decisions:
//   - test profiles are left out entirely (excluded-profiles.csv lists them)
//   - contacts: skip client-added rows and relationship 'personal'; affinity /
//     alum contacts are shared
//   - aggregators and hiring software never count as an employer's board
//   - names lose case, punctuation, Workday entity codes, legal words, trailing
//     Careers / .jobs, and spacing/&/and before they are compared;
//     employer_aliases then applies; a hiring platform saved as the employer
//     takes the employer from the job link
//   - junk: a company named "test" and contacts named "Test Test" are dropped
//   - an application whose board company resolves elsewhere follows the board
//     company (board wins) and is listed for Review

import { createClient, type SupabaseClient } from "@supabase/supabase-js"

// ── connection ───────────────────────────────────────────────────────────────
export const REFS = { dev: "zydrqckpwidipwbhrfgd", prod: "ejhnokcnahauvrcbcmic" } as const
export type Target = keyof typeof REFS
export const arg = (n: string) => (process.argv.includes(n) ? process.argv[process.argv.indexOf(n) + 1] : undefined)

export function connect(): { db: SupabaseClient; target: Target; url: string } {
  const target = arg("--target") as Target
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!target || !REFS[target]) throw new Error("Pass --target dev or --target prod")
  if (!url || !key) throw new Error("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the shell")
  if (!url.includes(REFS[target])) throw new Error(`--target ${target} but SUPABASE_URL is ${url}. Aborting.`)
  return { db: createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }), target, url }
}

export async function all<T>(db: SupabaseClient, table: string, cols: string): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from(table).select(cols).order("id").range(from, from + 999)
    if (error) throw new Error(`${table}: ${error.message}`)
    out.push(...((data ?? []) as T[]))
    if (!data || data.length < 1000) return out
  }
}

// ── rows ─────────────────────────────────────────────────────────────────────
export type App = { id: string; profile_id: string; company_name: string | null; job_title: string | null; job_url: string | null; company_id: string | null; created_at: string }
export type NCo = { id: string; client_profile_id: string; name: string; domain: string | null }
export type NCt = { id: string; client_profile_id: string; company_id: string | null; first_name: string; last_name: string; title: string | null
  email: string | null; linkedin_url: string | null; relationship: string | null; segment: string | null; source: string | null
  notes: string | null; additional_info: string | null; created_by_role: string; created_by_id: string | null; created_at: string }
export type Profile = { id: string; name: string | null; email: string | null }
export type Loaded = { apps: App[]; ncos: NCo[]; ncts: NCt[]; aliases: { alias: string; canonical: string }[]; profiles: Profile[] }

export async function load(db: SupabaseClient): Promise<Loaded> {
  const [apps, ncos, ncts, aliases, profiles] = await Promise.all([
    all<App>(db, "signal_applications", "id, profile_id, company_name, job_title, job_url, company_id, created_at"),
    all<NCo>(db, "network_companies", "id, client_profile_id, name, domain"),
    all<NCt>(db, "network_contacts", "id, client_profile_id, company_id, first_name, last_name, title, email, linkedin_url, relationship, segment, source, notes, additional_info, created_by_role, created_by_id, created_at"),
    all<{ alias: string; canonical: string }>(db, "employer_aliases", "id, alias, canonical"),
    all<Profile>(db, "client_profiles", "id, name, email"),
  ])
  return { apps, ncos, ncts, aliases, profiles }
}

// ── test profiles ────────────────────────────────────────────────────────────
const TEST_NAME = /test|clone|demo|fixture|smoke|probe|sample|dummy|fake/i
const TEST_EMAIL = /\+test|test@|@example\.|\.test$|probe|clone|demo|fixture/i
export const isTestProfile = (p: Profile) => TEST_NAME.test(p.name ?? "") || TEST_EMAIL.test(p.email ?? "")

// ── names ────────────────────────────────────────────────────────────────────
// norm() is public.ingest_norm_text (20261026_ingest_norm_text_invisibles.sql).
const INVISIBLES = /[­͏؜᠎​-‏‪-‮⁠-⁯︀-️﻿]/g
export const norm = (v: string | null | undefined) =>
  (v ?? "").replace(INVISIBLES, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim()

// On the normalized name: Workday entity code in front ("1000 merck sharp
// dohme llc", "le001 the team"), legal words, "careers" / "jobs" at the end, a
// leading "the", then spacing and "&"/"and". The code must be 4+ digits or
// letters + 3 digits, so "100 Thieves" and "84 Lumber" keep their numbers.
const LEGAL = new Set(["inc", "incorporated", "llc", "ltd", "limited", "corp", "corporation", "co", "company",
  "plc", "lp", "llp", "pllc", "pc", "sa", "ag", "gmbh", "nv", "bv", "na", "usa", "us", "careers", "career", "jobs"])
export function clean(n: string): string {
  const t = n.replace(/^(?:\d{4,}|[a-z]{2}\d{3,}) (?=[a-z])/, "")
    .replace(/\bl l c\b/g, "llc").replace(/\bn a\b/g, "na").replace(/\bl p\b/g, "lp").split(" ").filter(Boolean)
  if (t[0] === "the" && t.length > 1) t.shift()
  while (t.length > 1 && LEGAL.has(t[t.length - 1])) t.pop()
  return t.join(" ").replace(/\band\b/g, "").replace(/\s+/g, "")
}
const JUNK_COMPANY = new Set(["test"])

// ── links ────────────────────────────────────────────────────────────────────
export type Link =
  | { kind: "board"; source: string; slug: string; names: boolean } // names: the slug is a readable employer name
  | { kind: "repost"; site: string }
  | { kind: "software" }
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
// Tenant subdomains that are codes rather than names: they group names on one
// board, never name a company.
const CODED_SUB: [RegExp, string][] = [
  [/^([a-z0-9-]+)\.(?:[a-z0-9-]+\.)*oraclecloud\.com$/, "oracle"], [/^([a-z0-9-]+)\.taleo\.net$/, "taleo"],
  [/^([a-z0-9-]+)\.csod\.com$/, "csod"], [/^([a-z0-9-]+)\.avature\.net$/, "avature"],
  [/^([a-z0-9-]+)\.applytojob\.com$/, "jazzhr"], [/^([a-z0-9-]+)\.eightfold\.ai$/, "eightfold"],
  [/^([a-z0-9-]+)\.tal\.net$/, "oleeo"], [/^([a-z0-9-]+)\.recsolu\.com$/, "yello"],
  [/^([a-z0-9-]+)\.viglobalcloud\.com$/, "viglobal"], [/^([a-z0-9-]+)\.icims\.com$/, "icims"],
]
const SOFTWARE = /(^|\.)(adp\.com|paylocity\.com|paycomonline\.net|ultipro\.com|ukg\.net|dayforcehcm\.com|successfactors\.(com|eu)|myworkdaysite\.com|hirebridge\.com|applicantpro\.com|paycor\.com|recruitingbypaycor\.com|isolvedhire\.com|avahr\.com|teamtailor\.com|cloud\.sap|sap\.com|workable\.com|icims\.com|recsolu\.com|tal\.net|viglobalcloud\.com)$/
const REPOST = /(^|\.)(linkedin\.com|indeed\.com|glassdoor\.com|ziprecruiter\.com|joinhandshake\.com|simplyhired\.com|monster\.com|builtin[a-z]*\.(com|org)|wellfound\.com|google\.com|dice\.com|careerbuilder\.com|lensa\.com|jooble\.org|talent\.com|levels\.fyi|idealist\.org|usajobs\.gov|handshake\.com|ycombinator\.com|otta\.com|welcometothejungle\.com|efinancialcareers\.com|wayup\.com|ripplematch\.com|jobright\.ai|simplify\.jobs|hiring\.cafe|hiringcafe\.com|jobleads\.com|teamworkonline\.com|bebee\.com|interndock\.com|interninsider\.me|learn4good\.com|mediabistro\.com|tealhq\.com|trabajo\.org|vaia\.com|jobgether\.com|adzuna\.com|ladders\.com|theladders\.com|careerjet\.com|snagajob\.com|joblist\.com|salary\.com|jobilize\.com|remoterocketship\.com|talentify\.io|getwork\.com|recruit\.net|whatjobs\.com|jobsora\.com|upwork\.com|internships\.com|chegg\.com|parker-dewey\.com|parkerdewey\.com|untapped\.io|jobs\.workable\.com)$/

export function parseLink(raw: string | null | undefined): Link {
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
  const labels = host.split(".")
  const reg = labels.slice(/\.(co|com|org|ac)\.[a-z]{2}$/.test(host) ? -3 : -2).join(".")
  return { kind: "board", source: "site", slug: reg, names: false }
}
export const slugKey = (s: string) => s.replace(/[-_.\s]+/g, "").replace(/\d+$/, "")
const titleFromSlug = (s: string) => s.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())

const PLATFORM = "rippling|workday|greenhouse|lever|ashby|icims|smartrecruiters|jobvite|bamboohr|paylocity|paycom|adp|ukg|ultipro|taleo|successfactors|breezy|jazzhr|workable|recruitee|dayforce|teamtailor|oracle cloud|avature|eightfold"
export const PLATFORM_NAME = new RegExp(`^(${PLATFORM})( (recruiting|careers|jobs|ats|hiring|hr|talent|job board))+$|^(${PLATFORM})$`)

export const liKey = (u: string | null) => {
  const m = (u ?? "").toLowerCase().match(/linkedin\.com\/in\/([^/?#\s]+)/)
  if (!m) return null
  try { return decodeURIComponent(m[1]).replace(/\/$/, "") } catch { return m[1] }
}

// ── the plan ─────────────────────────────────────────────────────────────────
export type Row = { raw: string; client: string; app?: App; link: Link; nco?: NCo; k2: string; k3: string; k4: string; key: string; fromLink: boolean; boardWins?: boolean }
export type Spelling = { n: number; via: string }
export type Co = {
  key: string; name: string; spellings: Map<string, Spelling>; appIds: string[]; ncoIds: string[]
  clients: Set<string>; boards: Set<string>; namedBoards: Set<string>; lastSeen: string; boardOnly: boolean
}
export type ContactGroup = { key: string; companyKey: string | null; rows: NCt[]; rep: NCt; gives: { client: string; at: string; row: NCt }[] }
export type Plan = {
  testProfiles: Profile[]; rows: Row[]; steps: [string, number][]; cos: Map<string, Co>
  appKey: Map<string, string>; ncoKey: Map<string, string>
  review: { type: string; detail: string; weight: number }[]; newAggregators: string[]; ifLookupMergedAll: number
  fromLink: number; dropped: number; junkRows: number
  contactSteps: [string, number][]; groups: ContactGroup[]; junkContacts: number
  personal: { ct: NCt; why: string }[]; aliasCanonical: Map<string, string>
}

export function buildPlan(d: Loaded): Plan {
  const testProfiles = d.profiles.filter(isTestProfile)
  const isTest = new Set(testProfiles.map((p) => p.id))
  const apps = d.apps.filter((a) => !isTest.has(a.profile_id))
  const ncos = d.ncos.filter((c) => !isTest.has(c.client_profile_id))
  const aliasKey = new Map<string, string>()
  const aliasCanonical = new Map<string, string>() // key -> employer_aliases canonical text
  for (const a of d.aliases) { const ck = clean(norm(a.canonical)); aliasKey.set(clean(norm(a.alias)), ck); aliasCanonical.set(ck, a.canonical) }

  // Companies, step by step. Steps 1-4 map the previous key to a new one, so
  // they can only go down; step 5 can add (one platform name, several employers).
  const distinct = (xs: string[]) => new Set(xs.filter(Boolean)).size
  const rawOf = (s: string | null | undefined) => (s ?? "").trim()
  const steps: [string, number][] = [["0. Raw names, all profiles (exact text)", distinct([...d.apps.map((a) => rawOf(a.company_name)), ...d.ncos.map((c) => rawOf(c.name))])]]
  const rows: Row[] = [
    ...apps.map((a) => ({ raw: rawOf(a.company_name), client: a.profile_id, app: a, link: parseLink(a.job_url) })),
    ...ncos.map((c) => ({ raw: rawOf(c.name), client: c.client_profile_id, nco: c, link: null as Link })),
  ].map((r) => { const k2 = norm(r.raw), k3 = clean(k2), k4 = aliasKey.get(k3) ?? k3; return { ...r, k2, k3, k4, key: k4, fromLink: false } })
  steps.push(["1. Without test profiles", distinct(rows.map((r) => r.raw))])
  steps.push(["2. Case, punctuation, invisible characters", distinct(rows.map((r) => r.k2))])
  steps.push(["3. Workday codes, legal words, Careers/.jobs, spacing and &", distinct(rows.map((r) => r.k3))])
  steps.push(["4. employer_aliases", distinct(rows.map((r) => r.k4))])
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
  let junkRows = 0
  for (const r of rows) if (r.key && JUNK_COMPANY.has(r.key)) { r.key = ""; junkRows++ }
  steps.push(["6. Junk names (\"test\")", distinct(rows.map((r) => r.key))])

  // Board wins: an application linked to a board company follows it.
  const ncoKey = new Map(rows.filter((r) => r.nco && r.key).map((r) => [r.nco!.id, r.key]))
  const review: Plan["review"] = []
  for (const r of rows) {
    if (!r.app?.company_id) continue
    const bk = ncoKey.get(r.app.company_id)
    if (bk && r.key && bk !== r.key) {
      review.push({ type: "application and its board company disagree (board wins)", detail: `saved "${r.app.company_name}" vs board "${ncos.find((n) => n.id === r.app!.company_id)?.name}"`, weight: 2 })
      r.key = bk
      r.boardWins = true // linked to the board company, but its spelling is NOT that company's name
    }
  }
  const appKey = new Map(rows.filter((r) => r.app && r.key).map((r) => [r.app!.id, r.key]))

  // Build companies.
  const cos = new Map<string, Co>()
  const viaOf = (r: Row) =>
    r.fromLink ? "employer from job link"
      : r.k2.replace(/\s+/g, "") === r.key ? "same name (case, punctuation)"
      : r.k3 === r.key ? "codes, legal words, Careers/.jobs, spacing"
      : "employer_aliases"
  for (const r of rows) {
    if (!r.key) continue
    let c = cos.get(r.key)
    if (!c) { c = { key: r.key, name: "", spellings: new Map(), appIds: [], ncoIds: [], clients: new Set(), boards: new Set(), namedBoards: new Set(), lastSeen: "", boardOnly: true }; cos.set(r.key, c) }
    const name = r.boardWins ? "" : r.fromLink ? (r.raw && !PLATFORM_NAME.test(r.k2) ? r.raw : "") : r.raw
    if (name) { const s = c.spellings.get(name) ?? { n: 0, via: viaOf(r) }; s.n++; c.spellings.set(name, s) }
    c.clients.add(r.client)
    if (r.app) { c.boardOnly = false; c.appIds.push(r.app.id); if (r.app.created_at > c.lastSeen) c.lastSeen = r.app.created_at }
    if (r.nco) c.ncoIds.push(r.nco.id)
    if (r.link?.kind === "board") {
      c.boards.add(`${r.link.source}:${slugKey(r.link.slug)}`)
      if (r.link.names) c.namedBoards.add(`${r.link.source}|${r.link.slug}`)
    }
  }
  // Display name: employer_aliases' canonical text when the key came from
  // there; else the most used spelling that IS the cleaned name ("KPMG", not
  // "KPMG Careers"); else the most used spelling; else the link slug.
  for (const c of cos.values()) {
    const byUse = [...c.spellings].sort((a, b) => b[1].n - a[1].n || a[0].length - b[0].length).map(([s]) => s)
    const cleanOne = byUse.find((s) => norm(s).replace(/\band\b/g, "").replace(/\s+/g, "") === c.key)
    c.name = aliasCanonical.get(c.key) ?? cleanOne ?? byUse[0] ?? titleFromSlug(c.key)
  }

  for (const r of rows) if (r.app && r.k2 && PLATFORM_NAME.test(r.k2) && !r.fromLink)
    review.push({ type: "platform saved as employer, link names no employer", detail: `"${r.raw}" (${r.app.job_title ?? ""}) ${r.app.job_url ?? ""}`, weight: 1 })

  // Two names on one employer board: parent and brand, or a wrong link. A site
  // with 4+ unrelated names is an aggregator we have not listed: reported only.
  const byBoard = new Map<string, Set<string>>()
  for (const c of cos.values()) for (const b of c.boards) { const s = byBoard.get(b) ?? new Set(); s.add(c.key); byBoard.set(b, s) }
  const newAggregators: string[] = []
  for (const [b, ks] of byBoard) {
    if (ks.size < 2) continue
    if (b.startsWith("site:") && ks.size >= 4) { newAggregators.push(`${b.slice(5)} (${ks.size} names)`); continue }
    review.push({ type: "one employer board, several names (parent/brand?)", detail: `${b}: ${[...ks].map((k) => cos.get(k)!.name).join(" | ")}`, weight: 3 + ks.size })
  }

  // Near-duplicates for the website lookup; union-find gives the count if all merged.
  const parent = new Map<string, string>()
  const find = (k: string): string => { const p = parent.get(k) ?? k; if (p === k) return k; const r = find(p); parent.set(k, r); return r }
  const words = (c: Co) => norm(c.name).replace(/^the /, "").split(" ")
  const byFirst = new Map<string, Co[]>()
  for (const c of cos.values()) { const t = words(c)[0]; if (t) { const l = byFirst.get(t) ?? []; l.push(c); byFirst.set(t, l) } }
  for (const group of byFirst.values()) {
    if (group.length < 2 || group.length > 40) continue
    const toks = group.map((c) => ({ c, t: words(c) }))
    for (const x of toks) for (const y of toks) {
      if (x.t.length >= y.t.length || x.t.join(" ").length < 5) continue
      if (x.t.every((w, i) => y.t[i] === w)) {
        review.push({ type: "near-duplicate names (website lookup)", detail: `${x.c.name} | ${y.c.name}`, weight: Math.min(x.c.appIds.length, y.c.appIds.length) })
        parent.set(find(y.c.key), find(x.c.key))
      }
    }
  }
  review.sort((a, b) => b.weight - a.weight)
  const ifLookupMergedAll = new Set([...cos.keys()].map(find)).size

  // Contacts.
  const contactSteps: [string, number][] = [["All network_contacts", d.ncts.length]]
  const c1 = d.ncts.filter((c) => !isTest.has(c.client_profile_id)); contactSteps.push(["Without test profiles", c1.length])
  const c2 = c1.filter((c) => c.created_by_role !== "client"); contactSteps.push(["Without client-added", c2.length])
  const c3 = c2.filter((c) => c.relationship !== "personal"); contactSteps.push(["Without relationship 'personal'", c3.length])
  const isJunkContact = (c: NCt) => norm(c.first_name) === "test" && norm(c.last_name) === "test"
  const ncts = c3.filter((c) => !isJunkContact(c)); contactSteps.push(["Without junk (\"Test Test\")", ncts.length])
  const byGroup = new Map<string, NCt[]>()
  for (const ct of ncts) {
    const li = liKey(ct.linkedin_url)
    const ck = ct.company_id ? ncoKey.get(ct.company_id) : undefined
    const g = li ? `li:${li}` : ck ? `nm:${ck}|${norm(ct.first_name)}|${norm(ct.last_name)}` : `solo:${ct.id}`
    const l = byGroup.get(g) ?? []; l.push(ct); byGroup.set(g, l)
  }
  const groups: ContactGroup[] = [...byGroup].map(([key, rs]) => {
    // The representative: a row with a LinkedIn URL, then the newest.
    const rep = [...rs].sort((a, b) => Number(!!b.linkedin_url) - Number(!!a.linkedin_url) || b.created_at.localeCompare(a.created_at))[0]
    const first = new Map<string, NCt>()
    for (const r of rs) { const f = first.get(r.client_profile_id); if (!f || r.created_at < f.created_at) first.set(r.client_profile_id, r) }
    const companyKey = rep.company_id ? ncoKey.get(rep.company_id) ?? null : null
    return { key, companyKey, rows: rs, rep, gives: [...first].map(([client, row]) => ({ client, at: row.created_at, row })) }
  })
  const PERSONAL_REL = new Set(["affinity", "referred"])
  const PERSONAL_WORDS = /\b(family|friend|friends|alum|alumni|alumna|alumnus|mom|dad|mother|father|uncle|aunt|cousin|brother|sister|sibling|neighbou?r|parent|relative|classmate|roommate|fraternity|sorority|church|godparent|godfather|godmother|in-law|grandparent|grandfather|grandmother|personal)\b/i
  const personal = ncts.flatMap((ct) => {
    const why: string[] = []
    if (ct.relationship && PERSONAL_REL.has(ct.relationship)) why.push(`relationship=${ct.relationship}`)
    for (const f of ["segment", "source", "title", "notes", "additional_info"] as const) {
      const m = (ct[f] ?? "").match(PERSONAL_WORDS); if (m) why.push(`${f} says "${m[0]}"`)
    }
    return why.length ? [{ ct, why: why.join("; ") }] : []
  })

  return { testProfiles, rows, steps, cos, appKey, ncoKey, review, newAggregators, ifLookupMergedAll, fromLink, dropped, junkRows,
    contactSteps, groups, junkContacts: c3.length - ncts.length, personal, aliasCanonical }
}
