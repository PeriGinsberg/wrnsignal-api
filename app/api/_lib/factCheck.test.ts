#!/usr/bin/env tsx
// Tests for the shared fact check. Cases are the claims found in the
// 2026-12-07 dev audit, plus the wordings that must stay allowed. Run:
//   npx tsx app/api/_lib/factCheck.test.ts

import { findUnsupportedClaims, findImportedJobTerms, quotedPhrases, removeClaimPhrases, findActivityRenames, removeActivityRenames, useCompanyName, findCarryover, findMovedResults, droppedAdvisedContent, findRiskClaims, riskLackText, findDegreeStatusClaims, fixDegreeStatus, resumeDegrees, brokenCut, findSkillsInRoles } from "./factCheck"
import { wordDiff, keptShare } from "../../../lib/text/wordDiff"

const PROFILE = `Northfield Investment Partners, Summer Analyst
- Reconciled position and cash activity across portfolio accounts against custodian records to ensure reporting accuracy
- Built performance reporting calculating IRR, MOIC, and time-weighted returns; advanced Excel (pivot tables, VLOOKUP)
Beta Theta Pi, Treasurer: managed an $80,000+ annual operating budget for a 60-member chapter
Dartmouth Student Investment Fund: over $1M portfolio`
const JOB = `Client Associate. Series 7 or CFP required. Salesforce a plus. Complete onboarding within your first 120 days.`

let pass = 0
let fail = 0
function check(label: string, text: string, want: string[], opts: { job?: boolean } = {}) {
  const got = findUnsupportedClaims(text, { profile: PROFILE, job: JOB, allowJobNumbers: !!opts.job })
    .map((v) => `${v.kind}:${v.claim.toLowerCase()}`)
    .sort()
  const ok = JSON.stringify(got) === JSON.stringify([...want].sort())
  ok ? pass++ : fail++
  console.log(`${ok ? "✓" : "✗"} ${label}`)
  if (!ok) console.log(`      got  ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`)
}

// Rejected: the audit's claims.
check("invented accuracy figure in advice", "On your resume, add a phrase like 'ensuring 100% reconciliation accuracy' to your Northfield bullet.", ["number:100%"])
check("invented accuracy figure in a letter", "I reconciled position and cash activity against custodian records with 100% accuracy.", ["number:100%"], { job: true })
check("newly licensed", "While I am newly licensed, I am committed to quickly obtaining my Series 7 certification.", ["license:licensed"], { job: true })
check("zero errors", "Quantify how many transactions you processed and zero errors in reporting.", ["number:zero"])
check("claimed tool", "My experience maintaining Salesforce records prepares me for this role.", ["tool:salesforce"], { job: true })
check("claimed license", "As a Series 7 holder, I can support advisors from day one.", ["license:series 7"], { job: true })

// Allowed: resume facts in other forms, gaps, plans, and the job's own facts.
check("resume figure, other format", "You managed an $80K budget for your 60-member chapter.", [])
check("resume figure, millions", "You researched picks for a $1 million portfolio.", [])
check("resume tool", "List Excel under a Tools section with pivot tables and VLOOKUP named.", [])
check("tool the candidate lacks", "While I have not yet worked with Salesforce, I am a fast learner and will upskill on Salesforce before starting.", [], { job: true })
check("license the job requires", "This role requires a Series 7 or CFP, and your profile shows neither.", [])
check("license the candidate will get", "I am committed to obtaining my Series 7 within my first months.", [], { job: true })
check("job's own figure in a letter", "I am ready to take on these responsibilities within the first 120 days.", [], { job: true })
check("job's own figure not allowed in resume text", "Delivered onboarding within 120 days.", ["number:120"])

// Relabels: posting words for an activity the resume never describes.
const POSTING = `Support daily cashiering and money movement. Coordinate new client onboarding and account opening. Maintain client information in the database. Ensure reporting accuracy.`
function relabel(label: string, text: string, want: string[], quotedOnly = false) {
  const t = quotedOnly ? quotedPhrases(text) : text
  const got = findImportedJobTerms(t, { profile: PROFILE, job: POSTING }).map((v) => v.claim).sort()
  const ok = JSON.stringify(got) === JSON.stringify([...want].sort())
  ok ? pass++ : fail++
  console.log(`${ok ? "✓" : "✗"} ${label}`)
  if (!ok) console.log(`      got  ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`)
}
relabel("cashiering relabel", "Verified daily cashiering and money movements by reconciling position and cash activity against custodian records", ["cashiering", "money", "movements"])
relabel("ordinary words are not relabels", "Both activities map directly to reconciliation; seeking a role where the posting becomes clear.", [])
relabel("onboarding relabel", "Coordinated new client onboarding and account opening by processing investment subscriptions", ["client", "coordinated", "onboarding", "opening"])
relabel("plain re-emphasis passes", "Ensured reporting accuracy by reconciling position and cash activity against custodian records", [])
relabel("quoted advice wording", "Retitle the bullet to emphasize 'new client onboarding' and say you reconciled cash daily.", ["client", "onboarding"], true)

