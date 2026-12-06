// Run: npx tsx lib/intel/sync.test.ts
//
// The nightly intel sync's diff, on made-up rows, no database. Day 1 is a small
// SIGNAL world synced into empty intel tables; each case then changes that
// world (a new saved job, a renamed company, a coach edit, a removed contact)
// and checks what the next night would write. `simulate` plays the operations
// onto the state the way apply() does in the database, so "a second run adds
// nothing" is checked after every case.

import { buildPlan, type App, type Loaded, type NCo, type NCt, type Profile } from "./plan"
import { countOps, diff, totalsOf, type Ops, type State } from "./sync"

let failures = 0
function ok(label: string, cond: boolean, detail?: unknown) {
  if (!cond) { failures++; console.error(`  FAIL  ${label}`, detail ?? "") }
  else console.log(`  ok    ${label}`)
}

// ── made-up world ────────────────────────────────────────────────────────────
const P1 = "p-ana", P2 = "p-ben", PT = "p-test"
const profiles: Profile[] = [
  { id: P1, name: "Ana Rivera", email: "ana@mail.com" },
  { id: P2, name: "Ben Osei", email: "ben@mail.com" },
  { id: PT, name: "Test Clone", email: "peri+test@mail.com" },
]
const DAY1 = "2026-11-20T12:00:00Z"
const app = (id: string, profile_id: string, company_name: string, job_title: string, created_at = DAY1): App =>
  ({ id, profile_id, company_name, job_title, job_url: null, location: profile_id === P1 ? " New York, NY " : "", jobfit_run_id: null, company_id: null, created_at })
const nco = (id: string, client_profile_id: string, name: string, created_by_role = "coach", domain: string | null = null): NCo =>
  ({ id, client_profile_id, name, domain, created_by_role, edited_by_role: null })
const nct = (id: string, client_profile_id: string, company_id: string | null, first_name: string, last_name: string,
  x: Partial<NCt> = {}): NCt => ({ id, client_profile_id, company_id, first_name, last_name, title: null, email: null,
  linkedin_url: null, relationship: null, segment: null, source: null, notes: null, additional_info: null,
  created_by_role: "coach", created_by_id: null, created_at: DAY1, edited_by_role: null, edited_at: null, ...x })

const JANE = "https://www.linkedin.com/in/janedoe"
const SAM = "https://www.linkedin.com/in/samlee"
function day1(): Loaded {
  return {
    profiles,
    aliases: [],
    apps: [
      app("a1", P1, "Acme Inc", "Analyst"),
      app("a2", P2, "Globex", "Associate"),
      app("at", PT, "Testco", "QA"), // test profile: ignored
    ],
    ncos: [
      nco("n1", P1, "Acme", "coach", "acme.com"),
      nco("n2", P2, "ACME, Inc."),
      nco("nt", PT, "Testco"),
    ],
    ncts: [
      nct("k1", P1, "n1", "Jane", "Doe", { linkedin_url: JANE, title: "Director" }),
      nct("k3", P2, null, "Sam", "Lee", { linkedin_url: SAM }),
      nct("k8", P1, "n1", "Ray", "Ng"),
      nct("k9", P1, "n1", "Lia", "Fox"),
      nct("k2", P1, "n1", "Cara", "Client", { created_by_role: "client" }), // client-added: never shared
      nct("k4", P1, null, "Mo", "Rivera", { relationship: "personal" }), // personal: never shared
      nct("kt", PT, "nt", "Tess", "Ter"), // test profile: ignored
    ],
  }
}

const emptyState = (): State => ({ companies: [], aliases: [], contacts: [], gives: [], evidence: [],
  appLinks: new Map(), ncoLinks: new Map(), nctLinks: new Map() })

let seq = 0
const newId = () => `id-${++seq}`
const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()

