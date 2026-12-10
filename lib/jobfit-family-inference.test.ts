#!/usr/bin/env tsx
// Tests for inferTargetFamilies. The prod regression corpus freezes
// profileOverrides.targetFamilies, so it cannot catch drift here; this file is
// the guard. Run:
//   npx tsx lib/jobfit-family-inference.test.ts

import { inferTargetFamilies } from "./jobfit-family-inference"

let pass = 0
let fail = 0
function expect(roles: string, want: string[]) {
  const got = inferTargetFamilies(roles, "")
  const ok = JSON.stringify([...got].sort()) === JSON.stringify([...want].sort())
  if (ok) pass++
  else fail++
  console.log(`${ok ? "✓" : "✗"} ${JSON.stringify(roles)} → ${JSON.stringify(got)}${ok ? "" : `  (want ${JSON.stringify(want)})`}`)
}

// Bare / generic engineer → Engineering (C003: "Engineer" resolved to ["Other"]
// and GATE_FIELD_MISMATCH force-passed a BSME on a Mechanical Engineer I role).
expect("Engineer", ["Engineering"])
expect("Engineering", ["Engineering"])
expect("Design Engineer", ["Engineering"])
expect("Analyst, Engineer", ["Engineering"])
expect("Mechanical Engineer", ["Engineering"])
expect("systems engineer, test engineer, controls engineer", ["Engineering"])

// Software / data / sales-type engineers must NOT gain Engineering.
expect("Software Engineer", ["IT_Software"])
expect("Software Engineering", ["IT_Software"])
expect("Data Engineer", ["IT_Software"])
expect("Machine Learning Engineer", ["IT_Software"])
expect("Sales Engineer", ["Sales"])
expect("Data Science, Data Engineer, Data Analyst, Machine Learning Engineer", ["Analytics", "IT_Software"])

// Genuinely unmapped non-technical targets stay "Other" so GATE_FIELD_MISMATCH
// still catches e.g. a psychology grad on a SWE role (core case 0410q).
expect("psychology research assistant, mental health counselor, clinical psychology trainee", ["Other"])

// Hotel / guest-facing targets are Operations, the family front office
// postings read as (DEF-034, C010/C011: Cole's front desk targets read Sales only).
expect("Hospitality Front Desk, Guest Services, Sales, Food and Beverage, Sales", ["Sales", "Operations"])
expect("Front Desk, Concierge, Guest Services", ["Operations"])
expect("Hotel Management Trainee", ["Operations"])
// "front office" alone is sports team management, not a hotel desk.
expect("I want to grow into a front office role with an MLB team", ["Other"])

// DEF-057 follow-up: targets that fell to ["Other"] though their field exists.
expect("Recruiter, Recruiting Coordinator, Associate Recruiter, Account Coordinator", ["HR"])
expect("Talent Acquisition", ["HR"])
// Left unmapped on purpose: the JD side has no single family for these
// (Account Director postings read Operations or Marketing; leasing postings
// read Accounting, Sales, Finance, Marketing or Other), so mapping them made
// clients mismatch their own target titles. DEF-057 keeps "Other" harmless.
expect("Account Director", ["Other"])
expect("Property Manager, Lease Administrator, Real Estate", ["Other"])
expect("Internships in a legal setting or in a court", ["Legal"])
expect("HR Business Partner", ["Consulting", "Other", "HR"])
// Industry-only targets still name no function.
expect("Sports Internships", ["Other"])
expect("I want a job with the MLB and I am willing to take any position", ["Other"])

// Nothing stated at all → [] (unknown), not ["Other"]. 69 of 175 prod profiles
// had empty target_roles and were taking a family-mismatch penalty for it.
expect("", [])
expect("   ", [])

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