// Removing only the bad phrase (summaries and reframe advice from the dev reruns).
function clean(label: string, text: string, claims: string[], want: string) {
  const got = removeClaimPhrases(text, claims)
  const ok = got === want
  ok ? pass++ : fail++
  console.log(`${ok ? "✓" : "✗"} ${label}`)
  if (!ok) console.log(`      got  ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`)
}
clean("summary: trailing clause", "Economics graduate with experience in portfolio reconciliation, investment reporting, and account processing, ready to contribute operational and analytical skills to a financial services team in Boston.", ["services"], "Economics graduate with experience in portfolio reconciliation, investment reporting, and account processing, ready to contribute operational and analytical skills.")
clean("summary: middle list item", "Economics graduate with financial operations internship experience supporting portfolio reconciliation, client onboarding, and cash management.", ["onboarding"], "Economics graduate with financial operations internship experience supporting portfolio reconciliation and cash management.")
clean("reframe: opening clause keeps its words", "Retitle your Northfield bullets to emphasize portfolio performance updates, account maintenance, and documentation coordination, using IEQ's exact language from the Associate role description.", ["updates"], "Retitle your Northfield bullets to emphasize portfolio performance, account maintenance, and documentation coordination, using IEQ's exact language from the Associate role description.")
clean("reframe: shared modifier", "Retitle the subscription processing bullet to highlight account creation and maintenance; use IEQ's language (money movement, account creation, portfolio performance updates) to match your existing Northfield work without changing what you did.", ["creation", "money", "movement", "updates"], "Retitle the subscription processing bullet to highlight account maintenance.")
clean("reframe: relabels gone", "Reframe reconciliation work as daily cashiering and money movement accuracy; reframe subscription processing as account opening and new client onboarding support. Use SCS's exact terminology to signal immediate role fluency.", ["daily", "cashiering", "money", "movement", "opening", "onboarding"], "Reframe reconciliation work as accuracy. Use SCS's exact terminology to signal immediate role fluency.")
clean("reframe: quoted list keeps its quotes", "Retitle your Northfield bullets to emphasize 'portfolio performance updates,' 'account reconciliation,' and 'investment subscription documentation coordination' using IEQ's exact language.", ["updates"], "Retitle your Northfield bullets to emphasize 'portfolio performance,' 'account reconciliation,' and 'investment subscription documentation coordination' using IEQ's exact language.")
clean("reframe: quoted phrase loses one word", "Rename your subscription processing bullet to highlight 'client documentation and account opening support,' using SCS's own language from the job description.", ["opening"], "Rename your subscription processing bullet to highlight 'client documentation and account support,' using SCS's own language from the job description.")
clean("reframe: no dangling word at the end", "Use the job's own phrase 'portfolio reconciliation' and 'custodian' to map your work directly onto their client operations.", ["client", "operations"], "Use the job's own phrase 'portfolio reconciliation' and 'custodian' to map your work directly.")
clean("summary: list tail keeps its and", "Economics graduate with internship experience in investment operations, portfolio reconciliation, and financial documentation coordination in an onboarding role.", ["onboarding"], "Economics graduate with internship experience in investment operations, portfolio reconciliation, and financial documentation coordination.")
clean("summary: dropped last item hands over its and", "Economics graduate with experience in investment operations, portfolio reconciliation, and client onboarding.", ["onboarding"], "Economics graduate with experience in investment operations and portfolio reconciliation.")
clean("reframe: two-word phrase goes whole", "Retitle your reconciliation bullet to emphasize accuracy; reframe your subscription processing bullet to highlight documentation coordination. These activities map to account operations and client onboarding in a wealth management context.", ["onboarding"], "Retitle your reconciliation bullet to emphasize accuracy; reframe your subscription processing bullet to highlight documentation coordination. These activities map to account operations in a wealth management context.")

