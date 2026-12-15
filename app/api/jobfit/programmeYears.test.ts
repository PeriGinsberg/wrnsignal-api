#!/usr/bin/env tsx
// Programme titles keep their department list out of the title rules
// (REGISTER DEF-068: Cintas Management Trainee read Consulting from "business
// operations", Molex Leadership Development Program read Sales from "Business
// Development"), and preferred years are not a requirement (DEF-070: "One to
// three years ... highly preferred" under "What Will Put You Ahead").
// Run: npx tsx app/api/jobfit/programmeYears.test.ts
//
// Synthetic text only; no résumé or JD from a real person.

import { extractJobSignals } from "./extract"

let pass = 0
let fail = 0
function ok(label: string, cond: boolean, detail = "") {
  if (cond) { pass++; console.log(`  ok    ${label}`) }
  else { fail++; console.error(`  FAIL  ${label}${detail ? `  (${detail})` : ""}`) }
}

const family = (title: string, jd: string) => extractJobSignals(jd, { userJobTitle: title }).jobFamily
const years = (jd: string) => extractJobSignals(jd, { userJobTitle: "Analyst" }).yearsRequired

console.log("DEF-068 programme titles")
const rotation =
  "Our programme rotates you through Business Development, Strategic Marketing, Product Management and Operations.\n\n" +
  "What You Will Do:\n- Complete three rotational assignments.\n- Use data and analysis to support business operations.\n\n" +
  "Basic Qualifications:\n- Bachelor's degree in business, economics or engineering."
{
  const f = family("Global Leadership Development Program", rotation)
  ok("leadership development program is not Sales from the body", f !== "Sales" && f !== "Consulting", f)
}
{
  const f = family("Management Trainee", "Rotate through Outside Sales, Warehouse and Office Management.\n\nResponsibilities:\n- Learn every aspect of our business operations.\n- Provide customer service.")
  ok("management trainee is not Consulting from 'business operations'", f !== "Consulting", f)
}
{
  const f = family("Sales Development Representative", "We are hiring in Business Development.\n\nResponsibilities:\n- Prospect new accounts.")
  ok("a non-programme title still reads the body slice", f === "Sales", f)
}
{
  const f = family("Business Development Rotational Program", rotation)
  ok("a programme title that names a field keeps it", f === "Sales", f)
}

console.log("DEF-070 preferred years")
ok("preferred section next to a basic list", years("Basic Qualifications:\n- Degree\n\nWhat Will Put You Ahead:\n- One to three years of relevant work experience highly preferred, including internships.") === null)
ok("Preferred Qualifications heading, no wording", years("Basic Qualifications:\n- Degree\n\nPreferred Qualifications:\n- 3 years of experience in marketing analytics") === null)
ok("basic years kept, preferred years ignored", years("Basic Qualifications:\n- 2 years of experience in sales\n\nPreferred Qualifications:\n- 5 years of experience in sales") === 2)
ok("'preferred' in the clause", years("Requirements:\n- 2+ years of experience preferred\n- Strong writing") === null)
ok("hard word in the clause keeps it", years("Requirements:\n- 2+ years of experience required; 4 years preferred") === 2)
ok("'plus' alone is not preferred", years("Requirements:\n- 2 years of experience, plus strong communication skills") === 2)
ok("'preferably' qualifies the field, not the years", years("Requirements:\n- 8-10 years related leasing experience, preferably representing retail tenants") === 8)
ok("a lone 'Desired' list is the requirements list", years("Responsibilities:\n- Plan campaigns\n\nDesired Background and Experience:\n- 5+ years of total experience in the marketing field") === 5)
ok("field preference after a dash", years("Requirements:\n- 3-4+ years of experience—real estate marketing experience preferred") === 3)

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
