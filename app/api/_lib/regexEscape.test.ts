#!/usr/bin/env tsx
// Posting and résumé words with pattern characters must never reach a RegExp
// unescaped. Prod 2026-12-15: an employer line starting "[Hiring]" made the
// Cover Letter fail with "Invalid regular expression: /\b[Hiring\b/:
// Unterminated character class" (factCheck.ts rolesNamed escaped only . and +).
// Run: npx tsx app/api/_lib/regexEscape.test.ts
//
// Synthetic text only; no résumé or JD from a real person.

import {
  findUnsupportedClaims, findImportedJobTerms, removeClaimPhrases, findActivityRenames, removeActivityRenames,
  useCompanyName, findCarryover, findSkillsInRoles, resumeLayout,
} from "./factCheck"
import { unsupportedQualifiers, addedQualifiers, gapRepair, addNextStep, educationGaps } from "../../../lib/coverletter/letterRules"
import { postingCompanyName } from "../../../lib/coverletter/companyName"

let pass = 0
let fail = 0
function noThrow(label: string, fn: () => unknown) {
  try { fn(); pass++; console.log(`  ok    ${label}`) }
  catch (e) { fail++; console.error(`  FAIL  ${label}  (${(e as Error).message})`) }
}

const WORDS = ["[Hiring]", "C++", "(remote)", "$50K", "Acme.io*", "R&D|Ops", "{Team}", "^Lead", "50%+", "back\\slash", "?Why"]

for (const w of WORDS) {
  const resume = `${w} Iterative Health, Boston, MA
Growth Marketing Intern | June 2025 to August 2025
- Ran ${w} paid social campaigns and grew sign-ups 40%
- Built weekly ${w} reporting in Excel

Skills: ${w}, SQL, Excel`
  const job = `${w} Growth Marketing Associate at ${w} Iterative Health. ${w} experience with C++ a plus. Salary ${w} (remote).`
  const letter = `At ${w} Iterative Health I ran ${w} paid social campaigns as the primary ${w} owner. I am excited about ${w} Iterative Health.`
  const src = { profile: resume, job }

  noThrow(`findSkillsInRoles with ${w}`, () => findSkillsInRoles(letter, resume))
  noThrow(`findSkillsInRoles (role given) with ${w}`, () => findSkillsInRoles(letter, resume, { role: `${w} Growth Marketing Intern` }))
  noThrow(`resumeLayout with ${w}`, () => resumeLayout(resume))
  noThrow(`findUnsupportedClaims with ${w}`, () => findUnsupportedClaims(letter, src as any))
  noThrow(`findImportedJobTerms with ${w}`, () => findImportedJobTerms(letter, src))
  noThrow(`removeClaimPhrases with ${w}`, () => removeClaimPhrases(letter, [w, `${w} owner`]))
  noThrow(`findActivityRenames / removeActivityRenames with ${w}`, () => { findActivityRenames(letter, resume); removeActivityRenames(letter, resume) })
  noThrow(`useCompanyName with ${w}`, () => useCompanyName(letter, `${w} Iterative Health`, src))
  noThrow(`findCarryover with ${w}`, () => (findCarryover as any)(letter, src, w))
  noThrow(`letter rules with ${w}`, () => {
    unsupportedQualifiers(letter, resume)
    addedQualifiers(`I was a ${w} lead.`, letter)
    gapRepair(letter, job)
    addNextStep(letter, `${w} Iterative Health`, `${w} Associate`)
    educationGaps(letter, resume)
  })
  noThrow(`postingCompanyName with ${w}`, () => postingCompanyName(`${w} Iterative`, job))
}

// The prod shape: a cover-letter template pasted under the résumé, so its
// "[Hiring Manager Name]" lines read as employer names.
const TEMPLATE_RESUME = `EXPERIENCE
Northfield Media Group, Boston, MA
Marketing Intern | June 2025 to August 2025
- Grew newsletter sign-ups 40% with paid social campaigns
- Ran (remote) C++ and $50K budget tests

LEADERSHIP
Riverside Mentoring Club, Founder | 2022 to 2024
- Built a peer mentoring program during remote learning, building community
engagement and promoting inclusion, friendship, and mentorship.
Membership: Marketing Club, Tennis Club
Cover Letter or Other Writing Samples\tJANE DOE
jane@example.com | 555.000.0000 | LinkedIn


[Date]
[Hiring Manager Name]
[Company Name]
Re: Application for [Position Title]

 Dear [Hiring Manager Name],
I am excited to apply for the [Position Title] role at [Company Name]. As a senior at State University, I bring campaign experience.
Thank you for your time and consideration.
Best regards
Jane Doe`
for (const letter of [
  "I am excited to apply for the Growth Marketing Associate role. At my last internship I grew sign-ups 40%.",
  "Dear [Hiring Manager Name], at [Company Name] I would bring C++ and (remote) $50K campaign skills.",
]) {
  noThrow(`template résumé: ${letter.slice(0, 40)}`, () => findSkillsInRoles(letter, TEMPLATE_RESUME))
}

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