// Renames: a bullet may take the posting's words only for work it describes.
const RESUME = `Northfield Investment Partners, Boston, MA
Summer Analyst, Investments | June 2025 to August 2025
- Built and maintained performance reporting for institutional portfolios, calculating IRR, MOIC, and time-weighted returns across multiple fund strategies
- Reconciled position and cash activity across portfolio accounts against custodian records to ensure reporting accuracy
- Supported operational processing of new investment subscriptions and capital activity, coordinating documentation across internal teams

Beta Theta Pi, Dartmouth College
Treasurer | 2024 to 2025
- Managed an annual operating budget exceeding $80,000, overseeing cash management, expense tracking, and account reconciliation`
function rename(label: string, text: string, wantClaims: string[], wantText: string) {
  const got = findActivityRenames(text, RESUME).map((v) => v.claim)
  const cleaned = removeActivityRenames(text, RESUME)
  const ok = JSON.stringify(got) === JSON.stringify(wantClaims) && cleaned === wantText
  ok ? pass++ : fail++
  console.log(`${ok ? "✓" : "✗"} ${label}`)
  if (!ok) console.log(`      got  ${JSON.stringify(got)} ${JSON.stringify(cleaned)}\n      want ${JSON.stringify(wantClaims)} ${JSON.stringify(wantText)}`)
}
rename("IEQ: rename list keeps the good rename",
  "Retitle your Northfield bullets to use IEQ's exact language: rename performance reporting as 'portfolio performance,' account reconciliation as 'account maintenance,' and subscription processing as 'documentation coordination for account operations.' This mirrors IEQ's Associate duties.",
  ["account reconciliation as 'account maintenance'", "subscription processing as 'documentation coordination for account operations'"],
  "Retitle your Northfield bullets to use IEQ's exact language: rename performance reporting as 'portfolio performance.' This mirrors IEQ's Associate duties.")
rename("Focus: new name loses only its bad item",
  "Retitle 'reconciled position and cash activity across portfolio accounts against custodian records' to surface reconciliation and account management; reframe 'supported operational processing of new investment subscriptions and capital activity, coordinating documentation across internal teams' to highlight documentation coordination and accuracy.",
  ["'reconciled position and cash activity across portfolio accounts against custodian records' as account management"],
  "Retitle 'reconciled position and cash activity across portfolio accounts against custodian records' to surface reconciliation; reframe 'supported operational processing of new investment subscriptions and capital activity, coordinating documentation across internal teams' to highlight documentation coordination and accuracy.")
rename("same activity in the posting's words passes",
  "Rename account reconciliation as 'portfolio account reconciliation' and performance reporting as 'portfolio performance reporting'.", [],
  "Rename account reconciliation as 'portfolio account reconciliation' and performance reporting as 'portfolio performance reporting'.")
rename("a whole bad rename sentence goes",
  "Emphasize reconciliation accuracy. Reframe reconciliation work as client onboarding.",
  ["reconciliation work as client onboarding"], "Emphasize reconciliation accuracy.")
rename("quoted posting terms without a rename verb",
  `Reframe your Northfield bullets to highlight portfolio reconciliation, account accuracy, and documentation coordination. Use Focus Financial Partners' language: emphasize "portfolio account reconciliation," "account maintenance," and "coordination" to signal readiness for their operations team.`,
  ['"account maintenance"'],
  `Reframe your Northfield bullets to highlight portfolio reconciliation, account accuracy, and documentation coordination. Use Focus Financial Partners' language: emphasize "portfolio account reconciliation" and "coordination" to signal readiness for their operations team.`)
rename("source naming two bullets",
  "Retitle your reconciliation and subscription processing bullets to emphasize account, account maintenance, and portfolio performance reporting using IEQ Capital's own role language. This surfaces the same operational work they seek.",
  ["your reconciliation and subscription processing bullets as account maintenance", "your reconciliation and subscription processing bullets as portfolio performance reporting using IEQ Capital's own role language"],
  "Retitle your reconciliation and subscription processing bullets to emphasize account. This surfaces the same operational work they seek.")