/** apply() played onto the in-memory state: inserts and updates, nothing removed. */
function simulate(s: State, o: Ops, now: string): State {
  const n = structuredClone(s)
  for (const c of o.newCompanies) n.companies.push({ id: c.id, name_norm: plain(c.name), domain: c.domain, intel_edited_at: null })
  for (const r of o.aliasRepoints) for (const a of n.aliases) if (a.alias_norm === r.alias_norm) a.company_id = r.company_id
  for (const a of o.newAliases) if (!n.aliases.some((x) => x.alias_norm === plain(a.alias))) n.aliases.push({ company_id: a.company_id, alias_norm: plain(a.alias) })
  for (const e of o.companyEdits) { const c = n.companies.find((x) => x.id === e.id)!; if (!c.domain) c.domain = e.patch.domain }
  for (const l of o.appLinks) n.appLinks.set(l.id, l.company_id)
  for (const l of o.ncoLinks) n.ncoLinks.set(l.id, l.company_id)
  for (const e of o.newEvidence) if (!n.evidence.some((x) => x.signal_application_id === e.signal_application_id)) n.evidence.push({ signal_application_id: e.signal_application_id, company_id: e.company_id })
  for (const m of o.evidenceMoves) for (const e of n.evidence) if (e.signal_application_id === m.signal_application_id) e.company_id = m.company_id
  for (const c of o.newContacts) n.contacts.push({ id: c.id, company_id: c.company_id, first_name: c.first_name, last_name: c.last_name,
    title: c.title, email: c.email, linkedin_url: c.linkedin_url, updated_at: now, intel_edited_at: null })
  for (const l of o.contactLinks) if (!n.nctLinks.get(l.id)) n.nctLinks.set(l.id, l.contact_id)
  for (const e of o.contactEdits) { const c = n.contacts.find((x) => x.id === e.id)!; if (!c.intel_edited_at) Object.assign(c, e.patch, { updated_at: now }) }
  for (const g of o.newGives) if (!n.gives.some((x) => x.contact_id === g.contact_id && x.client_profile_id === g.client_profile_id)) n.gives.push({ contact_id: g.contact_id, client_profile_id: g.client_profile_id })
  return n
}

const run = (d: Loaded, s: State) => diff(d, buildPlan(d), s, newId)
// Writes only: a standing conflict (a LinkedIn clash) is warned every night until resolved.
const total = (o: Ops) => Object.entries(countOps(o)).reduce((n, [k, v]) => (k === "warnings" ? n : n + v), 0)
/** Apply a night's ops, then check the next night writes nothing and nothing shrank. */
function settle(label: string, d: Loaded, s: State, o: Ops, now: string): State {
  const after = simulate(s, o, now)
  const again = run(d, after)
  ok(`${label}: the next night writes nothing`, total(again) === 0, countOps(again))
  const [b, a] = [totalsOf(s), totalsOf(after)]
  ok(`${label}: no intel table shrank`, (Object.keys(b) as (keyof typeof b)[]).every((k) => a[k] >= b[k]), { b, a })
  return after
}

const contactNamed = (s: State, first: string) => s.contacts.find((c) => c.first_name === first)
const companyOf = (s: State, name: string) => s.companies.find((c) => c.name_norm === plain(name))?.id

