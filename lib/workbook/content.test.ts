// Run: npx tsx lib/workbook/content.test.ts
//
// The workbook content model, against Ryan's real content file. What these
// pin: the field-key contract (STAR and scenario sub-keys), coach_only never
// surviving the client view, the reserved checklist keys, and the validator
// refusing a file that would render half a workbook.

import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import {
  CHECKLIST_PREFIX, allFieldKeys, anchorError, answerText, applyTemplate, isFilled, isWritableKey,
  lastHomeworkSectionId, progress, quoteText, sectionOfField, stripCoachOnly, unresolvedPlaceholders,
  displayValue, validateAnswerValue, validateContent, wordCount,
  type WorkbookContent,
} from "./content"

let failures = 0
function ok(label: string, cond: boolean) {
  if (!cond) { failures++; console.error(`  FAIL  ${label}`) }
  else console.log(`  ok    ${label}`)
}

const raw = JSON.parse(readFileSync(join(__dirname, "../../docs/workbooks-v1/workbooks-v1/ryan-hecht_skyhawks-le-coordinator.json"), "utf8"))

console.log("validateContent")
const parsed = validateContent(raw)
ok("Ryan's file is valid", parsed.ok)
if (!parsed.ok) { console.error(parsed.errors); process.exit(1) }
const c: WorkbookContent = parsed.content

const clone = () => JSON.parse(JSON.stringify(raw))
{
  const bad = clone(); bad.sections[0].blocks.push({ type: "mystery" })
  const r = validateContent(bad)
  ok("unknown block type is refused", !r.ok && r.errors.some((e) => e.includes("mystery")))
}
{
  const bad = clone(); bad.sections[1].blocks.push({ type: "field", key: "decode.part1", input: "short", label: "dup" })
  const r = validateContent(bad)
  ok("duplicate field key is refused", !r.ok && r.errors.some((e) => e.includes("duplicate field key")))
}
{
  const bad = clone(); bad.summary.blocks[1].field = "hook.nope"
  const r = validateContent(bad)
  ok("summary pointing at a missing field is refused", !r.ok && r.errors.some((e) => e.includes("hook.nope")))
}
{
  const bad = clone(); bad.sections[0].id = "_general"
  ok("reserved section id is refused", !validateContent(bad).ok)
}
{
  const bad = clone(); bad.sections[0].blocks.push({ type: "field", key: "summary.check.9", input: "short", label: "x" })
  ok("a content key inside the checklist namespace is refused", !validateContent(bad).ok)
}

console.log("field keys")
const keys = allFieldKeys(c)
ok("STAR expands to its seven parts", ["story", "s", "t", "a", "r", "reflection", "time"].every((p) => keys.includes(`star.plan.${p}`)))
ok("scenario expands to its five parts", ["calm", "fix", "communicate", "prevent", "before"].every((p) => keys.includes(`scn.anthem.${p}`)))
ok("pick is one key", keys.includes("tmay.longterm_pick"))
ok("keys are unique", new Set(keys).size === keys.length)
ok("7 STAR x 7 + 6 scenarios x 5 are all present", keys.filter((k) => k.startsWith("star.")).length === 49 && keys.filter((k) => k.startsWith("scn.")).length === 30)
ok("sectionOfField finds a STAR part", sectionOfField(c, "star.team.r") === "stories")

console.log("coach_only")
const hasCoachOnly = (x: WorkbookContent) => x.sections.some((s) => s.blocks.some((b) => b.type === "coach_only"))
ok("the source file has a coach_only block", hasCoachOnly(c))
const client = stripCoachOnly(c)
ok("stripped content has none", !hasCoachOnly(client))
ok("stripping keeps every field", allFieldKeys(client).length === keys.length)
ok("stripping does not mutate the original", hasCoachOnly(c))
ok("no coach_only text survives anywhere in the client JSON", !JSON.stringify(client).includes("Hawks Smile Maker"))

