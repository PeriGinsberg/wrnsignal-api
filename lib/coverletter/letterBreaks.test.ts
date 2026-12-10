#!/usr/bin/env tsx
// Broken letters found in the 2026-12-09 spot-check (prod logic):
//   1. "pursuing a B.S. In Communication, ..., I am drawn." and "with a B.S.
//      At FHIA": sentences split at degree abbreviations.
//   2. "At Present, I coordinated...": a fallback built from a date field.
//   3. "Zora" (tracker typo) in a letter whose posting says "Zola".
// Run: npx tsx lib/coverletter/letterBreaks.test.ts

import { splitSentences } from "../text/sentences"
import { removeClaimPhrases, brokenCut } from "../../app/api/_lib/factCheck"
import { splitSentences as letterSentences, firstSentence } from "./letterRules"
import { parseResumeRoles, bulletSentence, orgName } from "./experienceFallback"
import { postingCompanyName, useCompanySpelling } from "./companyName"

let pass = 0
let fail = 0
function eq(label: string, got: unknown, want: unknown) {
  if (JSON.stringify(got) === JSON.stringify(want)) pass++
  else {
    fail++
    console.log(`FAIL ${label}\n  got:  ${JSON.stringify(got)}\n  want: ${JSON.stringify(want)}`)
  }
}

// ── 1. degree abbreviations ─────────────────────────────────────────────────
for (const deg of ["B.S.", "B.A.", "M.A.", "M.S.", "M.B.A.", "Ph.D.", "J.D."]) {
  const s = `As a junior pursuing a ${deg} in Communication at Ohio State, I am drawn to this role. I led editorial shoots.`
  eq(`${deg} does not end a sentence`, splitSentences(s), [
    `As a junior pursuing a ${deg} in Communication at Ohio State, I am drawn to this role.`,
    "I led editorial shoots.",
  ])
  eq(`${deg} in the letter rules splitter`, letterSentences(s).length, 2)
  // Before a capitalized word too: "a B.S. At FHIA" must not split.
  eq(`${deg} before a capital`, splitSentences(`I hold a ${deg} At FHIA I built a template.`).length, 1)
}
eq("first sentence keeps the whole opener",
  firstSentence("Dear Hiring Manager,\n\nAs a junior pursuing a B.S. in Communication, I am drawn to this role. Next."),
  "As a junior pursuing a B.S. in Communication, I am drawn to this role.")
eq("ordinary sentences still split", splitSentences("I led shoots. I designed spreads! Did I? Yes."), ["I led shoots.", "I designed spreads!", "Did I?", "Yes."])
eq("sentences are exact substrings", splitSentences("A B.S. in X.  Then Y.").every((s) => "A B.S. in X.  Then Y.".includes(s)), true)

// The exact opener: cutting a claim must not leave "B.S. In ..., I am drawn."
const opener = "As a junior pursuing a B.S. in Communication, Strategic Communication at The Ohio State University, I am drawn to Legends Global because of its partnership strategy work."
const cut = removeClaimPhrases(opener, ["partnership strategy"])
eq("cut never capitalizes after B.S.", /B\.S\. In\b/.test(cut), false)
eq("cut never ends on 'I am drawn.'", /I am drawn\.$/.test(cut), false)
eq("brokenCut sees a dangling 'drawn'", brokenCut(opener, "As a junior pursuing a B.S. in Communication, I am drawn."), true)
eq("brokenCut leaves a complete sentence alone", brokenCut(opener, "As a junior pursuing a B.S. in Communication, I am drawn to this role."), false)

// "with a B.S. in Finance. At FHIA": the short fragment is not dropped.
const fhia = "Having recently graduated from the University of Florida with a B.S. in Finance. At FHIA Remodeling, I built an Excel job costing template."
eq("FHIA: degree sentence kept whole", splitSentences(fhia)[0], "Having recently graduated from the University of Florida with a B.S. in Finance.")
eq("FHIA: cut elsewhere keeps 'B.S. in Finance'", removeClaimPhrases(fhia, ["Excel"]).includes("B.S. in Finance."), true)

// ── 2. fallbacks never start with a date ────────────────────────────────────
eq("org: date range and place stripped", orgName("Scarlette Fashion Magazine – Columbus, OH Sep 2023 – Present"), "Scarlette Fashion Magazine")
eq("org: a second job title is not an employer", orgName("Member Class Events Coordinator Sep 2024 – Present"), "")
eq("org: plain employer", orgName("FHIA Remodeling"), "FHIA Remodeling")
eq("org: program after a dash", orgName("University of Florida - Business of Sport Symposium (BOSS)"), "Business of Sport Symposium")
eq("org: place after a dash", orgName("Summit Luminary Fund - Summit, NJ Dec 2016 - Present"), "Summit Luminary Fund")
const roles = parseResumeRoles(`EXPERIENCE
Graphic Designer & Photographer | Scarlette Fashion Magazine – Columbus, OH Sep 2023 – Present
• Led creative direction for editorial shoots
Professional Relations Coordinator | Member Class Events Coordinator Sep 2024 – Present
• Coordinated sponsorship, networking, and professional development events`)
eq("roles parsed", roles.map((r) => r.org), ["Scarlette Fashion Magazine", ""])
eq("fallback uses the employer", bulletSentence(roles[0], roles[0].bullets[0]), "At Scarlette Fashion Magazine, I led creative direction for editorial shoots.")
eq("no employer, no fallback (never 'At Present')", bulletSentence(roles[1], roles[1].bullets[0]), "")
eq("a date org never makes a sentence", bulletSentence({ title: "X", org: "Present", bullets: ["Did it"] }, "Did it"), "")

// ── 3. the posting's company spelling ───────────────────────────────────────
const zola = "About the job Zola is seeking a Marketing Intern. At Zola, you will support brand activations. Zola values creativity."
eq("typo in the tracker: the posting's spelling", postingCompanyName("Zora", zola), { tracker: "Zora", posting: "Zola" })
eq("names agree: nothing to fix", postingCompanyName("Zola", zola), null)
eq("posting never names a close match: leave it", postingCompanyName("Focus Financial Partners", "SCS Financial is hiring. SCS Financial offers..."), null)
eq("a different short name is not a typo", postingCompanyName("Apex", "Apple is hiring. Apple offers..."), null)
eq("letter text uses the posting's spelling", useCompanySpelling("I would welcome a conversation about joining Zora.", { tracker: "Zora", posting: "Zola" }), "I would welcome a conversation about joining Zola.")
eq("longer names allow two edits", postingCompanyName("Legend Globals", "Legends Global hires. Legends Global runs venues.")?.posting, "Legends Global")

console.log(`${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
