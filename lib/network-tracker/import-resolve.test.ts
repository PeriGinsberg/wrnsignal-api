#!/usr/bin/env tsx
// Rules for the coach-run contacts import. Pure, so no database.
// Run: npx tsx lib/network-tracker/import-resolve.test.ts

import {
  resolveImport,
  normalizeDomain,
  sameCompanyName,
  type ExistingCompany,
  type ExistingContact,
  type SourceRow,
} from "./import-resolve"

let pass = 0
let fail = 0
function check(label: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (ok) pass++
  else fail++
  console.log(`${ok ? "✓" : "✗"} ${label}${ok ? "" : `\n    got  ${JSON.stringify(got)}\n    want ${JSON.stringify(want)}`}`)
}

function row(rowNum: number, p: Partial<SourceRow>): SourceRow {
  return {
    rowNum, company: "", first: "", last: "", title: "", email: "", linkedin: "", domain: "",
    segment: "", priority: "", relationship: "", additionalInfo: "",
    ...p,
  }
}
const run = (rows: SourceRow[], companies: ExistingCompany[] = [], contacts: ExistingContact[] = []) =>
  resolveImport({ rows, companies, contacts })
const dispositions = (r: ReturnType<typeof run>) => r.rows.map((x) => x.disposition)

// ── normalizeDomain ─────────────────────────────────────────────────────────
check("domain: bare host", normalizeDomain("arcww.com"), "arcww.com")
check("domain: strips www", normalizeDomain("www.arcww.com"), "arcww.com")
check("domain: strips scheme and path", normalizeDomain("https://www.okrp.com/careers?x=1"), "okrp.com")
check("domain: uppercase", normalizeDomain("ENERGYBBDO.COM"), "energybbdo.com")
check("domain: from an email address", normalizeDomain("jon@arcww.com"), "arcww.com")
check("domain: trailing dot and port", normalizeDomain("arcww.com.:443"), "arcww.com")
check("domain: free mail is not an identity", normalizeDomain("gmail.com"), null)
check("domain: free mail via address", normalizeDomain("someone@yahoo.com"), null)
check("domain: not a domain", normalizeDomain("n/a"), null)
check("domain: empty", normalizeDomain(""), null)

