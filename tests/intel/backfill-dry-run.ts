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
//   tests/intel/out/report.md            summary, 10 sample merges, top Review
//   tests/intel/out/companies.csv        every company the backfill would create
//   tests/intel/out/merges.csv           every auto-merge, spelling by spelling
//   tests/intel/out/review.csv           every Review item
//   tests/intel/out/personal-contacts.csv  contacts that look like a client's own network
//
// The rules are the decisions doc's cleanup rules, minus the website lookup
// (that step is not part of a dry run; its candidates are listed as Review).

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

// ── names ────────────────────────────────────────────────────────────────────
// norm() is public.ingest_norm_text (20261026_ingest_norm_text_invisibles.sql).
const INVISIBLES = /[­͏؜᠎​-‏‪-‮⁠-⁯︀-️﻿]/g
const norm = (v: string | null | undefined) =>
  (v ?? "").replace(INVISIBLES, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim()

const LEGAL = new Set(["inc", "incorporated", "llc", "ltd", "limited", "corp", "corporation", "co", "company",
  "plc", "lp", "llp", "pllc", "pc", "sa", "ag", "gmbh", "nv", "bv", "na", "usa", "us"])
function legalStrip(n: string): string {
  const t = n.replace(/\bl l c\b/g, "llc").replace(/\bn a\b/g, "na").replace(/\bl p\b/g, "lp").split(" ").filter(Boolean)
  if (t[0] === "the" && t.length > 1) t.shift()
  while (t.length > 1 && LEGAL.has(t[t.length - 1])) t.pop()
  return t.join(" ")
}
const compact = (s: string) => s.replace(/\band\b/g, "").replace(/\s+/g, "")
const keyOf = (name: string) => compact(legalStrip(norm(name)))

// ── links ────────────────────────────────────────────────────────────────────
type Link =
  | { kind: "board"; source: string; slug: string; names: boolean } // names: the slug is a readable employer name
  | { kind: "repost"; site: string }
  | { kind: "software" } // shared payroll / hiring software that names no employer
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
]
const SOFTWARE = /(^|\.)(adp\.com|paylocity\.com|paycomonline\.net|ultipro\.com|ukg\.net|dayforcehcm\.com|successfactors\.(com|eu)|myworkdaysite\.com|hirebridge\.com|applicantpro\.com|paycor\.com|isolvedhire\.com)$/
const REPOST = /(^|\.)(linkedin\.com|indeed\.com|glassdoor\.com|ziprecruiter\.com|joinhandshake\.com|simplyhired\.com|monster\.com|builtin[a-z]*\.com|wellfound\.com|google\.com|dice\.com|careerbuilder\.com|lensa\.com|jooble\.org|talent\.com|levels\.fyi|idealist\.org|usajobs\.gov|handshake\.com|ycombinator\.com|otta\.com|welcometothejungle\.com|efinancialcareers\.com|wayup\.com|ripplematch\.com|jobright\.ai|simplify\.jobs)$/