// The hiring company's name.
function company(label: string, text: string, name: string, job: string, want: string) {
  const got = useCompanyName(text, name, { profile: RESUME, job })
  const ok = got === want
  ok ? pass++ : fail++
  console.log(`${ok ? "✓" : "✗"} ${label}`)
  if (!ok) console.log(`      got  ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`)
}
company("affiliate name replaced", "Use SCS's language: account reconciliation.", "Focus Financial Partners", "SCS Financial is looking for an Associate. SCS's daily cashiering...", "Use Focus Financial Partners' language: account reconciliation.")
company("affiliate name without a possessive", "Name the specific tasks SCS Financial performs; SCS values accuracy.", "Focus Financial Partners", "SCS Financial is looking for an Associate to join the Wealth Management team.", "Name the specific tasks Focus Financial Partners performs; Focus Financial Partners values accuracy.")
company("a team name is not a firm", "Mirror the Wealth Management team's language.", "IEQ Capital", "IEQ Capital seeks an Associate for its Wealth Management team.", "Mirror the Wealth Management team's language.")
company("the company itself stays", "This mirrors IEQ's Associate duties.", "IEQ Capital", "IEQ Capital seeks an Associate. IEQ's clients...", "This mirrors IEQ's Associate duties.")
company("the candidate's employer stays", "Retitle your Northfield's bullets.", "IEQ Capital", "Northfield is a peer firm.", "Retitle your Northfield's bullets.")

// Carryover from a base cover letter: the old company must not survive.
const BASE = `Dear Hiring Team,

As a recent Economics graduate from Dartmouth College, I was drawn to Goldman Sachs Asset Management because of its Marcus platform and its commitment to client service.

At Northfield Investment Partners, I reconciled position and cash activity across portfolio accounts.

Thank you for your consideration.
Sincerely,
Jordan Bergman`
const ALLOWED = `${RESUME}\nDartmouth College, Bachelor of Arts in Economics\nJordan Bergman\nIEQ Capital seeks an Associate for its Wealth Management team.`
function carry(label: string, letter: string, writtenFor: string | null, want: string[]) {
  const got = findCarryover(letter, { base: BASE, writtenFor, allowed: ALLOWED }).map((v) => v.claim)
  const ok = JSON.stringify(got) === JSON.stringify(want)
  ok ? pass++ : fail++
  console.log(`${ok ? "✓" : "✗"} ${label}`)
  if (!ok) console.log(`      got  ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`)
}
carry("old company and its product carried over",
  "I was drawn to IEQ Capital, much as Goldman Sachs and its Marcus platform once drew me.", "Goldman Sachs",
  ["Goldman", "Sachs", "Marcus"])
carry("clean adaptation passes",
  "As a recent Economics graduate from Dartmouth College, I was drawn to IEQ Capital and its Wealth Management team. At Northfield Investment Partners, I reconciled position and cash activity. Sincerely, Jordan Bergman", "Goldman Sachs",
  [])
carry("plain words are not names",
  "I enjoy working with partners and asset owners across the platform.", null, [])
{
  const got = findCarryover("Attending the Business of Sport Symposium deepened my interest in sports.", {
    base: "Attending the Business of Sport Symposium last November deepened my understanding.",
    writtenFor: "Florida Panthers",
    allowed: "EVENT OPERATIONS VOLUNTEER | Business of Sport Symposium. Attended industry presentations.",
  }).map((v) => v.claim)
  const ok = got.length === 0
  ok ? pass++ : fail++
  console.log(`${ok ? "✓" : "✗"} a sentence-initial verb before a name is not carryover ("Attending the Business of...")`)
  if (!ok) console.log("      got", JSON.stringify(got))
}
{
  const base = "I am a Gameday Intern for the UF Ice Hockey Club. I would love to join the Panthers."
  const allowed = "University of Florida, B.A. in Sociology. Gameday Operations Intern, Ice Hockey Club."
  const got = findCarryover("I am a Gameday Intern for the UF Ice Hockey Club. I would love to join the Panthers.", { base, writtenFor: "Florida Panthers", allowed }).map((v) => v.claim)
  const ok = JSON.stringify(got) === JSON.stringify(["Panthers"])
  ok ? pass++ : fail++
  console.log(`${ok ? "✓" : "✗"} initials of a name in the resume are not carryover ("UF" for University of Florida)`)
  if (!ok) console.log("      got", JSON.stringify(got))
}