// ── day 1: empty intel tables ────────────────────────────────────────────────
console.log("\nDay 1: first sync into empty tables")
const d1 = day1()
const o1 = run(d1, emptyState())
ok("two companies (Acme, Globex), Testco left out", o1.newCompanies.map((c) => c.name).sort().join() === "Acme,Globex", o1.newCompanies)
ok("a new company takes the coach's board domain on insert", o1.newCompanies.find((c) => c.name === "Acme")?.domain === "acme.com" && o1.companyEdits.length === 0)
ok("both real saved jobs linked, with evidence", o1.appLinks.length === 2 && o1.newEvidence.length === 2)
ok("evidence snapshots title, company name, location and date", o1.newEvidence.some((e) => e.signal_application_id === "a1" && e.job_title === "Analyst" && e.company_name === "Acme Inc" && e.location === "New York, NY" && e.saved_at === DAY1))
ok("a blank location is stored as null", o1.newEvidence.find((e) => e.signal_application_id === "a2")?.location === null)
ok("four coach contacts shared (Jane, Sam, Ray, Lia)", o1.newContacts.map((c) => c.first_name).sort().join() === "Jane,Lia,Ray,Sam", o1.newContacts)
ok("client-added and personal contacts are not shared", !o1.newContacts.some((c) => ["Cara", "Mo"].includes(c.first_name)) && !o1.contactLinks.some((l) => ["k2", "k4"].includes(l.id)))
ok("one give per contact", o1.newGives.length === 4)
ok("Ops has no delete or remove operation", !Object.keys(o1).some((k) => /delete|remove|drop/i.test(k)))
const NIGHT1 = "2026-11-21T08:00:00Z"
const base = settle("day 1", d1, emptyState(), o1, NIGHT1)
const ACME = companyOf(base, "Acme")!, JANE_ID = contactNamed(base, "Jane")!.id
{
  console.log("\nNight 2 with no changes in SIGNAL")
  const o = run(d1, base)
  ok("nothing to write", total(o) === 0, countOps(o))
}

const NOW = "2026-12-02T08:00:00Z"
const LATER = "2026-12-01T15:00:00+00:00" // after the night-1 sync, offset format on purpose
const EARLIER = "2026-11-20T18:00:00Z" // before the night-1 sync

// ── new saved jobs ───────────────────────────────────────────────────────────
{
  console.log("\nNew saved jobs")
  const d = day1()
  d.apps.push(app("a3", P2, "ACME Corporation", "Manager", "2026-12-01T10:00:00Z"), app("a4", P1, "Initech LLC", "Engineer", "2026-12-01T11:00:00Z"))
  const o = run(d, base)
  ok("saved job at an existing company links to it, no new company for it", o.appLinks.some((l) => l.id === "a3" && l.company_id === ACME && !l.relink))
  ok("saved job at a new company creates it", o.newCompanies.length === 1 && o.newCompanies[0].name === "Initech LLC", o.newCompanies)
  ok("both get evidence", o.newEvidence.map((e) => e.signal_application_id).sort().join() === "a3,a4")
  ok("the new spelling is recorded as an alias", o.newAliases.some((a) => a.alias === "ACME Corporation" && a.company_id === ACME))
  settle("new saved jobs", d, base, o, NOW)
}

// ── a renamed company relinks, evidence follows ──────────────────────────────
{
  console.log("\nSaved job's company renamed")
  const d = day1()
  d.apps.find((a) => a.id === "a2")!.company_name = "Acme"
  const o = run(d, base)
  ok("relinked to Acme", o.appLinks.length === 1 && o.appLinks[0].id === "a2" && o.appLinks[0].company_id === ACME && o.appLinks[0].relink)
  ok("its evidence moves, no second evidence row", o.evidenceMoves.length === 1 && o.evidenceMoves[0].company_id === ACME && o.newEvidence.length === 0)
  const after = settle("rename", d, base, o, NOW)
  ok("Globex keeps its shared record", !!companyOf(after, "Globex"))
}

// ── new coach contacts ───────────────────────────────────────────────────────
{
  console.log("\nNew coach contacts")
  const d = day1()
  d.ncts.push(
    nct("k5", P2, "n2", "Jane", "Doe", { linkedin_url: JANE.toUpperCase() + "/", created_at: "2026-12-01T09:00:00Z" }), // same person, another client
    nct("k6", P2, "n2", "Bo", "Park", { created_at: "2026-12-01T09:30:00Z" }),
    nct("k7", P2, "n2", "Cy", "Client", { created_by_role: "client" }),
  )
  const o = run(d, base)
  ok("a new person becomes one new shared contact", o.newContacts.length === 1 && o.newContacts[0].first_name === "Bo", o.newContacts)
  ok("the same LinkedIn on another board reuses the shared contact", o.contactLinks.some((l) => l.id === "k5" && l.contact_id === JANE_ID))
  ok("and records a give for the new client, dated when it reached the board",
    o.newGives.some((g) => g.contact_id === JANE_ID && g.client_profile_id === P2 && g.given_at === "2026-12-01T09:00:00Z"))
  ok("client-added contact ignored", !o.contactLinks.some((l) => l.id === "k7") && !o.newContacts.some((c) => c.first_name === "Cy"))
  settle("new contacts", d, base, o, NOW)
}

