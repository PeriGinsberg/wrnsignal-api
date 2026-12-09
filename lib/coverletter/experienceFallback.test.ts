// npx tsx lib/coverletter/experienceFallback.test.ts
// Synthetic resume and letters only: no client data.

import { parseResumeRoles, rolesIn, isExperienceSentence, experienceFallback, keepRoles, stripNames, bulletSentence } from "./experienceFallback"

let pass = 0
let fail = 0
function eq(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  ok ? pass++ : fail++
  console.log(`${ok ? "✓" : "✗"} ${name}`)
  if (!ok) console.log(`      got  ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`)
}

const RESUME = `State University | Springfield
BACHELOR OF ARTS IN HISTORY | Graduation, May 2027
EXPERIENCE____
EVENT STAFF INTERN | State University Rowing Club | Springfield	Sep 2026 – Present
•	Support race-day operations for athletes, staff, and spectators.
•	Manage merchandise sales and customer transactions.
FRONT DESK ASSOCIATE | Paws Place | Springfield	May 2025 – Aug 2025
•	Coordinated appointments across grooming and boarding services using scheduling software.
•	Answered client calls and emails.
LEADERSHIP____
SWIM TEAM CAPTAIN | Springfield High School | Springfield	2021 – 2023
•	Led warmups and set a positive example at meets.`

const roles = parseResumeRoles(RESUME)
eq("roles with bullets are parsed; education lines are not roles",
  roles.map((r) => [r.title, r.org, r.bullets.length]),
  [["EVENT STAFF INTERN", "State University Rowing Club", 2], ["FRONT DESK ASSOCIATE", "Paws Place", 2], ["SWIM TEAM CAPTAIN", "Springfield High School", 1]])
eq("a role is found by its employer or most of its title",
  [rolesIn("I booked visits at Paws Place.", roles).map((r) => r.org), rolesIn("As swim captain I led warmups.", roles).map((r) => r.org)],
  [["Paws Place"], ["Springfield High School"]])
eq("the bullet sentence keeps the resume's words",
  bulletSentence(roles[1], roles[1].bullets[0]),
  "At Paws Place, I coordinated appointments across grooming and boarding services using scheduling software.")

const never = () => false
eq("no base: the closest resume bullet",
  experienceFallback("At Paws Place I handled complex scheduling logistics for appointments.", { oldNames: [], roles, fails: never }),
  { text: "At Paws Place, I coordinated appointments across grooming and boarding services using scheduling software.", source: "resume bullet" })
eq("base: her own base sentence, old company's name cut",
  experienceFallback("At Paws Place I handled scheduling logistics.", {
    origin: "I booked appointments at Paws Place every day, skills I would bring to the Hawks.",
    base: "Dear Hawks,\n\nI booked appointments at Paws Place every day, skills I would bring to the Hawks.",
    oldNames: ["Hawks"], roles, fails: never,
  }),
  { text: "I booked appointments at Paws Place every day, skills I would bring.", source: "base sentence" })
eq("base sentence that fails falls to the resume bullet",
  experienceFallback("At Paws Place I handled scheduling logistics for appointments.", {
    origin: "While I have not used CRM tools, I booked appointments at Paws Place.",
    base: "x", oldNames: [], roles, fails: (s) => /CRM/.test(s),
  })?.source,
  "resume bullet")
eq("nothing passes: no fallback, the sentence goes",
  experienceFallback("At Paws Place I handled scheduling logistics.", { oldNames: [], roles, fails: () => true }),
  null)
eq("a cut that leaves a dangling word is not clean",
  stripNames("I used software like those used by the Hawks, every day.", ["Hawks"]), "")

{
  const first = "I study history.\n\nI booked appointments at Paws Place.\n\nI want a career in sport."
  const now = "I study history.\n\nI support race-day operations at the Rowing Club.\n\nI want a career in sport."
  const r = keepRoles(first, now, { oldNames: [], roles, fails: never })
  eq("a role the first draft had comes back, before the close",
    r.letter,
    "I study history.\n\nI support race-day operations at the Rowing Club. At Paws Place, I coordinated appointments across grooming and boarding services using scheduling software.\n\nI want a career in sport.")
}

eq("a failing sentence that names no resume role gets no bullet",
  experienceFallback("This experience taught me to organize schedules and appointments for camp logistics.", { oldNames: [], roles, fails: never }),
  null)
eq("experience sentences: a role named, or a start on her background; not a goal sentence",
  [
    isExperienceSentence("These roles required clear communication.", roles),
    isExperienceSentence("Beyond operations, my experience leading the swim team built my confidence.", roles),
    isExperienceSentence("I booked visits at Paws Place.", roles),
    isExperienceSentence("Being part of this internship will help me gain valuable industry insights.", roles),
  ],
  [true, true, true, false])

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
