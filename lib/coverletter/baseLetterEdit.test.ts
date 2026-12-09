#!/usr/bin/env tsx
// Tests for the sentence-by-sentence base letter edit. Run:
//   npx tsx lib/coverletter/baseLetterEdit.test.ts

import { splitBaseLetter, numberedBaseLetter, applyBaseEdits, repeatedSentences, fixRepeats, stripLetterHeader, educationClause, protectEducation, keepGapStrength } from "./baseLetterEdit"

let pass = 0
let fail = 0
function eq(label: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  ok ? pass++ : fail++
  console.log(`${ok ? "✓" : "✗"} ${label}`)
  if (!ok) console.log(`      got  ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`)
}

const BASE = `Dear Tampa Bay Lightning Hiring Team,

I am excited to apply for the internship. I love Amalie Arena.

I captained my soccer team. I coached youth soccer.

Thank you for your time.

Sincerely,
Pat Lee`

const units = splitBaseLetter(BASE)
eq("ids by paragraph and sentence", units.map((u) => u.id), ["P1.1", "P2.1", "P2.2", "P3.1", "P3.2", "P4.1", "P5.1", "P5.2"])
eq("numbered view", numberedBaseLetter(units).split("\n").slice(0, 4), [
  "[P1.1] Dear Tampa Bay Lightning Hiring Team,",
  "",
  "[P2.1] I am excited to apply for the internship.",
  "[P2.2] I love Amalie Arena.",
])

eq(
  "kept sentences are copied exactly; rewrites, drops and inserts apply",
  applyBaseEdits(units, {
    edits: [
      { id: "P1.1", action: "rewrite", text: "Dear Florida Panthers Hiring Team," },
      { id: "P2.1", action: "rewrite", text: "The Panthers internship is where I want to grow." },
      { id: "P2.2", action: "drop" },
      { id: "P3.1", action: "keep" },
      { id: "P3.2", action: "keep" },
      { id: "P4.1", action: "keep" },
    ],
    inserts: [{ after: "P3.2", text: "I am new to CRM tools and learn quickly." }],
  }),
  `Dear Florida Panthers Hiring Team,

The Panthers internship is where I want to grow.

I captained my soccer team. I coached youth soccer. I am new to CRM tools and learn quickly.

Thank you for your time.

Sincerely,
Pat Lee`,
)

eq("a sentence left out is kept; a paragraph with nothing left goes",
  applyBaseEdits(units, { edits: [{ id: "P2.1", action: "drop" }, { id: "P2.2", action: "drop" }] }).split("\n\n").length,
  4)

eq("bad model output keeps the base", applyBaseEdits(units, null), BASE)

eq("a sentence repeating an earlier one's opening is caught",
  repeatedSentences("As a senior at the University of Florida studying Sociology, I am applying. Teamwork matters.\n\nAs a senior at the University of Florida studying Sociology, I have spent this season as an intern."),
  ["As a senior at the University of Florida studying Sociology, I have spent this season as an intern."])
eq("the client's own base sentence wins over a rewrite that copies it",
  repeatedSentences(
    "As a senior at the University of Florida studying Sociology, I am applying to the Panthers.\n\nAs a senior at the University of Florida studying Sociology, I have spent this season as an intern.",
    "As a senior at the University of Florida studying Sociology, I have spent this season as an intern.",
  ),
  ["As a senior at the University of Florida studying Sociology, I am applying to the Panthers."])
{
  const kept = "As a senior at the University of Florida studying Sociology and earning a Sports Management Certificate, I have spent this season as a Gameday Operations Intern with the University of Florida Ice Hockey Club."
  eq("a repeated opening is cut, the rest of the rewrite stays",
    fixRepeats(
      `Dear Florida Panthers Internship Team,\n\nAs a senior at the University of Florida studying Sociology and pursuing a Sports Management Certificate, I am applying for a 2027 Summer Internship with the Florida Panthers, building on my game-day experience.\n\n${kept} I support game-day operations.`,
      kept,
    ),
    `Dear Florida Panthers Internship Team,\n\nI am applying for a 2027 Summer Internship with the Florida Panthers, building on my game-day experience.\n\n${kept} I support game-day operations.`)
}
{
  const kept = "I support game-day operations, keep arena lighting, music and in-game entertainment on cue, and run merchandise sales at the table."
  eq("a rewrite saying the same thing in other words goes; the client's sentence stays",
    fixRepeats(`In my role with the Ice Hockey Club, I support game-day operations by keeping arena lighting, music, and entertainment on cue and handling merchandise sales at events. ${kept}`, kept),
    kept)
}
{
  const opener = "As a senior pursuing a B.A. in Sociology, with graduate studies in sport management planned, I am applying to the Hawks."
  eq("a degree's initials do not split the opener for the repeat check",
    fixRepeats(`${opener} I coordinate arena lighting.\n\nI will begin graduate studies in sport management next fall.`, opener).includes(opener),
    true)
}
eq("contact header and date are stripped above the greeting",
  stripLetterHeader("Pat Lee\n(305) 555-0100\npat@example.com\n\nDecember 8, 2026\n\n\nDear Hiring Manager,\n\nI coordinate arena lighting.\n\nSincerely,\nPat Lee"),
  "Dear Hiring Manager,\n\nI coordinate arena lighting.\n\nSincerely,\nPat Lee")