// ── edits ────────────────────────────────────────────────────────────────────
{
  console.log("\nEdits on board contacts")
  const s = structuredClone(base)
  contactNamed(s, "Lia")!.intel_edited_at = "2026-11-25T00:00:00Z" // edited in the intel area
  const d = day1()
  const row = (id: string) => d.ncts.find((c) => c.id === id)!
  Object.assign(row("k1"), { title: "VP Finance", email: "  ", edited_by_role: "coach", edited_at: LATER }) // coach, after: copied, blank email not
  Object.assign(row("k3"), { title: "Founder", edited_by_role: "client", edited_at: LATER }) // client: never
  Object.assign(row("k8"), { title: "Partner", edited_by_role: "coach", edited_at: EARLIER }) // before the shared record changed
  Object.assign(row("k9"), { title: "CFO", edited_by_role: "coach", edited_at: LATER }) // blocked by intel_edited_at
  const o = run(d, s)
  ok("coach edit after the shared record changed is copied", o.contactEdits.length === 1 && o.contactEdits[0].id === JANE_ID && o.contactEdits[0].patch.title === "VP Finance", o.contactEdits)
  ok("a blank field is never copied", !("email" in (o.contactEdits[0]?.patch ?? {})))
  ok("client edit ignored", !o.contactEdits.some((e) => e.id === contactNamed(s, "Sam")!.id))
  ok("edit older than the shared record ignored", !o.contactEdits.some((e) => e.id === contactNamed(s, "Ray")!.id))
  ok("edit in the intel area wins over the board", !o.contactEdits.some((e) => e.id === contactNamed(s, "Lia")!.id))
  settle("edits", d, s, o, NOW)
}
{
  console.log("\nTwo coaches edit the same contact")
  const d = day1()
  d.ncts.push(nct("k5", P2, "n2", "Jane", "Doe", { linkedin_url: JANE }))
  const s = simulate(base, run(d, base), NIGHT1)
  Object.assign(d.ncts.find((c) => c.id === "k1")!, { title: "VP", edited_by_role: "coach", edited_at: "2026-12-01T10:00:00Z" })
  Object.assign(d.ncts.find((c) => c.id === "k5")!, { title: "SVP", edited_by_role: "coach", edited_at: "2026-12-01T11:00:00Z" })
  const o = run(d, s)
  ok("the latest edit wins", o.contactEdits.length === 1 && o.contactEdits[0].patch.title === "SVP", o.contactEdits)
}
{
  console.log("\nLinkedIn clashes")
  // Sam's coach pastes Jane's LinkedIn: the rows now share a group. Jane's
  // record must not take Sam's names, and Sam's row stays linked to Sam.
  const d = day1()
  Object.assign(d.ncts.find((c) => c.id === "k3")!, { linkedin_url: JANE, edited_by_role: "coach", edited_at: LATER })
  const o = run(d, base)
  ok("Jane's record does not take Sam's names", !o.contactEdits.some((e) => e.patch.first_name === "Sam" || e.patch.last_name === "Lee"), o.contactEdits)
  ok("Sam's row is not re-linked, a warning says so", !o.contactLinks.some((l) => l.id === "k3") && o.warnings.some((w) => w.includes("k3")), o.warnings)
  ok("Sam's record does not take Jane's LinkedIn", !o.contactEdits.some((e) => e.patch.linkedin_url))

  // Jane gone from every board, then Sam's coach pastes her LinkedIn.
  const d2 = day1()
  d2.ncts = d2.ncts.filter((c) => c.id !== "k1")
  Object.assign(d2.ncts.find((c) => c.id === "k3")!, { linkedin_url: JANE, edited_by_role: "coach", edited_at: LATER })
  const o2 = run(d2, base)
  ok("the clash is warned and the URL not copied", o2.warnings.some((w) => w.includes("LinkedIn")) && !o2.contactEdits.some((e) => e.patch.linkedin_url), o2)
  settle("clash", d2, base, o2, NOW)
}