// ── company matching ────────────────────────────────────────────────────────
{
  const companies: ExistingCompany[] = [{ id: "c1", name: "Arc Worldwide", domain: "arcww.com" }]
  const one = (choices?: Record<string, string>) =>
    resolveImport({ rows: [row(2, { company: "Arc", first: "Jon", last: "Britt", domain: "www.arcww.com" })], companies, contacts: [], choices })
  const asked = one()
  check("suggest: a similar name on the same domain is asked, not matched", asked.companyChoices, [
    { name: "Arc", rows: 1, suggestions: [{ id: "c1", name: "Arc Worldwide", reason: "name_and_domain" }], choice: null },
  ])
  check("suggest: unanswered, the import waits", asked.summary.needsChoice, 1)
  check("suggest: the row says why", asked.rows[0].detail, "Company not confirmed yet: match it or create it above.")
  const matched = one({ arc: "c1" })
  check("suggest: Match files it under the chosen company", [matched.rows[0].companyAction, matched.rows[0].companyRef, matched.summary.needsChoice], ["match_chosen", "c1", 0])
  check("suggest: and remembers the workbook name on it", matched.aliasesToSave, [{ id: "c1", companyName: "Arc Worldwide", alias: "Arc" }])
  check("suggest: no company created", matched.companiesToCreate.length, 0)
  const created = one({ arc: "create" })
  check("suggest: Create new makes the company and saves no alias", [created.rows[0].companyAction, created.companiesToCreate.map((c) => c.name), created.aliasesToSave], ["create", ["Arc"], []])
  check("suggest: an answer naming a company not on the board is no answer", one({ arc: "someone-elses-id" }).summary.needsChoice, 1)
}
{
  // Default stays Create new when nothing on the board looks like it.
  const r = run([row(2, { company: "Globex", first: "Ann", last: "Lee", domain: "globex.com" })], [{ id: "c1", name: "Arc Worldwide", domain: "arcww.com" }])
  check("suggest: nothing similar, nothing asked", [r.companyChoices, r.summary.needsChoice, r.rows[0].companyAction], [[], 0, "create"])
}
{
  // An alias saved by an earlier import matches on its own, case-insensitively.
  const r = run(
    [row(2, { company: "arc", first: "Jon", last: "Britt" })],
    [{ id: "c1", name: "Arc Worldwide", domain: "arcww.com", aliases: ["Arc"] }],
  )
  check("alias: matches without asking", [r.rows[0].companyAction, r.rows[0].companyRef, r.companyChoices, r.aliasesToSave], ["match_alias", "c1", [], []])
}
{
  const companies: ExistingCompany[] = [{ id: "c1", name: "Barkley OKRP", domain: null }]
  const r = run([row(2, { company: "barkley okrp", first: "Pat", last: "Durkin", domain: "okrp.com" })], companies)
  check("company: name match is case-insensitive", r.rows[0].companyAction, "match_name")
  check("company: domain backfilled onto the match", r.domainBackfills, [{ id: "c1", name: "Barkley OKRP", domain: "okrp.com" }])
}
{
  const companies: ExistingCompany[] = [
    { id: "c1", name: "Arc Worldwide", domain: "arcww.com" },
    { id: "c2", name: "Arc", domain: null },
  ]
  const r = run([row(2, { company: "Arc", first: "Jon", last: "Britt", domain: "arcww.com" })], companies)
  check("company: name and domain point at two companies -> the name wins, no skip", [dispositions(r), r.rows[0].companyRef], [["create"], "c2"])
  check("company: no backfill of a domain another company holds", r.domainBackfills, [])
}
{
  // Gillian Faski's board as it is in prod (2026-12-20), and the names her
  // workbooks used. Contacts carry the board's email domains: the law school
  // has no domain of its own, but its people are @unc.edu.
  const companies: ExistingCompany[] = [
    { id: "nc-live", name: "NC State LIVE", domain: "ncsu.edu" },
    { id: "nc-u", name: "NC State University", domain: null },
    { id: "ncsu", name: "North Carolina State University", domain: null },
    { id: "unc", name: "UNC-Chapel Hill", domain: "unc.edu" },
    { id: "unc-law", name: "University of North Carolina at Chapel Hill - School of Law", domain: null },
    { id: "unc-health", name: "UNC Health", domain: null },
  ]
  const contacts: ExistingContact[] = [
    { first_name: "Debbie", last_name: "Acker", company_id: "ncsu", email: "dlreno@ncsu.edu" },
    { first_name: "Kelly", last_name: "Kirby", company_id: "unc-law", email: "Kelly_Kirby@unc.edu" },
  ]
  const rows = [
    row(2, { company: "NC State University", first: "Liza", last: "Green", email: "lwgreen@ncsu.edu", domain: "ncsu.edu" }),
    row(3, { company: "NC State Shelton Leadership Center", first: "Tiffany", last: "McLean", email: "tiffany_mclean@ncsu.edu", domain: "ncsu.edu" }),
    row(4, { company: "UNC School of Law", first: "Kaela", last: "Inman", email: "kaela.inman@unc.edu", domain: "unc.edu" }),
    row(5, { company: "UNC School of Law", first: "Sam", last: "Okafor", email: "sam.okafor@unc.edu", domain: "unc.edu" }),
    row(6, { company: "UNC Chapel Hill", first: "Shea", last: "Fitzgerald", email: "shea@unc.edu", domain: "unc.edu" }),
    row(7, { company: "U of North Carolina Health", first: "Roc", last: "Johnson" }),
  ]
  const ask = resolveImport({ rows, companies, contacts })
  const q = Object.fromEntries(ask.companyChoices.map((c) => [c.name, c.suggestions.map((x) => `${x.id}:${x.reason}`)]))
  check("gillian: an exact name is not asked", "NC State University" in q, false)
  check("gillian: NC State University matches by name, no guess", [ask.rows[0].companyAction, ask.rows[0].companyRef], ["match_name", "nc-u"])
  check("gillian: a department on ncsu.edu is asked, every NC State company that shares the domain suggested",
    q["NC State Shelton Leadership Center"], ["nc-live:domain", "ncsu:domain"])
  check("gillian: UNC School of Law suggests the law school first (name and domain), then UNC-Chapel Hill (domain)",
    q["UNC School of Law"], ["unc-law:name_and_domain", "unc:domain"])
  check("gillian: asked once for two rows", ask.companyChoices.find((c) => c.name === "UNC School of Law")?.rows, 2)
  check("gillian: UNC Chapel Hill suggests UNC-Chapel Hill first", q["UNC Chapel Hill"][0], "unc:name_and_domain")
  check("gillian: 'U of North Carolina Health' suggests UNC Health", q["U of North Carolina Health"], ["unc-health:name"])
  check("gillian: four names wait for an answer", ask.summary.needsChoice, 4)

  const answered = resolveImport({ rows, companies, contacts, choices: {
    "nc state shelton leadership center": "create",
    "unc school of law": "unc-law",
    "unc chapel hill": "unc",
    "u of north carolina health": "unc-health",
  } })
  check("gillian: answered, nothing waits", answered.summary.needsChoice, 0)
  check("gillian: Shelton Center created on its own", answered.companiesToCreate.map((c) => [c.name, c.domain]), [["NC State Shelton Leadership Center", "ncsu.edu"]])
  check("gillian: both law-school rows go to the law school", [answered.rows[2].companyRef, answered.rows[3].companyRef], ["unc-law", "unc-law"])
  check("gillian: each chosen name saved once as an alias", answered.aliasesToSave, [
    { id: "unc-law", companyName: "University of North Carolina at Chapel Hill - School of Law", alias: "UNC School of Law" },
    { id: "unc", companyName: "UNC-Chapel Hill", alias: "UNC Chapel Hill" },
    { id: "unc-health", companyName: "UNC Health", alias: "U of North Carolina Health" },
  ])

  // Next import: the saved aliases answer for themselves.
  const withAliases = companies.map((c) => ({
    ...c, aliases: answered.aliasesToSave.filter((a) => a.id === c.id).map((a) => a.alias),
  }))
  const next = resolveImport({ rows, companies: withAliases, contacts, choices: { "nc state shelton leadership center": "create" } })
  check("gillian: next import asks nothing it already knows", [next.summary.needsChoice, next.rows.slice(2, 6).map((r) => r.companyAction)],
    [0, ["match_alias", "match_alias", "match_alias", "match_alias"]])
}
check("names agree: Brookview House / Brookview House, Inc.", sameCompanyName("Brookview House", "Brookview House, Inc."), true)
check("names agree: Live Nation / Live Nation Entertainment", sameCompanyName("Live Nation", "Live Nation Entertainment"), true)
check("names differ: UNC School of Law / UNC-Chapel Hill", sameCompanyName("UNC School of Law", "UNC-Chapel Hill"), false)
check("names differ: nothing but noise words", sameCompanyName("The Company", "Acme"), false)
{
  const r = run([row(2, { company: "New Shop", first: "Ann", last: "Lee", domain: "newshop.com" })])
  check("company: created with its domain", r.companiesToCreate, [{ key: "new:0", name: "New Shop", domain: "newshop.com" }])
  check("company: row points at the planned company", r.rows[0].companyRef, "new:0")
}
{
  // Two rows, same new company, one of them carrying the domain.
  const r = run([
    row(2, { company: "New Shop", first: "Ann", last: "Lee" }),
    row(3, { company: "new shop", first: "Bob", last: "Ray", domain: "newshop.com" }),
  ])
  check("company: planned once for the whole file", r.companiesToCreate.length, 1)
  check("company: a later row supplies the domain", r.companiesToCreate[0].domain, "newshop.com")
  check("company: both rows create", dispositions(r), ["create", "create"])
}