console.log("writable keys and values")
ok("a content field is writable", isWritableKey(c, "hook.final"))
ok("checklist 0 is writable", isWritableKey(c, `${CHECKLIST_PREFIX}0`))
ok("checklist past the end is not", !isWritableKey(c, `${CHECKLIST_PREFIX}5`))
ok("an invented key is not", !isWritableKey(c, "hook.nope"))
ok("text accepts a string", validateAnswerValue(c, "hook.final", "grew up on a farm") === null)
ok("text refuses an object", validateAnswerValue(c, "hook.final", { choice: "x", other: "" }) !== null)
const pick = c.sections.flatMap((s) => s.blocks).find((b) => b.type === "pick") as { options: string[] }
ok("pick accepts an option", validateAnswerValue(c, "tmay.longterm_pick", { choice: pick.options[0], other: "" }) === null)
ok("pick accepts other with text", validateAnswerValue(c, "tmay.longterm_pick", { choice: "__other__", other: "running a venue" }) === null)
ok("pick refuses an invented option", validateAnswerValue(c, "tmay.longterm_pick", { choice: "astronaut", other: "" }) !== null)
ok("checklist accepts 1 and empty only", validateAnswerValue(c, `${CHECKLIST_PREFIX}0`, "1") === null && validateAnswerValue(c, `${CHECKLIST_PREFIX}0`, "yes") !== null)

console.log("answers and progress")
ok("blank string is not filled", !isFilled("   "))
ok("pick with other text is filled", isFilled({ choice: "__other__", other: "x" }))
ok("answerText of an other pick is the free text", answerText({ choice: "__other__", other: "running a venue" }) === "running a venue")
const decodeKeys = ["decode.part1", "decode.part2", "decode.part3"]
const p = progress(c, { ...Object.fromEntries(decodeKeys.map((k) => [k, "yes"])), [`${CHECKLIST_PREFIX}0`]: "1" })
ok("a fully answered section is done", p.sectionsDone.has("job-decoded") && p.sectionsDone.size === 1)
ok("checklist ticks never count as progress", p.filled === 3 && p.total === keys.length)

console.log("anchors")
ok("section anchor", anchorError(c, "hook", null) === null)
ok("field in its section", anchorError(c, "hook", "hook.q1") === null)
ok("field in the wrong section", anchorError(c, "tmay", "hook.q1") !== null)
ok("general box has no field", anchorError(c, "_general", null) === null && anchorError(c, "_general", "hook.q1") !== null)
ok("unknown section", anchorError(c, "nope", null) !== null)

// ---------------------------------------------------------------------------
// Session templates (lib/workbook/templates/session-1-foundations.json)
// ---------------------------------------------------------------------------

console.log("templates")
const tRaw = JSON.parse(readFileSync(join(__dirname, "templates/session-1-foundations.json"), "utf8"))
const VALUES = { first_name: "Alex", full_name: "Alex Rivera", coach_first_name: "Peri" }
ok("the template still carries placeholders", unresolvedPlaceholders(tRaw).length > 0)
const filled = applyTemplate(tRaw, VALUES)
ok("nothing is left unfilled", unresolvedPlaceholders(filled).length === 0)
ok("the source file is not mutated", unresolvedPlaceholders(tRaw).length > 0)
ok("client names are filled", filled.client.first_name === "Alex" && filled.client.full_name === "Alex Rivera")
ok("the coach name is filled", filled.coach.first_name === "Peri")
ok("a field prefix is filled", JSON.stringify(filled).includes("Oh yeah, Alex. The one who"))
ok("the summary title is filled", filled.summary.title === "Alex, here's your Session 1 work.")

const tParsed = validateContent(filled)
ok("a filled template validates", tParsed.ok)
if (!tParsed.ok) console.error(tParsed.errors)
const t = (tParsed as { ok: true; content: WorkbookContent }).content
ok("a session workbook has no interview", t.interview === null)
ok("template keys survive validation", t.template === true && t.template_id === "session-1-foundations")
// The homework webhook reports this number, so validation is where a template
// without one is caught, rather than the payload silently saying Session 1.
ok("the session number survives validation", t.session === 1)
ok("a template must declare its session",
  !validateContent({ ...filled, session: undefined }).ok)
ok("a session of zero is refused", !validateContent({ ...filled, session: 0 }).ok)
ok("a fractional session is refused", !validateContent({ ...filled, session: 1.5 }).ok)
ok("a per-client workbook needs no session",
  validateContent({ ...filled, template: undefined, template_id: undefined, session: undefined }).ok)
