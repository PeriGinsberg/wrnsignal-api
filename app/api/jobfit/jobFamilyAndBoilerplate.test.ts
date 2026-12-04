#!/usr/bin/env tsx
// Consulting title family + work-authorization boilerplate (REGISTER DEF-014,
// DEF-015, case C005: UBS Group Internal Consulting Graduate Talent Program).
// Run: npx tsx app/api/jobfit/jobFamilyAndBoilerplate.test.ts
//
// Synthetic text only; no résumé or JD from a real person.

import { extractJobSignals, filterJobTextToRequirements, isLegalBoilerplate } from "./extract"

let pass = 0
let fail = 0
function ok(label: string, cond: boolean, detail = "") {
  if (cond) { pass++; console.log(`  ok    ${label}`) }
  else { fail++; console.error(`  FAIL  ${label}${detail ? `  (${detail})` : ""}`) }
}

const BODY = `Your Role:
You'll work as part of an engagement team, supporting the delivery of change at scale.

Requirements:
- Experience working in a project-based environment
- Strategic thinker with strong communication skills`

const family = (title: string, body = BODY) => extractJobSignals(body, { userJobTitle: title }).jobFamily

console.log("consulting in the title")
ok("bare 'consulting' in the title is Consulting",
  family("2027 Group Internal Consulting Graduate Talent Program") === "Consulting",
  family("2027 Group Internal Consulting Graduate Talent Program"))
ok("'Consulting Intern' is Consulting", family("Consulting Intern") === "Consulting")
ok("the compound titles still work", family("Associate Consultant") === "Consulting")
ok("'Consulting Engineer' is not made Consulting", family("Consulting Engineer") !== "Consulting", family("Consulting Engineer"))
{
  const blurb = `We are a leading firm providing consulting services to clients worldwide.\n\n${BODY}`
  ok("'consulting' only in the body does not make the job Consulting",
    family("Operations Coordinator", blurb) === "Operations", family("Operations Coordinator", blurb))
}

console.log("\nhotel front office titles")
// DEF-034: the same front desk role read Operations at Loews and Hyatt but Sales
// at JW Marriott, on tags alone ("follow up calls" -> post-sale support).
{
  const jw = "Build rapport with VIPs and distinguished visitors, follow up calls, encourage feedback throughout guests stay.\nOutstanding guest service skills.\nProcess check-in and check-out for guests."
  ok("'Front Desk Agent' is Operations even with post-sale lines", family("Front Desk Agent", jw) === "Operations", family("Front Desk Agent", jw))
  ok("'Front Office Agent - OVN' is Operations", family("Front Office Agent - OVN") === "Operations", family("Front Office Agent - OVN"))
  ok("'Guest Services Agent' is Operations", family("Guest Services Agent") === "Operations", family("Guest Services Agent"))
  ok("'Night Auditor' is Operations", family("Night Auditor") === "Operations", family("Night Auditor"))
}

console.log("\nwork authorization is not a requirement")
const NOTE = "Note: This position is not eligible for any employment-based immigration sponsorship. UBS will not provide any assistance or sign any documentation in support of any other form of immigration sponsorship including optional practical training (OPT) or curricular practical training (CPT)."
for (const line of [
  NOTE,
  "Candidates must be authorized to work in the United States.",
  "We are unable to sponsor H-1B visas for this role.",
  "Work authorization required; no visa sponsorship available.",
]) ok(`boilerplate: "${line.slice(0, 50)}…"`, isLegalBoilerplate(line))
for (const line of [
  "Manage event sponsorships and partner activations",
  "Experience in sponsorship sales preferred",
  "Opt in to the mentorship program",
]) ok(`kept: "${line}"`, !isLegalBoilerplate(line))
{
  const { filteredText } = filterJobTextToRequirements(`${BODY}\n\nProgram Details:\n${NOTE}`)
  ok("the note is gone from requirement text", !/sponsorship|documentation/i.test(filteredText))
  ok("the requirements stay", /project-based environment/.test(filteredText))
  const units = extractJobSignals(`${BODY}\n\nProgram Details:\n${NOTE}`, { userJobTitle: "Consulting Analyst" }).requirement_units ?? []
  ok("no drafting_documentation unit is built from the note",
    !units.some((u) => u.key === "drafting_documentation"), units.map((u) => u.key).join(","))
}

// DEF-055 (C019): PM intern titles. A body line "interest in software
// development" must not make it IT_Software, which the field gate blocks.
const PM_BODY = `What You'll Do
Own a feature from discovery through launch. Define requirements and user stories with engineering.
What You Bring
Technical curiosity and an interest in software development, product management, and emerging technologies.`

console.log("product management in the title")
for (const t of ["Summer 2027 Internship - Product Management Intern, Card Tech",
  "Campus Undergraduate Summer Internship Program - 2027 Digital Product Management",
  "Product Intern - Summer 2027", "PM Intern"]) {
  ok(`'${t}' is ProductManagement`, family(t, PM_BODY) === "ProductManagement", family(t, PM_BODY))
}
ok("'Product Marketing Intern' is not ProductManagement",
  family("Product Marketing Intern", PM_BODY) !== "ProductManagement", family("Product Marketing Intern", PM_BODY))

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