eq("no greeting: only contact and date lines go",
  stripLetterHeader("pat@example.com\n12/08/2026\n\nI coordinate arena lighting."),
  "I coordinate arena lighting.")
eq("a letter with no header is unchanged", stripLetterHeader("Dear Team,\n\nHello."), "Dear Team,\n\nHello.")
{
  const kept = "Beyond operations, my experience leading as a varsity soccer captain and coaching youth soccer has strengthened my communication and teamwork skills."
  eq("the next sentence repeating a phrase goes",
    fixRepeats(`${kept} These leadership experiences have sharpened my communication and teamwork skills, which I look forward to applying.`, kept),
    kept)
}
{
  const edu = "As a current University of Florida senior pursuing a B.A. in Sociology, a Sports Management certificate, and enrolling in graduate studies in Sport Management starting Fall 2027, I’m excited to apply for the Florida Panthers Internship Program."
  const clause = "As a current University of Florida senior pursuing a B.A. in Sociology, a Sports Management certificate, and enrolling in graduate studies in Sport Management starting Fall 2027"
  const u = splitBaseLetter(`Dear Hiring Manager,\n\n${edu} I run merchandise sales.\n\nSincerely,\nPat Lee`)
  const textOf = (p: any) => p.edits.find((e: any) => e.id === "P2.1")
  eq("education clause found", educationClause(edu), clause)
  eq("a rewrite that shortens the education keeps the base clause, the new rest stays",
    textOf(protectEducation(u, { edits: [{ id: "P2.1", action: "rewrite", text: "As a University of Florida senior pursuing a B.A. in Sociology, I am eager to contribute to USA Hockey this summer." }] })),
    { id: "P2.1", action: "rewrite", text: `${clause}, I am eager to contribute to USA Hockey this summer.` })
  eq("a dropped education sentence comes back as its own sentence",
    textOf(protectEducation(u, { edits: [{ id: "P2.1", action: "drop" }] })),
    { id: "P2.1", action: "rewrite", text: "I am a current University of Florida senior pursuing a B.A. in Sociology, a Sports Management certificate, and enrolling in graduate studies in Sport Management starting Fall 2027." })
  const good = { id: "P2.1", action: "rewrite", text: `${clause}, I am eager to join the Islanders.` }
  eq("a rewrite that keeps the clause is left alone", textOf(protectEducation(u, { edits: [good] })), good)
  const plain = splitBaseLetter("Dear Team,\n\nI earned a B.A. in Economics from Dartmouth College in 2025. I like data.")
  eq("an education sentence without a clause is kept whole",
    protectEducation(plain, { edits: [{ id: "P2.1", action: "drop" }] }).edits, [{ id: "P2.1", action: "keep" }])
}
eq("different sentences are not repeats", repeatedSentences("I captained my varsity soccer team for two years. I coached youth soccer for two summers at camp."), [])

{
  const units = splitBaseLetter("Dear Team,\n\nWhile I have not yet worked with CRM platforms like those used by the Panthers, I have used scheduling software at Dogtown. My ability to quickly learn these systems will help me.\n\nSincerely,\nPat Lee")
  const gap = units.find((u) => u.text.startsWith("While"))!
  const out = keepGapStrength(units, { edits: [{ id: gap.id, action: "drop" }] })
  eq("a dropped base gap sentence keeps its strength clause", out.edits[0], { id: gap.id, action: "rewrite", text: "I have used scheduling software at Dogtown." })
}

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
