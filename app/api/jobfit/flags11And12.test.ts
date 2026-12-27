#!/usr/bin/env tsx
// JobFit Flags #11 (C027) and #12 (C028): DEF-071 (experience limits are not minimums),
// DEF-072 (private bank titles are Finance), DEF-073 (client inquiries and
// follow-up there are not service or after-sales work), DEF-074 (advisory
// analyst duties). Run: npx tsx app/api/jobfit/flags11And12.test.ts

import { extractJobSignals } from "./extract"

let pass = 0, fail = 0
function ok(name: string, cond: boolean) {
  if (cond) pass++
  else fail++
  console.log(`${cond ? "✓" : "✗"} ${name}`)
}

const years = (line: string) =>
  extractJobSignals(`Responsibilities:\n- Support the team with weekly reports\nQualifications:\n- ${line}\n`, { userJobTitle: "Analyst" }).yearsRequired

for (const line of [
  "No more than two years of work experience following completion of undergraduate program",
  "No more than two (2) years of experience",
  "Less than two years of industry experience",
  "Fewer than 3 years of experience",
  "Maximum of 2 years of experience",
  "Up to 2 years of experience",
  "2 years of experience or less",
]) ok(`limit: "${line}"`, years(line) === null)

for (const [line, n] of [
  ["No less than 3 years of experience", 3],
  ["No fewer than three years of experience", 3],
  ["Minimum of 2 years of experience", 2],
  ["At least two years of experience", 2],
  ["More than 5 years of experience", 5],
  ["2+ years of experience", 2],
] as const) ok(`minimum: "${line}"`, years(line) === n)
ok("a limit does not hide a real minimum",
  years("No more than 5 years of experience\n- Minimum of 2 years of sales experience") === 2)

const JD = `Program Analysts work with our bankers. The program provides exposure to credit and lending, multi-asset class investments and estate planning.
Job Responsibilities:
- Help devise customized financial strategies for existing and prospective clients
- Prepare pitch books and meeting materials
- Collaborate with team members to analyze balance sheets and understand investment objectives
- Conduct research and analysis; assist with product development and prospecting efforts
- Research client inquiries and manage follow up communication and materials
`
const job = (userJobTitle: string) => extractJobSignals(JD, { userJobTitle })
const pb = job("U.S. Private Bank – Program Analyst")
const keys = (pb.requirement_units ?? []).map((u) => u.key)
ok("private bank title is Finance", pb.jobFamily === "Finance")
ok("not a credit role", pb.financeSubFamily === "asset_management")
ok("finance duties read", keys.includes("financial_analysis"))
ok("no customer service requirement", !keys.includes("customer_service_guest_experience"))
ok("no post-sale requirement", !keys.includes("post_sale_support"))
ok("prospecting is still read", keys.includes("prospecting_pipeline_management"))
ok("a credit title there stays credit", job("Private Bank Credit Analyst").financeSubFamily === "credit")
ok("a data title there is not Finance by title", job("Software Engineer, Private Bank").jobFamily === "IT_Software")
ok("elsewhere client inquiries stay service work",
  (job("Client Support Specialist").requirement_units ?? []).some((u) => u.key === "customer_service_guest_experience"))

// DEF-076 / C028: work authorization wording is not brand sponsorship work.
const partner = (line: string) =>
  (extractJobSignals(`Responsibilities:\n- ${line}\n`, { userJobTitle: "Intern" }).requirement_units ?? []).some((u) => u.key === "partnerships_sponsorships")
ok("'without requiring sponsorship' is not sponsorship work", !partner("Must be able to work on a permanent basis without requiring sponsorship and support the team"))
ok("event sponsorships still count", partner("Support corporate events and sponsorships, including researching venues"))

console.log(`\n${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