// What changed vs the base letter.
{
  const parts = wordDiff("I admire Goldman Sachs.\n\nThank you.", "I admire IEQ Capital.\n\nThank you.")
  const added = parts.filter((p) => p.kind === "added").map((p) => p.text.trim()).join("|")
  const removed = parts.filter((p) => p.kind === "removed").map((p) => p.text.trim()).join("|")
  const rebuilt = parts.filter((p) => p.kind !== "removed").map((p) => p.text).join("")
  const ok = added === "IEQ Capital." && removed === "Goldman Sachs." && rebuilt === "I admire IEQ Capital.\n\nThank you." && Math.round(keptShare(parts) * 100) === 67
  ok ? pass++ : fail++
  console.log(`${ok ? "✓" : "✗"} word diff marks the new company, keeps paragraphs`)
  if (!ok) console.log("      got", JSON.stringify({ added, removed, rebuilt, kept: keptShare(parts) }))
}

{
  const base = "I am a Gameday Operation Intern for the Ice Hockey Club. I worked as a Florida Panthers Intern last spring. I would love to join the Panthers."
  const allowed = "Gameday Operations Intern, Ice Hockey Club. Front desk."
  const got = findCarryover(base, { base, writtenFor: "Florida Panthers", allowed }).map((v) => v.claim)
  const ok = JSON.stringify([...new Set(got)]) === JSON.stringify(["Florida", "Panthers"])
  ok ? pass++ : fail++
  console.log(`${ok ? "✓" : "✗"} her own job title is not the old company ("Gameday Operation Intern"); the old company's name in a title still is`)
  if (!ok) console.log("      got", JSON.stringify(got))
}

{
  const profile = "ATHLETIC COMMUNICATIONS ASSISTANT\n• Produced 20+ feature stories, developed social media content to increase fan engagement\n• Increased social media coverage through targeted content posting."
  const got = [
    "At High Point University, I produced over 20 feature stories and game recaps to boost fan engagement for four programs.",
    "Produced 20+ feature stories and game recaps to increase fan engagement for multiple varsity programs",
    "Produced 20+ feature stories, developed social media content to increase fan engagement",
    "I developed social media content that helped increase fan engagement.",
    "I wrote game recaps to increase ticket sales.",
    "Warren Wilson needs someone to produce feature stories, game recaps, and player profiles that drive fan engagement.",
  ].map((s) => findMovedResults(s, profile).map((v) => v.claim))
  const want = [["to boost fan engagement"], ["to increase fan engagement"], [], [], [], []]
  const ok = JSON.stringify(got) === JSON.stringify(want)
  ok ? pass++ : fail++
  console.log(`${ok ? "✓" : "✗"} a result stays with the work the resume ties it to`)
  if (!ok) console.log("      got", JSON.stringify(got))
}

{
  const advice = [
    "SOCIAL MEDIA AND CONTENT STRATEGY You developed social media content to increase fan engagement. Add a bullet in your High Point experience that quantifies your social media work.",
    "FEATURE STORIES Retitle your High Point bullets to lead with 'produced feature stories and game recaps'.",
  ]
  const before = "Produced 20+ feature stories, developed social media content to increase fan engagement"
  const got = [
    droppedAdvisedContent(before, "Produced 20+ feature stories and game recaps to increase fan engagement for multiple varsity programs", advice),
    droppedAdvisedContent(before, "Produced 20+ feature stories and game recaps; developed social media content to increase fan engagement", advice),
    droppedAdvisedContent("Led intern team while assisting with media interviews, athlete prep, and Combine operations.", "Led intern team during media interviews and Combine operations, assisting athlete prep", advice),
  ]
  const ok = got[0].length >= 2 && got[0].includes("social") && got[1].length === 0 && got[2].length === 0
  ok ? pass++ : fail++
  console.log(`${ok ? "✓" : "✗"} a rewrite may not drop what the Why advice says to add or keep`)
  if (!ok) console.log("      got", JSON.stringify(got))
}

{
  const profile = "Served as on-site athletic communications contact for 50+ events. Led intern team while assisting with media interviews and Combine operations. Game recaps."
  const risks = [
    { gap: "This role requires game-day operations execution and managing press accommodations.", adjacent_evidence: "You served as on-site contact, but your profile does not detail directing staff, running the press box, or coordinating real-time game operations." },
    { gap: "The job requires proficiency with Canva; your profile lists Photoshop but does not mention Canva.", adjacent_evidence: "Canva is simpler than Photoshop for rapid social media graphics." },
  ].map(riskLackText)
  const got = [
    findRiskClaims("Reword your bullet to emphasize media accommodations, press kit preparation, and game operations support you provided.", risks, profile).map((v) => v.claim),
    findRiskClaims("Embed examples of Photoshop work such as promotional graphics in your portfolio.", risks, profile).map((v) => v.claim),
    findRiskClaims("Retitle your High Point bullets to lead with feature stories and game recaps.", risks, profile).map((v) => v.claim),
  ]
  const ok = JSON.stringify(got) === JSON.stringify([["press", "game operations"], [], []])
  ok ? pass++ : fail++
  console.log(`${ok ? "✓" : "✗"} Why advice never claims what a Risk says is missing`)
  if (!ok) console.log("      got", JSON.stringify(got), JSON.stringify(risks))
}