ok("section modes are read", t.sections.filter((s) => s.mode === "in_session").length === 5 && t.sections.filter((s) => s.mode === "homework").length === 2)
ok("the homework button belongs to the last homework section", lastHomeworkSectionId(t) === "finish")
ok("an interview workbook has no homework section", lastHomeworkSectionId(c) === null)
ok("coach_only blocks carry titles", t.sections.every((s) => s.blocks.filter((b) => b.type === "coach_only").every((b) => !!(b as { title?: string }).title)))
ok("coach guides never reach the client", !JSON.stringify(stripCoachOnly(t)).includes("Coach guide"))
const quote = t.sections.flatMap((s) => s.blocks).find((b) => b.type === "big_quote")!
ok("a big_quote written as body still has text", quoteText(quote as Extract<typeof quote, { type: "big_quote" }>).startsWith("Hi, as you already know"))
ok("the template has 33 fields", allFieldKeys(t).length === 33)

{
  const bad = JSON.parse(JSON.stringify(tRaw)); bad.sections[0].mode = "in session"
  ok("an unknown section mode is refused", !validateContent(applyTemplate(bad, VALUES)).ok)
}
{
  const bad = JSON.parse(JSON.stringify(tRaw)); bad.summary.title = "{frist_name}, here's your work."
  ok("a misspelled placeholder is detected", unresolvedPlaceholders(applyTemplate(bad, VALUES)).includes("{frist_name}"))
}
{
  const bad = JSON.parse(JSON.stringify(tRaw))
  bad.sections[3].blocks = bad.sections[3].blocks.map((b: { type: string }) => (b.type === "big_quote" ? { type: "big_quote" } : b))
  ok("a big_quote with neither text nor body is refused", !validateContent(applyTemplate(bad, VALUES)).ok)
}

// ---------------------------------------------------------------------------
// Starter text (Harry's recruiter-call workbook)
// ---------------------------------------------------------------------------

console.log("starter text")
const hRaw = JSON.parse(readFileSync(join(__dirname, "../../docs/workbooks-v1/workbooks-v1/harry_recruiter-call-lease-coordinator.json"), "utf8"))
const hParsed = validateContent(hRaw)
ok("Harry's workbook is valid", hParsed.ok)
if (!hParsed.ok) console.error(hParsed.errors)
const h = (hParsed as { ok: true; content: WorkbookContent }).content
const starters = h.sections.flatMap((s) => s.blocks)
  .filter((b): b is Extract<typeof b, { type: "field" }> => b.type === "field" && !!b.starter)
ok("five fields carry starter text", starters.length === 5)
ok("the questions starter keeps its seven lines",
  (starters.find((b) => b.key === "q.top3")!.starter!.match(/\n/g) ?? []).length === 6)
ok("an unanswered starter field shows the starter", displayValue(undefined, "seed") === "seed")
ok("a saved answer wins over the starter", displayValue("mine", "seed") === "mine")
ok("clearing the box does not bring the starter back", displayValue("", "seed") === "")
ok("a field with no starter is still empty", displayValue(undefined, undefined) === "")
ok("an untouched starter is never counted as progress", progress(h, {}).filled === 0)
ok("...and never reaches the summary as an answer", answerText(undefined) === "")
{
  const bad = JSON.parse(JSON.stringify(hRaw))
  bad.sections[0].blocks.push({ type: "callout", tone: "peach", body: "x", starter: "nope" })
  ok("starter on a non-field block is refused", !validateContent(bad).ok)
}

console.log("tables and grids (Aiden's Bond Sports Round 2)")
const aRaw = JSON.parse(readFileSync(join(__dirname, "../../app/dashboard/workbooks/__fixtures__/bond-sports-round-2-tables.json"), "utf8"))
const aParsed = validateContent(aRaw)
ok("Aiden's Round 2 workbook is valid", aParsed.ok)
if (!aParsed.ok) console.error(aParsed.errors)
const a = (aParsed as { ok: true; content: WorkbookContent }).content
const aKeys = allFieldKeys(a)
ok("30 answer boxes plus 60 lead cells", aKeys.length === 90)
ok("a lead cell is a writable key", isWritableKey(a, "leads.1.facility") && isWritableKey(a, "leads.10.why-bond"))
ok("row 11 is not", !isWritableKey(a, "leads.11.facility"))
ok("a cell takes text", validateAnswerValue(a, "leads.3.city", "Boca Raton") === null)
ok("a lead cell belongs to Today's Homework", sectionOfField(a, "leads.2.owner-or-gm") === "today-s-homework")
ok("lead cells never count against the progress bar", progress(a, {}).total === 30)
ok("...but a filled cell is still an answer", answerText({ "leads.1.city": "Boca" }["leads.1.city"]) === "Boca")
{
  const bad = JSON.parse(JSON.stringify(aRaw))
  const grid = bad.sections.flatMap((s: any) => s.blocks).find((b: any) => b.type === "grid")
  grid.guide = ["only one"]
  ok("a guide row of the wrong width is refused", !validateContent(bad).ok)
  grid.guide = undefined; grid.rows = 0
  ok("a grid with no rows is refused", !validateContent(bad).ok)
  grid.rows = 10; grid.columns.push({ key: "city", label: "Again" })
  ok("a repeated column key is refused", !validateContent(bad).ok)
}
{
  const bad = JSON.parse(JSON.stringify(aRaw))
  const table = bad.sections.flatMap((s: any) => s.blocks).find((b: any) => b.type === "table" && b.columns)
  table.rows[0] = ["SportsEngine"]
  ok("a table row of the wrong width is refused", !validateContent(bad).ok)
}