// ── the decisions that are skips ────────────────────────────────────────────
check("skip: domain with no company name", dispositions(run([row(2, { first: "Ann", last: "Lee", domain: "acme.com" })])), ["skip_invalid"])
check("skip: no name at all", dispositions(run([row(2, { company: "Acme" })])), ["skip_invalid"])
check(
  "create: no company and no domain is a standalone contact",
  dispositions(run([row(2, { first: "Ann", last: "Lee" })])),
  ["create"],
)

// ── contact dedupe ──────────────────────────────────────────────────────────
{
  const companies: ExistingCompany[] = [{ id: "c1", name: "Arc", domain: "arcww.com" }]
  const contacts: ExistingContact[] = [{ first_name: "Jon", last_name: "Britt", company_id: "c1", email: "Jon.Britt@arcww.com" }]
  const r = run([row(2, { company: "Arc", first: "Jonathan", last: "Britt", email: "jon.britt@ARCWW.com" })], companies, contacts)
  check("contact: email match is case-insensitive", dispositions(r), ["skip_duplicate_email"])
}
{
  const companies: ExistingCompany[] = [
    { id: "c1", name: "Arc", domain: "arcww.com" },
    { id: "c2", name: "Other Co", domain: "other.com" },
  ]
  const contacts: ExistingContact[] = [{ first_name: "Jon", last_name: "Britt", company_id: "c1", email: "jon@arcww.com" }]
  const r = run([row(2, { company: "Other Co", first: "Jon", last: "Britt", email: "jon@arcww.com" })], companies, contacts)
  check("contact: same email at another company is still a duplicate", dispositions(r), ["skip_duplicate_email"])
  check("contact: and it says so", r.rows[0].detail, "jon@arcww.com is already on the board under a different company.")
}
{
  const companies: ExistingCompany[] = [{ id: "c1", name: "Arc", domain: null }]
  const contacts: ExistingContact[] = [{ first_name: "Jon", last_name: "Britt", company_id: "c1", email: null }]
  const r = run([row(2, { company: "Arc", first: "jon", last: "BRITT", email: "new@arcww.com" })], companies, contacts)
  check("contact: name+company catches the emailless duplicate", dispositions(r), ["skip_duplicate_name"])
}
{
  const contacts: ExistingContact[] = [{ first_name: "Ann", last_name: "Lee", company_id: null, email: null }]
  const r = run([row(2, { first: "Ann", last: "Lee" })], [], contacts)
  check("contact: standalone duplicate", dispositions(r), ["skip_duplicate_name"])
}
{
  const r = run([
    row(2, { company: "Acme", first: "Ann", last: "Lee", email: "a@acme.com" }),
    row(3, { company: "Acme", first: "Ann", last: "Lee", email: "a@acme.com" }),
    row(4, { company: "Acme", first: "Ann", last: "Lee" }),
  ])
  check("contact: within-file duplicates", dispositions(r), ["create", "skip_duplicate_email", "skip_duplicate_name"])
}

