// Graduation windows (DEF-051). Fixtures are real lines from the prod corpus.
// Run: npx tsx app/api/jobfit/gradWindow.test.ts

import { gradFit, parseGradWindow, postingTargetsStudents } from "./gradWindow"

let pass = 0
let fail = 0
function ok(label: string, cond: boolean, detail = "") {
  if (cond) { pass++; console.log(`  ok    ${label}`) }
  else { fail++; console.error(`  FAIL  ${label}${detail ? `  (${detail})` : ""}`) }
}
function win(text: string, from: string | null, to: string | null, excluded: number[] = []) {
  const w = parseGradWindow(text)
  const got = w ? `${w.from}..${w.to} x[${w.excludedYears.join(",")}]` : "null"
  const want = `${from}..${to} x[${excluded.join(",")}]`
  ok(text.slice(0, 80), got === want, `got ${got}, want ${want}`)
}
function none(text: string) {
  const w = parseGradWindow(text)
  ok(`no window: ${text.slice(0, 70)}`, w === null, JSON.stringify(w))
}

console.log("ranges")
win("Associate positions are for candidates with an expected graduation date between December 2026 and July 2027.", "2026-12", "2027-07")
win("- Expected graduation date between December 2026 and August 2027", "2026-12", "2027-08")
win("- Must be in your Junior academic year graduating in December 2026 or Spring 2027", "2026-12", "2027-05")
win("Candidates must be on track to graduate in May 2026 or have graduated in December of 2025", "2025-12", "2026-05")
win("Undergraduate Degree (Must still be enrolled in an accredited undergraduate or graduate degree program through Fall 2026 and graduate by Summer 2027)", "2026-09", "2027-08")
win("actively pursuing a BS or MS in these fields, with an expected graduation date in 2026 or 2027", "2026-01", "2027-12")
win("Eligibility: Current seniors and recent graduates (classes of 2023-2026 only)", "2023-01", "2026-12")

console.log("single dates")
win("- Current enrollment at a US university with an expected graduation date of June 2026", "2026-01", "2026-12")
win("Finance, with a strong academic record and an anticipated graduation date of May 2027", "2027-01", "2027-12")
win("Class of 2027 candidates only.", "2027-01", "2027-12")
win("You must graduate by Summer 2027.", null, "2027-08")

console.log("open-ended (DEF-075)")
win("Must be currently enrolled in a degree program graduating December 2027 or later The internship program is 10-12 weeks", "2027-12", null)
win("Expected graduation date of 2028 or after", "2028-01", null)
win("Expected graduation date of May 2028 and beyond", "2028-05", null)
win("Graduation date no earlier than December 2027", "2027-12", null)
win("Graduating December 2027 or later; the internship runs June 2027 to August 2027", "2027-12", null)
win("Expected graduation in May 2027 or earlier", null, "2027-05")
{
  const w = parseGradWindow("graduating December 2027 or later")
  ok("May 2029 inside 'or later'", gradFit(w, "2029-05", 2029).kind === "inside")
  ok("Dec 2027 inside 'or later'", gradFit(w, "2027-12", 2027).kind === "inside")
  const early = gradFit(w, "2026-12", 2026)
  ok("Dec 2026 outside 'or later' by 12", early.kind === "outside" && early.months === 12, JSON.stringify(early))
}

console.log("relative")
win("We are seeking undergraduates who will have graduated within 12 months of the program starting on 09/2026", "2025-09", "2026-09")

console.log("exclusion")
win("- Rising Juniors or Seniors (Please do not apply if you are graduating in 2026)", null, null, [2026])

console.log("not a window")
none("- Bachelor's Degree in Engineering (May 2026 Graduates are eligible to apply)")
none("pursuing an undergraduate degree with an expected graduation date between the winter of the current academic year and the summer of the following academic year")
none("Currently a rising senior pursuing, or recently graduated with, a Bachelor's degree in Marketing")
none("This job will remain open until September 14, 2026, and resumes will be reviewed during the fall recruiting cycle.")
none("Graduating with a BS or higher in STEM fields; available to start full-time in 2026")

console.log("student-targeted")
ok("rising senior, no date", postingTargetsStudents("Current undergraduate rising senior or graduate student", null))
ok("winter/summer wording, no date", postingTargetsStudents("with an expected graduation date between the winter of the current academic year and the summer of the following academic year", null))
ok("plain experienced posting is not", !postingTargetsStudents("Bachelor's degree required. 5+ years of experience in FP&A.", null))

console.log("fit")
const brg = parseGradWindow("for candidates with an expected graduation date between December 2026 and July 2027")
ok("May 2027 inside BRG", gradFit(brg, "2027-05", 2027).kind === "inside")
ok("Dec 2026 inside BRG", gradFit(brg, "2026-12", 2026).kind === "inside")
const late = gradFit(brg, "2027-12", 2027)
ok("Dec 2027 outside BRG by 5", late.kind === "outside" && late.months === 5, JSON.stringify(late))
ok("year only 2027 overlaps BRG", gradFit(brg, null, 2027).kind === "inside")
const early = gradFit(brg, null, 2025)
ok("year only 2025 outside BRG by 12", early.kind === "outside" && early.months === 12, JSON.stringify(early))
const excl = parseGradWindow("Rising Juniors or Seniors (Please do not apply if you are graduating in 2026)")
ok("2026 grad excluded", gradFit(excl, "2026-05", 2026).kind === "excluded")
ok("2027 grad not excluded", gradFit(excl, "2027-05", 2027).kind === "unknown")
ok("no window -> unknown", gradFit(null, "2027-05", 2027).kind === "unknown")

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