// Harry, IT Accel recruiter screen: hints, practice mode, word count, a
// day-of checklist and the print-only answers summary.
//
// LOCAL ONLY. docs/workbooks-v1/ is gitignored (real client content), and this
// file was added after that rule, so it exists only where the workbook was
// built, never in CI. Skipped when absent rather than failing every run.
const iPath = join(__dirname, "../../docs/workbooks-v1/workbooks-v1/harry_itaccel-property-manager.json")
if (!existsSync(iPath)) {
  console.log("  skip  Harry's IT Accel workbook: not on this machine (docs/workbooks-v1 is gitignored)")
} else {
  const iRaw = JSON.parse(readFileSync(iPath, "utf8"))
  const iParsed = validateContent(iRaw)
  ok("Harry's IT Accel workbook is valid", iParsed.ok)
  if (!iParsed.ok) console.error(iParsed.errors)
  {
    const w = (iParsed as { ok: true; content: WorkbookContent }).content
    ok("14 steps, 8 of them questions", w.sections.length === 14 && w.sections.filter((s) => s.id.startsWith("q")).length === 8)
    ok("Q5 has four parts, Q8 four slots", ["situation", "what_i_did", "outcome", "what_i_learned"].every((k) => isWritableKey(w, `q5.${k}`)) && isWritableKey(w, "q8.question_4"))
    ok("the 4th question slot and the checklist stay out of progress", progress(w, {}).total === 6 + 4 + 3)
    ok("a checklist tick is writable", isWritableKey(w, "dayof.1") && isWritableKey(w, "dayof.10") && !isWritableKey(w, "dayof.11"))
    ok("a tick is 1 or empty", validateAnswerValue(w, "dayof.3", "1") === null && validateAnswerValue(w, "dayof.3", "") === null && validateAnswerValue(w, "dayof.3", "yes") !== null)
    const q1 = { "q1.answer": "Hi" }
    ok("Q1 alone marks Q1 done", progress(w, q1).sectionsDone.has("q1") && progress(w, q1).filled === 1)
    ok("the summary lists every answer box", JSON.stringify(w.summary).split('"field"').length - 1 === 6 + 4 + 4)
    ok("practice mode and print are on", w.practice_mode === true && w.summary.print === true)
    const all = JSON.stringify(iRaw)
    ok("no em dashes", !all.includes("—"))
  }
  {
    const bad = JSON.parse(JSON.stringify(iRaw))
    bad.sections[0].blocks.push({ type: "field", key: "x", input: "short", label: "X", suggested: true })
    ok("suggested on a field is refused", !validateContent(bad).ok)
  }
  {
    const bad = JSON.parse(JSON.stringify(iRaw))
    bad.summary.blocks[0].items[0].fields[0].field = "nope"
    ok("an answers row pointing at no field is refused", !validateContent(bad).ok)
  }
  {
    const bad = JSON.parse(JSON.stringify(iRaw))
    bad.sections[11].blocks[0].items = []
    ok("an empty checklist is refused", !validateContent(bad).ok)
  }
}
ok("word count", wordCount("  one two\nthree ") === 3 && wordCount("") === 0 && wordCount(undefined) === 0)

if (failures) { console.error(`\n${failures} failure(s)`); process.exit(1) }
console.log("\nall passed")