function parseLink(raw: string | null | undefined): Link {
  if (!raw || !raw.trim()) return null
  let u: URL
  try { u = new URL(/^https?:\/\//i.test(raw.trim()) ? raw.trim() : "https://" + raw.trim()) } catch { return null }
  const host = u.hostname.toLowerCase().replace(/^www\./, "")
  const path = u.pathname.split("/").filter(Boolean).map((s) => decodeURIComponent(s).toLowerCase())
  if (REPOST.test(host)) return { kind: "repost", site: host }
  if (SOFTWARE.test(host)) return { kind: "software" }
  const src = NAMED_PATH[host]
  if (src) {
    let slug = path[0]
    if (src === "greenhouse" && slug === "embed") slug = (u.searchParams.get("for") ?? "").toLowerCase()
    if (src === "rippling" && slug && /^[a-z]{2}-[a-z]{2}$/.test(slug)) slug = path[1]
    return slug ? { kind: "board", source: src, slug, names: true } : null
  }
  for (const [re, s] of NAMED_SUB) { const m = host.match(re); if (m) return { kind: "board", source: s, slug: m[1], names: true } }
  for (const [re, s] of CODED_SUB) { const m = host.match(re); if (m) return { kind: "board", source: s, slug: m[1], names: false } }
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

async function main() {
  console.log(`[intel dry run] target=${target}, read-only`)
  const [apps, ncos, ncts, aliases, profiles] = await Promise.all([
    all<App>("signal_applications", "id, profile_id, company_name, job_title, job_url, company_id, created_at"),
    all<NCo>("network_companies", "id, client_profile_id, name, domain"),
    all<NCt>("network_contacts", "id, client_profile_id, company_id, first_name, last_name, title, email, linkedin_url, relationship, segment, source, notes, additional_info, created_by_role, created_at"),
    all<{ alias: string; canonical: string }>("employer_aliases", "id, alias, canonical"),
    all<{ id: string; name: string | null }>("client_profiles", "id, name"),
  ])
  const who = new Map(profiles.map((p) => [p.id, p.name ?? p.id]))
  const aliasKey = new Map<string, string>()
  for (const a of aliases) aliasKey.set(keyOf(a.alias), keyOf(a.canonical))

  // Company being built: key -> spellings (with how each joined) and evidence.
  type Via = "same name" | "employer_aliases" | "legal words" | "spacing or &" | "named from job link"
  type Co = { key: string; spellings: Map<string, { n: number; via: Via }>; apps: number; clients: Set<string>; boards: Set<string>; lastSeen: string; fromBoardOnly: boolean }
  const cos = new Map<string, Co>()
  const review: { type: string; detail: string; weight: number }[] = []
  const via = (raw: string, k: string, fromLink: boolean): Via => {
    if (fromLink) return "named from job link"
    const n = norm(raw)
    if (aliasKey.has(compact(legalStrip(n))) ) return "employer_aliases"
    if (compact(n) === k) return "same name"
    if (compact(legalStrip(n)) === k) return "legal words"
    return "spacing or &"
  }
  const resolve = (raw: string) => { const k = keyOf(raw); return aliasKey.get(k) ?? k }
  const add = (raw: string, k: string, client: string, opts: { app?: App; link?: Link; fromLink?: boolean; boardOnly?: boolean }) => {
    let c = cos.get(k)
    if (!c) { c = { key: k, spellings: new Map(), apps: 0, clients: new Set(), boards: new Set(), lastSeen: "", fromBoardOnly: !!opts.boardOnly }; cos.set(k, c) }
    if (!opts.boardOnly) c.fromBoardOnly = false
    const s = c.spellings.get(raw) ?? { n: 0, via: via(raw, k, !!opts.fromLink) }
    s.n++; c.spellings.set(raw, s)
    c.clients.add(client)
    if (opts.app) { c.apps++; if (opts.app.created_at > c.lastSeen) c.lastSeen = opts.app.created_at }
    if (opts.link?.kind === "board") c.boards.add(`${opts.link.source}:${slugKey(opts.link.slug)}`)
  }

  // 1. Applications. Pass 1 learns names; pass 2 resolves platform-named rows
  //    against them, so "capitalone" on a link finds "Capital One".
  let dropped = 0, reposts = 0, fromLink = 0
  const appKey = new Map<string, string>()
  const pending: { app: App; link: Link }[] = []
  for (const a of apps) {
    const raw = (a.company_name ?? "").trim()
    const link = parseLink(a.job_url)
    if (link?.kind === "repost") reposts++
    if (raw && !PLATFORM_NAME.test(norm(raw))) { const k = resolve(raw); if (k) { add(raw, k, a.profile_id, { app: a, link }); appKey.set(a.id, k); continue } }
    pending.push({ app: a, link })
  }
  for (const { app: a, link } of pending) {
    const raw = (a.company_name ?? "").trim()
    if (link?.kind === "board" && link.names) {
      const sk = slugKey(link.slug)
      const k = cos.has(sk) ? sk : aliasKey.get(sk) ?? sk
      const name = cos.has(k) ? [...cos.get(k)!.spellings.keys()][0] : titleFromSlug(link.slug)
      add(name, k, a.profile_id, { app: a, link, fromLink: true }); appKey.set(a.id, k); fromLink++
      continue
    }
    if (raw) {
      // Hiring software that does not name the employer: keep the saved name, but ask.
      const k = resolve(raw); add(raw, k, a.profile_id, { app: a, link }); appKey.set(a.id, k)
      review.push({ type: "platform saved as employer, link names no employer", detail: `"${raw}" (${a.job_title ?? ""}) ${a.job_url ?? ""}`, weight: 1 })
      continue
    }
    dropped++
  }

  // 2. Board companies.
  const ncoKey = new Map<string, string>()
  for (const c of ncos) {
    const k = resolve(c.name); if (!k) continue
    ncoKey.set(c.id, k); add(c.name, k, c.client_profile_id, { boardOnly: true })
  }

  // 3. Link conflicts: the board company wins, the pair goes to Review.
  let linked = 0
  for (const a of apps) {
    if (!a.company_id) continue
    linked++
    const bk = ncoKey.get(a.company_id), ak = appKey.get(a.id)
    if (bk && ak && bk !== ak)
      review.push({ type: "application and its board company disagree (board wins)", detail: `saved "${a.company_name}" vs board "${ncos.find((n) => n.id === a.company_id)?.name}"`, weight: 2 })
  }

  // 4. Two names on one employer board that differ by more than legal words:
  //    parent and brand, or a wrong link. Review.
  const byBoard = new Map<string, Set<string>>()
  for (const c of cos.values()) for (const b of c.boards) { const s = byBoard.get(b) ?? new Set(); s.add(c.key); byBoard.set(b, s) }
  for (const [b, ks] of byBoard) if (ks.size > 1) {
    const names = [...ks].map((k) => displayName(cos.get(k)!))
    review.push({ type: "one employer board, several names (parent/brand?)", detail: `${b}: ${names.join(" | ")}`, weight: 3 + ks.size })
  }

  // 5. Remaining near-duplicates (one name is the start of another): these are
  //    what the website lookup would settle. Review.
  const byFirst = new Map<string, Co[]>()
  for (const c of cos.values()) { const t = legalStrip(norm(displayName(c))).split(" ")[0]; if (t) { const l = byFirst.get(t) ?? []; l.push(c); byFirst.set(t, l) } }
  let nearDup = 0
  for (const group of byFirst.values()) {
    if (group.length < 2 || group.length > 40) continue
    const toks = group.map((c) => ({ c, t: legalStrip(norm(displayName(c))).split(" ") }))
    for (const x of toks) for (const y of toks) {
      if (x.t.length >= y.t.length) continue
      if (x.t.join(" ").length < 5) continue
      if (x.t.every((w, i) => y.t[i] === w)) {
        nearDup++
        review.push({ type: "near-duplicate names (website lookup)", detail: `${displayName(x.c)} | ${displayName(y.c)}`, weight: Math.min(x.c.apps, y.c.apps) })
      }
    }
  }

  // 6. Contacts.
  const PERSONAL_REL = new Set(["personal", "affinity", "referred"])
  const PERSONAL_WORDS = /\b(family|friend|friends|alum|alumni|alumna|alumnus|mom|dad|mother|father|uncle|aunt|cousin|brother|sister|sibling|neighbou?r|parent|relative|classmate|roommate|fraternity|sorority|church|godparent|godfather|godmother|in-law|grandparent|grandfather|grandmother|personal)\b/i
  const liKey = (u: string | null) => {
    const m = (u ?? "").toLowerCase().match(/linkedin\.com\/in\/([^/?#\s]+)/)
    return m ? decodeURIComponent(m[1]).replace(/\/$/, "") : null
  }
  const groups = new Map<string, NCt[]>()
  for (const ct of ncts) {
    const li = liKey(ct.linkedin_url)
    const ck = ct.company_id ? ncoKey.get(ct.company_id) : undefined
    const g = li ? `li:${li}` : ck ? `nm:${ck}|${norm(ct.first_name)}|${norm(ct.last_name)}` : `solo:${ct.id}`
    const l = groups.get(g) ?? []; l.push(ct); groups.set(g, l)
  }
  let crossClient = 0, gives = 0, overLimit = 0, blockedNow = 0, nameOnlyMerges = 0
  const now = Date.now(), D90 = 90 * 864e5
  for (const [g, rows] of groups) {
    const clients = new Map<string, string>()
    for (const r of rows) { const t = clients.get(r.client_profile_id); if (!t || r.created_at < t) clients.set(r.client_profile_id, r.created_at) }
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
  const roleCounts = ncts.reduce((m, c) => m.set(c.created_by_role, (m.get(c.created_by_role) ?? 0) + 1), new Map<string, number>())

  // ── output ─────────────────────────────────────────────────────────────────
  mkdirSync(outDir, { recursive: true })
  const list = [...cos.values()].sort((a, b) => b.apps - a.apps || a.key.localeCompare(b.key))
  const merges = list.filter((c) => new Set([...c.spellings.keys()].map(norm)).size > 1)
  writeFileSync(join(outDir, "companies.csv"), csv(["name", "key", "saved_jobs", "clients", "spellings", "boards", "last_saved", "only_on_networking_boards"],
    list.map((c) => [displayName(c), c.key, c.apps, c.clients.size, c.spellings.size, [...c.boards].join(" "), c.lastSeen.slice(0, 10), c.fromBoardOnly])))
  writeFileSync(join(outDir, "merges.csv"), csv(["company", "spelling", "rows", "joined_by"],
    merges.flatMap((c) => [...c.spellings].map(([s, v]) => [displayName(c), s, v.n, v.via]))))
  review.sort((a, b) => b.weight - a.weight)
  writeFileSync(join(outDir, "review.csv"), csv(["type", "detail"], review.map((r) => [r.type, r.detail])))
  writeFileSync(join(outDir, "personal-contacts.csv"), csv(["network_contact_id", "client", "contact", "title", "company", "relationship", "added_by", "why_flagged"],
    personal.map(({ ct, why }) => [ct.id, who.get(ct.client_profile_id), `${ct.first_name} ${ct.last_name}`, ct.title,
      ct.company_id ? ncos.find((n) => n.id === ct.company_id)?.name : "", ct.relationship, ct.created_by_role, why])))

  // Ten merges spread across the list, not the ten biggest.
  const sample = merges.length <= 10 ? merges : Array.from({ length: 10 }, (_, i) => merges[Math.floor((i * merges.length) / 10)])
  const reviewTypes = review.reduce((m, r) => m.set(r.type, (m.get(r.type) ?? 0) + 1), new Map<string, number>())
  const md = [
    `# Intel backfill dry run (${target}, ${new Date().toISOString().slice(0, 16)}Z)`, "",
    "## Companies",
    `- Saved jobs read: ${apps.length} (${linked} already linked to a board company)`,
    `- Networking board companies read: ${ncos.length}`,
    `- Companies to create: ${cos.size} (${list.filter((c) => c.fromBoardOnly).length} only on networking boards, no saved job)`,
    `- Auto-merges: ${merges.length} companies gather ${merges.reduce((n, c) => n + c.spellings.size, 0)} spellings`,
    `- Employer taken from the job link (platform saved as employer): ${fromLink}`,
    `- Dropped (no name, no employer in link): ${dropped}`,
    `- Saved jobs whose link is a reposting site: ${reposts}`, "",
    "## Review", `- Items: ${review.length}`, ...[...reviewTypes].map(([t, n]) => `  - ${t}: ${n}`), "",
    "## Contacts",
    `- network_contacts read: ${ncts.length} (added by: ${[...roleCounts].map(([r, n]) => `${r} ${n}`).join(", ")})`,
    `- Shared contacts to create: ${groups.size} (${crossClient} on 2+ clients' boards, ${nameOnlyMerges} of those matched on company + name only, no LinkedIn)`,
    `- Gives rows (contact x client): ${gives}`,
    `- Already over 2-in-90 at some point: ${overLimit}; blocked today by backfilled gives: ${blockedNow}`,
    `- Personal-looking contacts to check: ${personal.length} (personal-contacts.csv)`, "",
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