// ── degree status follows the resume's dates ─────────────────────────────────
// Warren Wilson letter, dev 2026-12-09: "a Master's ... underway" for a
// master's the resume dates 05/2026. Fixed "today" so the test does not age.
{
  const TODAY = new Date("2026-12-09T12:00:00Z")
  const DONE = "EDUCATION\nMaster of Arts, Business Leadership & Communications, 05/2026\nBachelor of Arts, Sports Media, 05/2025"
  const LATER = "EDUCATION\nUniversity of Florida, B.A. in Sociology, Graduation May 2027"
  const cases: Array<[string, string, string, string[], string?]> = [
    ["underway after the degree", DONE, "I hold a Bachelor of Arts and a Master's in Business Leadership underway.", ["Master's underway"], "I hold a Bachelor of Arts and a Master's in Business Leadership."],
    ["currently pursuing", DONE, "I am currently pursuing a Master of Arts in Business Leadership.", ["currently pursuing Master"], "I earned a Master of Arts in Business Leadership."],
    ["will complete", DONE, "I will complete my MA in May 2026.", ["will complete MA"], "I completed my MA in May 2026."],
    ["is ongoing", DONE, "Your MA in Business Leadership is ongoing.", ["MA ongoing"], "Your MA in Business Leadership is complete."],
    ["pursuing a role is fine", DONE, "I am pursuing the coordinator role, and my Master's prepared me well.", []],
    ["candidate for a role is fine", DONE, "My Master of Arts makes me a strong candidate for this role.", []],
    ["earned is fine", DONE, "I earned a Master of Arts in May 2026.", []],
    ["future degree may be in progress", LATER, "As a senior pursuing a B.A. in Sociology, I support game-day operations.", []],
    ["master of ceremonies is not a degree", DONE, "I am currently pursuing work as master of ceremonies.", []],
  ]
  for (const [label, profile, text, want, fixed] of cases) {
    const got = findDegreeStatusClaims(text, profile, TODAY).map((v) => v.claim)
    const after = fixDegreeStatus(text, profile, TODAY)
    const ok = JSON.stringify(got) === JSON.stringify(want) && after === (fixed ?? text)
    console.log(`${ok ? "PASS" : "FAIL"}  degree: ${label}`)
    if (!ok) console.log("      got", JSON.stringify(got), after)
    ok ? pass++ : fail++
  }
  // Preview 2026-12-09: the relabel cut took "completed" and shipped
  // "Having recently my Master of Arts...". The verb is the resume's fact,
  // and no cut may leave the sentence without it.
  {
    const opener = "Having recently completed my Master of Arts in Business Leadership & Communications and Bachelor of Arts in Sports Media at High Point University, I am eager to bring my NCAA Division I athletic communications experience to the Assistant Director of Athletics / Director of Athletic Communications role at Warren Wilson College."
    const job = "Bachelor's degree required. Completed reports on website clicks, live stream views, and social media followers."
    const relabels = findImportedJobTerms(opener, { profile: DONE, job }).map((v) => v.claim)
    const ok1 = !relabels.includes("completed")
    console.log(`${ok1 ? "PASS" : "FAIL"}  degree: "completed" on a finished degree is not a relabel`)
    if (!ok1) console.log("      got", JSON.stringify(relabels))
    ok1 ? pass++ : fail++
    const cut = removeClaimPhrases(opener, ["completed"])
    const ok2 = cut === opener && !/recently my/.test(cut)
    console.log(`${ok2 ? "PASS" : "FAIL"}  degree: a cut never leaves "Having recently my Master of Arts"`)
    if (!ok2) console.log("      got", cut)
    ok2 ? pass++ : fail++
    const fixed = fixDegreeStatus("Having recently been pursuing my Master of Arts, I bring NCAA experience.", DONE, TODAY)
    const ok3 = !brokenCut("x", fixed)
    console.log(`${ok3 ? "PASS" : "FAIL"}  degree: the degree repair leaves a grammatical sentence`)
    if (!ok3) console.log("      got", fixed)
    ok3 ? pass++ : fail++
  }
  const ds = resumeDegrees("Bachelor of Science, Biology\nMay 2024", TODAY)
  const ok = ds.length === 1 && ds[0].completed
  console.log(`${ok ? "PASS" : "FAIL"}  degree: date on the next line`)
  ok ? pass++ : fail++
}