// ── email that is not an email ──────────────────────────────────────────────
{
  const r = run([row(2, { company: "Acme", first: "Ann", last: "Lee", email: "call her" })])
  check("email: junk is dropped, contact still created", [r.rows[0].disposition, r.rows[0].emailDropped, r.rows[0].insert?.email], ["create", true, null])
  check("email: junk counted", r.summary.emailDropped, 1)
}

// ── the optional columns: mapped wins, unmapped gets the locked default ─────
// These shipped broken for one deploy: the columns were still offered in the
// mapping UI while the commit ignored them, so a client mapping "Priority"
// watched it vanish. Both halves are pinned here.
{
  const r = run([row(2, { company: "Acme", first: "Ann", last: "Lee" })])
  check("unmapped: relationship falls back to cold", r.rows[0].insert?.relationship, "cold")
  check("unmapped: priority blank", r.rows[0].insert?.priority, null)
  check("unmapped: segment blank", r.rows[0].insert?.segment, null)
  check("unmapped: additional info blank", r.rows[0].insert?.additional_info, null)
}
{
  const r = run([row(2, { company: "Acme", first: "Ann", last: "Lee", relationship: "Referred", priority: "b", segment: "Alumni", additionalInfo: "Met at the conference" })])
  check("mapped: relationship honoured, lowercased", r.rows[0].insert?.relationship, "referred")
  check("mapped: priority honoured, uppercased", r.rows[0].insert?.priority, "B")
  check("mapped: segment honoured", r.rows[0].insert?.segment, "Alumni")
  check("mapped: additional info honoured", r.rows[0].insert?.additional_info, "Met at the conference")
}
{
  const r = run([row(2, { company: "Acme", first: "Ann", last: "Lee", relationship: "warm-ish", priority: "P1" })])
  check("mapped but invalid: relationship falls back rather than writing junk", r.rows[0].insert?.relationship, "cold")
  check("mapped but invalid: priority left blank", r.rows[0].insert?.priority, null)
}

// ── a non-email contact method is kept for the commit to log ────────────────
{
  const r = run([row(2, { company: "Acme", first: "Ann", last: "Lee", email: "call her assistant" })])
  check("contact method preserved", r.rows[0].contactMethod, "call her assistant")
  check("...and not written to the email column", r.rows[0].insert?.email, null)
}
{
  const r = run([row(2, { company: "Acme", first: "Ann", last: "Lee", email: "ann@acme.com" })])
  check("a real address is not a contact method", r.rows[0].contactMethod, null)
}

