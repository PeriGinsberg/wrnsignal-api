#!/usr/bin/env tsx
// Tests for the cover letter house rules. Run:
//   npx tsx lib/coverletter/letterRules.test.ts

import { findLetterRuleViolations, fixLetterRules, gapRepair, firstSentence, isDanglingOpener, fixDanglingOpener, frameLetter, hasDatedWhy, addNextStep, nextStepSentence, vagueJobPhrase, isGapSentence, unsupportedQualifiers, dropOrphanedReferences, addedQualifiers, insertAfterOpener, dropAlignClause, RULE } from "./letterRules"

let pass = 0
let fail = 0
function eq(label: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  ok ? pass++ : fail++
  console.log(`${ok ? "✓" : "✗"} ${label}`)
  if (!ok) console.log(`      got  ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`)
}

const RESUME = `University of Florida, B.A. in Sociology, Sports Management Certificate. Goal of pursuing graduate study in sports management.
GAMEDAY OPERATIONS INTERN | University of Florida Ice Hockey Club | Sep 2026 – Present
Support collegiate hockey game-day operations to ensure smooth event delivery. Manage merchandise sales.
Dogtown | May 2025 – Aug 2025. Coordinated appointments using scheduling software.`
const JOB = `Provide logistical and administrative support, including developing schedules. Event logistics for camps. Registration platforms including JotForm.`
const claims = (letter: string) =>
  findLetterRuleViolations(letter, { profile: RESUME, job: JOB }).map((v) => v.claim.replace(/ \(.*$/, ""))

const GOOD = `Dear Hiring Manager,

As a University of Florida senior pursuing a B.A. in Sociology and planning graduate study in sports management, I want to bring my game-day experience to USA Hockey. I have supported ice hockey events since September 2026, and this opportunity stands out given my interest in hockey development.

I coordinated appointments at Dogtown using scheduling software, preparing me to manage camp schedules.

Building a career in hockey development is my goal. I look forward to discussing how I can contribute to USA Hockey.

Sincerely,
Pat Lee`

eq("a letter that follows every rule passes", claims(GOOD), [])
eq("first sentence does not end at B.A.", firstSentence(GOOD).endsWith("to USA Hockey."), true)

eq("gap sentence, company praise, aligns with, generic close",
  claims(GOOD.replace("Building a career", "While I have not yet worked with JotForm, I coordinated appointments at Dogtown. USA Hockey's commitment to youth hockey is inspiring. My background aligns with your needs. Thank you for considering my application. Building a career")),
  [RULE.gap, RULE.company, RULE.company, RULE.close])

eq("excited to apply after an education clause is caught",
  claims(GOOD.replace("I want to bring my game-day experience to", "I'm excited to apply for the internship at")), [RULE.opener])
eq("I'm interested in, in the first sentence, is caught",
  claims(GOOD.replace("I want to bring my game-day experience to", "I’m interested in the internship at")), [RULE.opener])
eq("missing grad plans in the opener",
  claims(GOOD.replace(" and planning graduate study in sports management", "")), [RULE.education])
eq("rules 4 to 6 run for everyone: a graduate is held to the education rule too",
  findLetterRuleViolations(GOOD.replace(" and planning graduate study in sports management", ""), { profile: RESUME.replace(/Graduating/, "Graduated"), job: JOB }).map((v) => v.claim.replace(/ \(.*$/, "")), [RULE.education])
eq("rule 5 reads dates written in numbers (08/2025)",
  [hasDatedWhy("I have covered games since August 2025, and this role stands out given my interest in athletics.", "ATHLETIC COMMUNICATIONS ASSISTANT 08/2025 to Current"),
   hasDatedWhy("I produced feature stories, and this role stands out given my interest in athletics.", "ATHLETIC COMMUNICATIONS ASSISTANT 08/2025 to Current")],
  [true, false])
eq("no dated experience", claims(GOOD.replace(" since September 2026", "")), [RULE.why])
eq("a month without its year counts when the resume dates that month",
  claims(GOOD.replace(" since September 2026", " since September")), [])
eq("a dated sentence that never names the job is not the why sentence",
  claims(GOOD.replace("I have supported ice hockey events since September 2026, and this opportunity stands out given my interest in hockey development.",
    "Attending a symposium last September deepened my interest in sports.")),
  [RULE.why])
eq("the date in the opener with the job named counts",
  hasDatedWhy("I am drawn to the Hockey Development Operations internship at USA Hockey by my work supporting game-day operations since September 2026.", "Gameday Operations Intern, September 2026 - Present"),
  true)
eq("the date in the sentence right after the one naming the job counts",
  hasDatedWhy("I see the Hockey Development Operations internship at USA Hockey as a chance to grow. Since September 2026, I have supported game-day operations.", "Gameday Operations Intern, September 2026 - Present"),
  true)
eq("a date two sentences later does not",
  hasDatedWhy("I see the internship at USA Hockey as a chance to grow. I run the music. Since September 2026, I have supported game-day operations.", "Gameday Operations Intern, September 2026 - Present"),
  false)
eq("the candidate's own internship is not the job",
  hasDatedWhy("In my current internship with the Ice Hockey Club since September 2026, I run the music.", "Gameday Operations Intern, September 2026 - Present"),
  false)
{
  const noPlan = GOOD.replace(" and planning graduate study in sports management", "")
  const vs = findLetterRuleViolations(noPlan, { profile: "Goal of pursuing graduate study in sports management and building a career.\n" + RESUME, job: JOB })
  eq("repair: a missing grad plan is added in the sources' words",
    firstSentence(fixLetterRules(noPlan, vs, "Goal of pursuing graduate study in sports management and building a career.")),
    "As a University of Florida senior pursuing a B.A. in Sociology, with plans for graduate study in sports management, I want to bring my game-day experience to USA Hockey.")
}
eq("the posting's word on the candidate's experience is flagged",
  claims(GOOD.replace("I coordinated appointments at Dogtown using scheduling software", "I manage merchandise sales and support event logistics")),
  ["logistics"])
eq("an inflated word after \"preparing me to\" is flagged too (Peri, 2026-12-09)",
  claims(GOOD.replace("to manage camp schedules", "to support camp logistics")), ["logistics"])
eq("a posting word after the turn is not",
  claims(GOOD.replace("to manage camp schedules", "to support camp registration")), [])

eq("gap repair keeps the strength after While",
  gapRepair("While I have not yet worked with JotForm, I have coordinated appointments using scheduling software."),
  "I have coordinated appointments using scheduling software.")
eq("gap repair keeps the strength after but",
  gapRepair("I am new to registration platforms, but I have coordinated appointments using scheduling software."),
  "I have coordinated appointments using scheduling software.")
eq("gap repair does not leave 'these tools' pointing at nothing",
  gapRepair("While I have not used JotForm, my experience at Dogtown has prepared me well to handle these tools."),
  "My experience at Dogtown has prepared me well to handle similar tools.")
eq("a -ing sentence about the candidate is checked, and inflated work is flagged even when the posting never says it",
  findLetterRuleViolations(GOOD.replace("Building a career", "Volunteering at the symposium involved logistics coordination. Building a career"), { profile: RESUME, job: "Fan events." })
    .filter((v) => v.kind === "relabel").map((v) => v.claim),
  ["logistics"])
eq("a sentence that is only a gap goes", gapRepair("I have not yet worked with registration platforms."), "")

{
  const bad = GOOD
    .replace("I want to bring my game-day experience to", "I'm excited to apply for the internship at")
    .replace("Building a career", "While I am new to JotForm, I have coordinated appointments using scheduling software. Thank you for considering my application. Building a career")
  const vs = findLetterRuleViolations(bad, { profile: RESUME, job: JOB })
  const fixed = fixLetterRules(bad, vs)
  eq("repair: opener phrase replaced, gap clause dropped, close removed",
    [fixed.includes("I am pursuing the internship at USA Hockey"), fixed.includes("I have coordinated appointments using scheduling software. Building"), !/Thank you|new to/.test(fixed)],
    [true, true, true])
}

{
  const bad = GOOD.replace("Building a career", "This internship lets me support community programs for an iconic NHL franchise. Joining a storied organization would mean a lot. Building a career")
  const vs = findLetterRuleViolations(bad, { profile: RESUME, job: JOB })
  eq("short praise of the company is flagged", vs.filter((v) => v.claim === RULE.company).length, 2)
  const fixed = fixLetterRules(bad, vs)
  eq("repair: only the praise word goes",
    [fixed.includes("for an NHL franchise."), fixed.includes("Joining an organization would mean a lot.")],
    [true, true])
}
eq("an opener that makes the job the senior is flagged",
  findLetterRuleViolations(GOOD.replace(/As a University of Florida senior[^\n]*?USA Hockey\./, "As a senior at the University of Florida pursuing a B.A. in Sociology, this internship at USA Hockey caught my attention."), { profile: RESUME, job: JOB })
    .some((v) => v.claim === RULE.subject),
  true)
eq("\"As a senior ..., I ...\" is fine",
  isDanglingOpener("As a senior at the University of Florida, I support game-day operations."), false)
eq("\"As a result\" is not about the candidate", isDanglingOpener("As a result, the events ran on time."), false)
eq("repair: \"Having supported\" goes on with I",
  fixDanglingOpener("Having supported ice hockey events since September 2026, this opportunity stands out given my interest in hockey."),
  "I have supported ice hockey events since September 2026, and this opportunity stands out given my interest in hockey.")
eq("repair: \"As a senior\" goes on with I",
  fixDanglingOpener("As a senior at the University of Florida pursuing a B.A. in Sociology, a Sports Management certificate, and graduate study, this internship caught my attention."),
  "I am a senior at the University of Florida pursuing a B.A. in Sociology, a Sports Management certificate, and graduate study, and this internship caught my attention.")

eq("stretch phrases are flagged in any sentence about the candidate",
  findLetterRuleViolations(GOOD.replace("Building a career", "I am comfortable troubleshooting in fast-paced environments while maintaining operational oversight. During my time coordinating operations at Dogtown, I used scheduling software. Building a career"), { profile: RESUME, job: JOB })
    .filter((v) => v.kind === "relabel").map((v) => v.claim),
  ["operational oversight", "troubleshooting", "coordinating operations"])
eq("inflated words count in every sentence about the candidate, not only ones that start on what she did",
  findLetterRuleViolations(GOOD.replace("Building a career", "This experience gave me practical skills in coordinating logistics. My work at Dogtown prepared me to manage complex scheduling and budgets. Building a career"), { profile: RESUME, job: "Fan events." })
    .filter((v) => v.kind === "relabel").map((v) => v.claim),
  ["logistics", "budgets"])
eq("the job's own work is not the candidate's",
  findLetterRuleViolations(GOOD.replace("Building a career", "My scheduling experience will help me support your event logistics and USA Hockey's camp logistics. Building a career"), { profile: RESUME, job: "Fan events." })
    .filter((v) => v.kind === "relabel").length,
  0)
eq("a stretch phrase the resume uses is fine",
  findLetterRuleViolations(GOOD.replace("Building a career", "I troubleshoot ticket scanners. Building a career"), { profile: RESUME + "\nTroubleshoot ticket scanners on game days.", job: JOB })
    .filter((v) => v.kind === "relabel").length,
  0)

eq("a body with no greeting gets Dear Hiring Manager and Sincerely with the name",
  frameLetter("I support game-day operations.\n\nBuilding a career in hockey is my goal.", "Pat Lee"),
  "Dear Hiring Manager,\n\nI support game-day operations.\n\nBuilding a career in hockey is my goal.\n\nSincerely,\nPat Lee")
eq("a base letter's own greeting and sign-off are replaced",
  frameLetter("Dear Florida Panthers Internship Team,\n\nI support game-day operations.\n\nBest regards,\nPat L.", "Pat Lee"),
  "Dear Hiring Manager,\n\nI support game-day operations.\n\nSincerely,\nPat Lee")
eq("a closing sentence that starts with thank you is body, not a sign-off",
  frameLetter("I support game-day operations.\nThank you for the chance to grow.", "Pat Lee").includes("Thank you for the chance to grow.\n\nSincerely,"),
  true)

eq("rule 5: a dated sentence after a job sentence that is not a why sentence, across a paragraph, does not count",
  hasDatedWhy("My ability to learn new systems will help me adapt to this internship's tools.\n\nIn November 2026, I supported event operations at the Symposium.", "Event Operations Volunteer, Nov 2026"),
  false)
eq("rule 5: a why sentence, then the date in the next sentence of the same paragraph, counts",
  hasDatedWhy("I am drawn to the internship at USA Hockey. Since September 2026, I have supported game-day operations.", "Gameday Operations Intern, September 2026 - Present"),
  true)
eq("rule 5: the date in the next paragraph does not",
  hasDatedWhy("I am drawn to the internship at USA Hockey.\n\nSince September 2026, I have supported game-day operations.", "Gameday Operations Intern, September 2026 - Present"),
  false)
eq("vague filler about the job is flagged",
  [vagueJobPhrase("My ability to learn new systems will help me adapt efficiently to this internship's operational tools."), vagueJobPhrase("I can meet the needs of the role."), vagueJobPhrase("I can manage camp registrations in JotForm.")],
  ["this internship's operational tools", "the needs of the role", ""])
{
  const job = "Hire and supervise game-day staff. Oversee game operations. One year of supervisory experience."
  eq("gap: any wording that says the skill is new, thin or still to be built",
    [
      isGapSentence("While hands-on game-day operations and supervising staff are newer areas for me, I led a team of interns.", job),
      isGapSentence("I am eager to build my operational and supervisory abilities alongside the Director of Athletics.", job),
      isGapSentence("I have limited hands-on experience with press boxes.", job),
      isGapSentence("This internship would help me further develop my skills.", job),
      isGapSentence("I am eager to develop my writing skills.", job),
      isGapSentence("I led a team of interns during the Combine.", job),
    ],
    [true, true, true, false, false, false])
  eq("gap repair keeps the strength: after While, and before ', and I am eager to build'",
    [
      gapRepair("While hands-on game-day operations and supervising staff are newer areas for me, I led a team of interns during the Combine.", job),
      gapRepair("I led a team of interns during the Combine, and I am eager to build my supervisory abilities.", job),
      gapRepair("I am eager to build my operational and supervisory abilities alongside the Director of Athletics.", job),
    ],
    ["I led a team of interns during the Combine.", "I led a team of interns during the Combine.", ""])
  const job2 = `${job} Event management for all home games. Run Neptune Gametime for game-day production.`
  eq("gap: the forms that got through the Warren Wilson reruns, and look-alikes that are not gaps",
    [
      isGapSentence("I am ready to develop my capabilities in event management and learn systems like Neptune Gametime.", job2),
      isGapSentence("I am eager to expand my abilities to include Neptune Gametime and all aspects of event management.", job2),
      isGapSentence("These skills are ones I plan to apply to learning the Neptune Gametime system.", job2),
      isGapSentence("While my game-day operations experience is primarily in supporting roles rather than in direct operations leadership, I look forward to learning more.", job2),
      isGapSentence("Having earned my Master of Arts in Business Leadership, I am pursuing the role.", job2),
      isGapSentence("This internship offers the ideal opportunity to apply my event experience and commitment to learning in a professional sports setting.", job2),
      isGapSentence("I aim to build a career in sports management, and this internship lets me apply my skills and deepen my experience in event operations.", job2),
    ],
    [true, true, true, true, false, false, false])
  eq("gap: 'I recognize the job requires more hands-on...' and 'master these responsibilities'",
    [
      isGapSentence("While my profile strongly emphasizes content creation, I recognize that Warren Wilson requires direct hands-on operations involvement during game days.", job2),
      isGapSentence("My on-site experience prepares me to quickly master these responsibilities.", job2),
      isGapSentence("I understand the importance of clear game notes, and I prepared them for 15+ teams.", job2),
      isGapSentence("My quick learning of these systems will support my adaption to new software tools.", job2),
    ],
    [true, true, false, true])
  const before = "I used StatCrew daily to compile statistics. This technical familiarity prepares me for reporting.\n\nI designed posters in Photoshop. These design skills give me a foundation.\n\nThis experience shaped me."
  eq("an 'aligns with' clause goes, not the sentence it ends",
    [
      dropAlignClause("As a senior at the University of Florida pursuing a B.A. in Sociology, I manage merchandise sales and coordinate arena lighting and music, developing skills that align well with the Florida Panthers Internship Program."),
      dropAlignClause("My work aligns with your mission."),
    ],
    ["As a senior at the University of Florida pursuing a B.A. in Sociology, I manage merchandise sales and coordinate arena lighting and music.", ""])
  eq("the added why sentence goes after the opener, past a salutation",
    [insertAfterOpener("Dear Hiring Manager,\n\nOpener.\n\nBody.\n\nSincerely,\nPat", "Why."), insertAfterOpener("Opener.\n\nBody.", "Why.")],
    ["Dear Hiring Manager,\n\nOpener.\n\nWhy.\n\nBody.\n\nSincerely,\nPat", "Opener.\n\nWhy.\n\nBody."])
  eq("a bullet rewrite may not add a qualifier the bullet never had",
    [
      addedQualifiers("Served as on-site athletic communications contact for NCAA Division 1 events", "Managed on-site media materials and acted as the primary communications contact during NCAA Division 1 events"),
      addedQualifiers("Assist in daily tasks while being a primary contact for 4 NCAA Division 1 programs", "Serve as the primary contact for four NCAA Division 1 programs"),
      addedQualifiers("Led intern team while assisting with media interviews", "Led an intern team through media interviews"),
    ],
    [["primary"], [], []])
  eq("a back-reference whose sentence before it was cut goes; one that kept its sentence stays",
    [
      dropOrphanedReferences(before, "This technical familiarity prepares me for reporting.\n\nI designed posters in Photoshop. These design skills give me a foundation.\n\nThis experience shaped me."),
      dropOrphanedReferences(before, before),
    ],
    ["I designed posters in Photoshop. These design skills give me a foundation.\n\nThis experience shaped me.", before])
}
{
  const resume = "Primary athletic communications contact for multiple varsity programs\n• Served as on-site athletic communications contact for 50+ events\n• Assist in daily tasks while being a primary contact for 4 NCAA Division 1 programs"
  eq("a qualifier must stay on the resume line it belongs to",
    [
      unsupportedQualifiers("I served as the primary on-site athletics communications contact for NCAA Division I events.", resume),
      unsupportedQualifiers("I was the primary athletic communications contact for multiple varsity programs.", resume),
      unsupportedQualifiers("I served as the lead writer for the Lantern.", resume),
      unsupportedQualifiers("As a current University of Florida senior pursuing a B.A., I support game days.", resume),
    ],
    [["primary"], [], ["lead"], []])
  const letter = "I study at High Point University.\n\nIn addition, I served as the primary on-site athletics communications contact for NCAA Division I events."
  const vs = findLetterRuleViolations(letter, { profile: resume, job: "Events." }).filter((v) => v.claim.startsWith(RULE.qualifier))
  eq("the repair drops only the qualifier",
    fixLetterRules(letter, vs).split("\n\n")[1],
    "In addition, I served as the on-site athletics communications contact for NCAA Division I events.")
}
eq("a letter that ends on its goal, with no next step, is flagged",
  claims(GOOD.replace(" I look forward to discussing how I can contribute to USA Hockey.", "")), [RULE.nextStep])
eq("a hedged next step does not count",
  claims(GOOD.replace("I look forward to discussing how I can contribute to USA Hockey.", "I hope to discuss how I could contribute, if given the chance.")), [RULE.nextStep])
eq("the code-written next step names company and role",
  [nextStepSentence("New York Islanders", "Intern, Community Relations"), nextStepSentence("USA Hockey", "Intern, Hockey Development Operations (summer)"), nextStepSentence("", "")],
  [
    "I look forward to discussing how I can contribute to the New York Islanders in the Community Relations internship.",
    "I look forward to discussing how I can contribute to USA Hockey in the Hockey Development Operations internship.",
    "I look forward to discussing how I can contribute to your team.",
  ])
// Prod 2026-12-09: a plain job title left the sentence without its noun.
eq("the code-written next step is a sentence for a plain job title",
  [
    nextStepSentence("Warren Wilson", "Assistant Director of Athletics / Director of Athletic Communications"),
    nextStepSentence("Acme Bank", "Analyst"),
    nextStepSentence("Florida Panthers", "Florida Panthers 2027 Summer Internship Program"),
    nextStepSentence("Acme Bank", "Analyst Role"),
  ],
  [
    "I look forward to discussing how I can contribute to Warren Wilson in the Assistant Director of Athletics / Director of Athletic Communications role.",
    "I look forward to discussing how I can contribute to Acme Bank in the Analyst role.",
    "I look forward to discussing how I can contribute to the Florida Panthers in the 2027 Summer Internship Program.",
    "I look forward to discussing how I can contribute to Acme Bank in the Analyst Role.",
  ])
eq("addNextStep adds a last paragraph when missing, and leaves a good close alone",
  [addNextStep("I study.\n\nBuilding a career is my goal.", "USA Hockey", "").endsWith("my goal.\n\nI look forward to discussing how I can contribute to USA Hockey."), addNextStep(GOOD, "USA Hockey", "") === GOOD],
  [true, true])

eq("the next step survives a sign-off the base letter carried",
  frameLetter(addNextStep("I study.\n\nBuilding a career is my goal.\n\nSincerely,\nPat Lee", "USA Hockey", ""), "Pat Lee"),
  "Dear Hiring Manager,\n\nI study.\n\nBuilding a career is my goal.\n\nI look forward to discussing how I can contribute to USA Hockey.\n\nSincerely,\nPat Lee")

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