// ── a skill stays a skill ────────────────────────────────────────────────────
// Preview 2026-12-09 (Warren Wilson): "Analytics Reporting" is only in the
// Skills list, but Why #2 and the letter put it at the athletics job, and
// "monitoring performance metrics" is not in the resume at all. Made-up
// resume, same layout.
{
  const RESUME = [
    "SKILLS",
    "• Adobe Creative Suite (Photoshop, InDesign)",
    "• SIDEARM CMS / StatCrew",
    "• Analytics Reporting",
    "• Website & Social Media Management",
    "",
    "EXPERIENCE",
    "",
    "ATHLETIC COMMUNICATIONS ASSISTANT 08/2025 to Current",
    "Riverside University Athletics, Riverside, Ohio",
    "• Produced 20+ feature stories, developed social media content to increase fan engagement",
    "• Covered 50+ NCAA Division 1 athletic competitions to produce game recaps",
    "",
    "SCOUTING ASSISTANT 11/2024 to Current",
    "Northfield Scouting Combine",
    "• Analyzed draft prospects' film and create scouting reports for publication.",
    "",
    "EDUCATION",
    "Riverside University, Bachelor of Arts, Sports Media, 05/2025",
  ].join("\n")
  const cases: Array<[string, string, string[], { role?: string }?]> = [
    ["Why #2: skill put at a named job, plus metrics not in the resume",
      "You developed social media content to increase fan engagement while producing analytics reports and monitoring performance metrics at Riverside.",
      ['"Analytics Reporting" is in the Skills list, not in the Riverside University Athletics bullets', '"monitoring" is not in the resume', '"metrics" is not in the resume']],
    ["letter: skill put at the job named one sentence before",
      "At Riverside University, I covered 50+ competitions. Through this, I gained valuable experience producing analytics reports.",
      ['"Analytics Reporting" is in the Skills list, not in the Riverside University Athletics bullets']],
    ["no job named: a skill stays a skill", "You have hands-on experience with SIDEARM CMS and StatCrew.", []],
    ["what the role requires is not her work",
      "This role requires you to report website clicks and social media metrics, work you know from Riverside.", []],
    ["named as a skill is fine", "My skills include analytics reporting and Adobe Creative Suite.", []],
    ["proficiency is fine", "My proficiency with SIDEARM CMS supports the technical demands of this role.", []],
    ["a job's own bullets are fine", "At Riverside, I produced 20+ feature stories and game recaps.", []],
    ["the other job's bullets are fine", "At the Northfield Scouting Combine, I analyzed film and created scouting reports.", []],
    ["a tool at a job that never used it", "At Riverside, I used SIDEARM CMS to publish recaps.", ['"SIDEARM CMS" is in the Skills list, not in the Riverside University Athletics bullets']],
    ["about the job, not the candidate", "The role requires regular reports on website clicks and social media followers.", []],
    ["Positioning edit adds a skill to its role",
      "Produced 20+ feature stories and analytics reports to increase fan engagement",
      ['"Analytics Reporting" is in the Skills list, not in the Riverside University Athletics bullets'], { role: "ATHLETIC COMMUNICATIONS ASSISTANT" }],
    ["Positioning edit in the role's words is fine",
      "Developed social media content and produced 20+ feature stories to increase fan engagement", [], { role: "ATHLETIC COMMUNICATIONS ASSISTANT" }],
  ]
  for (const [label, text, want, opts] of cases) {
    const got = findSkillsInRoles(text, RESUME, opts ?? {}).map((v) => v.claim)
    const ok = JSON.stringify(got) === JSON.stringify(want)
    console.log(`${ok ? "PASS" : "FAIL"}  skills: ${label}`)
    if (!ok) console.log("      got", JSON.stringify(got))
    ok ? pass++ : fail++
  }
}

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