// ── summary ─────────────────────────────────────────────────────────────────
{
  const companies: ExistingCompany[] = [{ id: "c1", name: "Arc", domain: "arcww.com" }]
  const contacts: ExistingContact[] = [{ first_name: "Jon", last_name: "Britt", company_id: "c1", email: "jon@arcww.com" }]
  const r = run(
    [
      row(2, { company: "Arc", first: "Jon", last: "Britt", email: "jon@arcww.com", domain: "arcww.com" }),
      row(3, { company: "New Shop", first: "Ann", last: "Lee", domain: "newshop.com" }),
      row(4, { first: "Bad", last: "Row", domain: "orphan.com" }),
    ],
    companies,
    contacts,
  )
  check("summary", r.summary, {
    total: 3,
    create: 1,
    update: 0,
    skip_duplicate_email: 1,
    skip_duplicate_name: 0,
    skip_conflict: 0,
    skip_invalid: 1,
    emailDropped: 0,
    companiesMatched: 1,
    companiesCreated: 1,
    domainsBackfilled: 0,
    needsChoice: 0,
  })
}

// ── a contact already on the board takes what the file adds ─────────────────
// Eva Garcia / Victoria Clark: entered by hand, then a workbook with her
// segment and messaging was imported and she was skipped.
{
  const companies: ExistingCompany[] = [{ id: "c1", name: "Marcus & Millichap", domain: "marcusmillichap.com" }]
  const victoria: ExistingContact = {
    id: "v1", first_name: "Victoria", last_name: "Clark", company_id: "c1",
    email: "victoria.clark@marcusmillichap.com", title: "Senior Team Manager", segment: "Leader",
    priority: "A", relationship: "cold", additional_info: null, message_set: null,
  }
  const r = run([row(2, {
    company: "Marcus & Millichap", first: "Victoria", last: "Clark", email: "Victoria.Clark@marcusmillichap.com",
    title: "", segment: "Field Marketing", priority: "a", additionalInfo: "Met at CREW", messageSet: "Alumni",
  })], companies, [victoria])
  check("update: matched by email, file adds fields", dispositions(r), ["update"])
  check("update: filled cells replace, blanks erase nothing, same value is no change", r.rows[0].update, {
    id: "v1",
    set: { segment: "Field Marketing", additional_info: "Met at CREW", message_set: "Alumni" },
    changes: [
      { field: "segment", from: "Leader", to: "Field Marketing" },
      { field: "additional_info", from: null, to: "Met at CREW" },
      { field: "message_set", from: null, to: "Alumni" },
    ],
  })
  check("update: counted", r.summary.update, 1)
  check("update: not created", r.summary.create, 0)

  const same = run([row(2, { company: "Marcus & Millichap", first: "Victoria", last: "Clark", segment: "Leader" })], companies, [victoria])
  check("update: nothing new is still a skip", dispositions(same), ["skip_duplicate_name"])
}
{
  const companies: ExistingCompany[] = [{ id: "c1", name: "Arc", domain: null }]
  const jon: ExistingContact = { id: "j1", first_name: "Jon", last_name: "Britt", company_id: "c1", email: null, relationship: "personal" }
  const r = run([row(2, { company: "Arc", first: "Jon", last: "Britt", email: "jon@arc.com", alum: "Yes" })], companies, [jon])
  check("update: name match fills a blank email; inferred relationship does not replace a set one", r.rows[0].update?.set, { email: "jon@arc.com" })
  const r2 = run([row(2, { company: "Arc", first: "Jon", last: "Britt", relationship: "Referred" })], companies, [jon])
  check("update: an explicit Relationship column replaces", r2.rows[0].update?.set, { relationship: "referred" })
  const r3 = run([
    row(2, { company: "Arc", first: "Jon", last: "Britt", segment: "One" }),
    row(3, { company: "Arc", first: "Jon", last: "Britt", segment: "Two" }),
  ], companies, [jon])
  check("update: a repeat row in the file does not update twice", dispositions(r3), ["update", "skip_duplicate_name"])
}
{
  const companies: ExistingCompany[] = [{ id: "c1", name: "Arc", domain: "arcww.com" }, { id: "c2", name: "Other Co", domain: "other.com" }]
  const jon: ExistingContact = { id: "j1", first_name: "Jon", last_name: "Britt", company_id: "c1", email: "jon@arcww.com" }
  const r = run([row(2, { company: "Other Co", first: "Jon", last: "Britt", email: "jon@arcww.com", segment: "X" })], companies, [jon])
  check("update: same email under another company is left alone", dispositions(r), ["skip_duplicate_email"])
}

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
