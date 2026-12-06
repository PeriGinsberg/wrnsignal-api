#!/usr/bin/env tsx
// tests/intel/junk-names-check.ts
//
// Read-only check of isJunkName (lib/intel/names.ts) against every company
// name in intel_companies: prints each name it would treat as "not a company",
// with its saved-job and contact counts, so a real company caught by a rule is
// seen before the rule ships. Also checks the known bad names from the
// 2026-12-05 audit are caught. Writes nothing.
//
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY in the shell
//   npx tsx tests/intel/junk-names-check.ts --target prod

import { isJunkName } from "../../lib/intel/names"
import { connect } from "./cli"

const MUST_CATCH = [
  "(Unknown Company)", "Confidential", "Company ABC", "ABC Company", "Company Z", "TBD investors",
  "Available Position (Company name withheld)", "Well-known fast food brand (Miami-based)", "Data and AI Sector (name TBD)",
  "Replit (or AI consulting firm - company name not explicitly stated)", "Job title: Chief of Staff", "General Summary",
  "Year of Professional Design Experience: 0-3", "Client Location:  New York, NY", "Req #5404",
  "Nomad, be prepared to learn Marketo, Hubspot, Pardot", "The Commercial Real Estate business. The program",
  "Commercial Property Analyst/Associate", "Our Full-Time Analyst Program", "Social and Influencer Intern", "Brand Marketing",
  "Clerical", "International", "New York", "Ggg", "Commerce", "HiringCafe: Job Search Engine", "test",
  "Test Company", "AI-native financial data platform", "A growing fintech organization", "A growing investment management firm",
  "Large consumer-focused organisation in digital entertainment and subscription space",
]
const MUST_KEEP = [
  "Watts & Associates Recruitment", "Inspired Marketing Associates", "45 Kaufman Hall & Associates, LLC (OpCo)", "LinkedIn Corporation",
  "Indeed", "LinkedIn", "New York Life", "New York Yankees", "International Paper", "Commerce Bank", "Mr. Bar-B-Q", "St. Jude Children's Research Hospital",
  "Major League Baseball (MLB)", "Wilson Elser - Attorneys", "The Judge Group", "EY", "ZS", "Unknown Mortal Orchestra Inc", "Department of Global Communications", "Experience Columbus", "Position Imaging",
  "Bank of America", "Test Equity", "Testing Services Inc", "goldman sachs group inc", "Brooklyn Academy of Music (BAM)", "Universal parks and resorts",
]

async function main() {
  const { db } = connect()
  let failures = 0
  for (const n of MUST_CATCH) if (!isJunkName(n)) { failures++; console.log(`  MISSED  ${n}`) }
  for (const n of MUST_KEEP) if (isJunkName(n)) { failures++; console.log(`  WRONGLY CAUGHT  ${n}`) }
  const cos: { id: string; name: string }[] = []
  for (let f = 0; ; f += 1000) {
    const { data, error } = await db.from("intel_companies").select("id, name").order("id").range(f, f + 999)
    if (error) throw new Error(error.message)
    cos.push(...data)
    if (data.length < 1000) break
  }
  const hits = cos.filter((c) => isJunkName(c.name))
  const count = async (t: string, ids: string[]) => {
    const m = new Map<string, number>()
    const { data, error } = await db.from(t).select("company_id").in("company_id", ids)
    if (error) throw new Error(error.message)
    for (const r of data) m.set(r.company_id, (m.get(r.company_id) ?? 0) + 1)
    return m
  }
  const jobs = await count("intel_job_evidence", hits.map((c) => c.id)), contacts = await count("intel_contacts", hits.map((c) => c.id))
  console.log(`\n${hits.length} of ${cos.length} company names would be treated as not a company:`)
  for (const c of hits.sort((a, b) => a.name.localeCompare(b.name))) console.log(`  ${c.name}  (jobs ${jobs.get(c.id) ?? 0}, contacts ${contacts.get(c.id) ?? 0})`)
  console.log(failures ? `\n${failures} fixed-list failures` : "\nfixed lists: all ok")
  process.exit(failures ? 1 : 0)
}

main().catch((e) => { console.error(e); process.exit(1) })