// ── removals ─────────────────────────────────────────────────────────────────
{
  console.log("\nRemovals")
  const d = day1()
  d.ncts = d.ncts.filter((c) => !["k1", "k8"].includes(c.id)) // two contacts deleted from the board
  d.ncos = d.ncos.filter((c) => c.id !== "n2") // a board company deleted
  d.apps = d.apps.filter((a) => a.id !== "a1") // a saved job deleted
  const s = structuredClone(base)
  for (const e of s.evidence) if (e.signal_application_id === "a1") e.signal_application_id = null // FK ON DELETE SET NULL
  s.appLinks.delete("a1"); s.ncoLinks.delete("n2"); s.nctLinks.delete("k1"); s.nctLinks.delete("k8")
  const o = run(d, s)
  ok("removals produce no writes at all", total(o) === 0, countOps(o))
  const after = settle("removals", d, s, o, NOW)
  ok("shared contacts, gives and evidence all kept", after.contacts.length === 4 && after.gives.length === 4 && after.evidence.length === 2)

  console.log("\nRe-added after removal")
  d.ncts.push(nct("k10", P1, "n1", "Ray", "NG", { title: "Partner", created_at: "2026-12-02T10:00:00Z" }))
  const o2 = run(d, after)
  ok("matches the old shared contact by company + name", o2.newContacts.length === 0 && o2.contactLinks.some((l) => l.id === "k10" && l.contact_id === contactNamed(after, "Ray")!.id), o2)
  ok("no second give for the same client", o2.newGives.length === 0)
  settle("re-added", d, after, o2, "2026-12-03T08:00:00Z")
}

{
  console.log("\nPushed from Intel, or added by a coach and matched (lib/intel/push.ts)")
  // Jane pushed to Ben's board: a new board company "Acme" linked to the shared
  // company, a board row linked to Jane, and the give recorded at push time.
  // Ray added by a coach on Ben's board by name only, matched and linked the same way.
  const d = day1()
  const RAY_ID = contactNamed(base, "Ray")!.id
  d.ncos.push(nco("n20", P2, "Acme"))
  d.ncts.push(nct("k20", P2, "n20", "Jane", "Doe", { linkedin_url: JANE, created_at: "2026-12-04T10:00:00Z" }))
  d.ncts.push(nct("k21", P2, "n2", "Ray", "Ng", { created_at: "2026-12-04T11:00:00Z" }))
  const s = structuredClone(base)
  s.ncoLinks.set("n20", ACME)
  s.nctLinks.set("k20", JANE_ID); s.nctLinks.set("k21", RAY_ID)
  s.gives.push({ contact_id: JANE_ID, client_profile_id: P2 }, { contact_id: RAY_ID, client_profile_id: P2 })
  const o = run(d, s)
  ok("a pushed or matched give is not counted again", o.newGives.length === 0, o.newGives)
  ok("no second shared contact for them", o.newContacts.length === 0, o.newContacts)
  ok("their board rows are left linked as they are", !o.contactLinks.some((l) => ["k20", "k21"].includes(l.id)) && !o.warnings.some((w) => /k20|k21/.test(w)), o)
  settle("pushed", d, s, o, "2026-12-05T08:00:00Z")
}

console.log(failures ? `\n${failures} FAILED` : "\nall passed")
if (failures) process.exit(1)
