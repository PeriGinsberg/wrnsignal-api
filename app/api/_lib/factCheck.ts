import { splitSentences } from "../../../lib/text/sentences"
// app/api/_lib/factCheck.ts
//
// One deterministic check shared by the Why bullets, Positioning and the
// cover letter: generated text may not state a number, license, tool or
// result the candidate's resume or intake does not contain.
//
// Why it exists (dev audit, 2026-12-07): a Why action told the candidate to
// add "ensuring 100% reconciliation accuracy" to the resume, and the cover
// letter then wrote "with 100% accuracy"; a cover_letter_strategy.address_gap
// said "you are newly licensed" for a candidate whose risk bullet said they
// hold no license, and the letter repeated it. Neither claim was in the resume.
//
// What counts:
//   - number: any figure ("100%", "$80K", "60-member", "zero errors"). Allowed
//     when the same value appears in the sources. `allowJobNumbers` also lets
//     through figures quoted from the posting (the job's own facts: "first 120
//     days"), for text that describes the job rather than the candidate.
//   - license / tool: a named credential or tool, or the bare claim
//     "licensed" / "certified". Allowed when the resume or intake names it, or
//     when the sentence says the candidate lacks it, will get it, or the job
//     asks for it ("not yet licensed", "obtain my Series 7", "requires CFA").
//     The posting is never a source for these: it always names them.

export type ClaimKind = "number" | "license" | "tool" | "status" | "relabel" | "carryover" | "degree"

export interface ClaimViolation {
  kind: ClaimKind
  /** The claim as written in the generated text. */
  claim: string
  /** The sentence it sits in, for logs and retry prompts. */
  sentence: string
}

export interface FactSources {
  /** Resume and intake text. */
  profile: string
  /** The posting. Used only when allowJobNumbers is true. */
  job?: string
  allowJobNumbers?: boolean
}

// ── numbers ──────────────────────────────────────────────────────────────────

const NUMBER = /\$?\d[\d,]*(?:\.\d+)?\s*(?:%|percent\b|k\b|mm?\b|bn?\b|million\b|billion\b|thousand\b)?/gi
// Number words that state a result. Ordinary counting words ("two
// internships") are left alone: they paraphrase a resume, they rarely invent.
const RESULT_WORDS = /\b(zero|doubled|tripled|quadrupled|halved)\b/gi

function numberValues(text: string): Set<string> {
  const out = new Set<string>()
  for (const m of text.matchAll(NUMBER)) {
    const raw = m[0].toLowerCase()
    const digits = raw.replace(/[^\d.]/g, "").replace(/\.$/, "")
    if (!digits) continue
    const n = Number(digits)
    if (!Number.isFinite(n)) continue
    const unit = raw.replace(/[\d$,.\s]/g, "")
    let mult = 1
    if (unit === "k" || unit === "thousand") mult = 1e3
    else if (unit === "m" || unit === "mm" || unit === "million") mult = 1e6
    else if (unit === "b" || unit === "bn" || unit === "billion") mult = 1e9
    out.add(String(Math.round(n * mult * 100) / 100))
  }
  for (const m of text.matchAll(RESULT_WORDS)) out.add(m[1].toLowerCase())
  return out
}

// ── licenses and tools ───────────────────────────────────────────────────────

const LICENSES: Array<[string, RegExp]> = [
  ["Series license", /\bseries\s*\d{1,2}\b/i],
  ["SIE", /\bSIE\b/],
  ["CFA", /\bCFA\b/],
  ["CFP", /\bCFP\b/],
  ["CPA", /\bCPA\b/],
  ["CAIA", /\bCAIA\b/],
  ["FRM", /\bFRM\b/],
  ["PMP", /\bPMP\b/],
  ["CMA", /\bCMA\b/],
  ["SHRM", /\bSHRM(?:-CP|-SCP)?\b/],
  ["PE license", /\bP\.?E\.? licen[cs]e\b/i],
  ["RN", /\bRN\b/],
  ["bar admission", /\bbar admission\b|\badmitted to the bar\b/i],
  ["licensed", /\blicensed\b/i],
  ["certified", /\bcertified\b/i],
]

const TOOLS = [
  "excel", "powerpoint", "outlook", "google sheets", "google analytics", "google ads", "meta ads",
  "sql", "python", "tableau", "power bi", "looker", "sas", "stata", "spss", "matlab", "vba", "alteryx",
  "salesforce", "hubspot", "microsoft dynamics", "pipedrive", "zoho", "crm",
  "bloomberg", "capital iq", "capiq", "factset", "pitchbook", "refinitiv", "morningstar",
  "moneyguidepro", "moneyguide", "emoney", "orion", "addepar", "black diamond", "wealthbench", "schwab advisor center",
  "quickbooks", "netsuite", "sap", "oracle", "adp",
  "jira", "asana", "trello", "monday.com", "figma", "canva", "photoshop", "illustrator", "indesign",
  "adobe creative suite", "autocad", "arcgis", "solidworks",
  "javascript", "typescript", "java", "c\\+\\+", "aws", "azure", "gcp", "snowflake", "dbt", "airflow",
]
const TOOL_RES: Array<[string, RegExp]> = TOOLS.map((t) => [
  t.replace(/\\/g, ""),
  new RegExp(`(?<![\\w.])${t}(?![\\w])`, "i"),
])

// Words before a term that mean the candidate does NOT claim it: they lack
// it, will get it, or the job asks for it.
const NOT_A_CLAIM =
  /\b(no|not|never|without|lacks?|lacking|absent|missing|gap|haven'?t|hasn'?t|don'?t|doesn'?t|isn'?t|unfamiliar|new to|learn|learning|obtain|obtaining|pursue|pursuing|earn|earning|get|getting|toward|towards|plan|planning|commit|committed|upskill|study|studying|prepare|preparing|sit for|eligible|requires?|required|requirement|asks?|lists?|seeks?|expects?|needs?|wants?|prefers?)\b/i

// Abbreviation-safe: never splits at "B.S." or "Ph.D." (lib/text/sentences.ts).
function sentences(text: string): string[] {
  return splitSentences(text)
}

function isClaimed(sentence: string, at: number): boolean {
  // The 10 words before the term, within the same sentence.
  const before = sentence.slice(0, at).split(/\s+/).slice(-10).join(" ")
  return !NOT_A_CLAIM.test(before)
}

// ── main ─────────────────────────────────────────────────────────────────────

export function findUnsupportedClaims(text: string, src: FactSources): ClaimViolation[] {
  const body = String(text || "")
  if (!body.trim()) return []
  const profile = String(src.profile || "")
  const allowedNumbers = numberValues(profile)
  if (src.allowJobNumbers && src.job) for (const v of numberValues(src.job)) allowedNumbers.add(v)

  const out: ClaimViolation[] = []
  const seen = new Set<string>()
  const add = (v: ClaimViolation) => {
    const key = v.kind + "|" + v.claim.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    out.push(v)
  }

  for (const s of sentences(body)) {
    // Numbers. A credential's number ("Series 7") is judged as a license.
    const sNoSeries = s.replace(/\bseries\s*\d{1,2}\b/gi, "series")
    for (const m of sNoSeries.matchAll(NUMBER)) {
      const vals = numberValues(m[0])
      for (const v of vals) if (!allowedNumbers.has(v)) add({ kind: "number", claim: m[0].trim(), sentence: s })
    }
    for (const m of s.matchAll(RESULT_WORDS)) {
      if (!allowedNumbers.has(m[1].toLowerCase())) add({ kind: "number", claim: m[0], sentence: s })
    }
    // Licenses.
    for (const [, re] of LICENSES) {
      const m = re.exec(s)
      if (!m) continue
      if (re.test(profile)) continue
      if (!isClaimed(s, m.index)) continue
      add({ kind: "license", claim: m[0], sentence: s })
    }
    // Tools.
    for (const [, re] of TOOL_RES) {
      const m = re.exec(s)
      if (!m) continue
      if (re.test(profile)) continue
      if (!isClaimed(s, m.index)) continue
      add({ kind: "tool", claim: m[0], sentence: s })
    }
    // A result moved to other work.
    for (const v of findMovedResults(s, profile)) add(v)
  }
  // A completed degree called underway or in progress.
  for (const v of findDegreeStatusClaims(body, profile)) add(v)
  return out
}

// ── degree status follows the resume's dates ─────────────────────────────────
//
// "a Master of Arts in Business Leadership & Communications underway" for a
// master's the resume dates 05/2026, with today in December 2026 (Warren
// Wilson letter, dev 2026-12-09). A degree whose end date is past is
// completed: never underway, in progress or being pursued.

// Words match in any case; abbreviations only as written ("BA", not "ba").
const DEGREE_WORDS: Array<{ type: string; words: RegExp; abbr: RegExp }> = [
  { type: "bachelor's", words: /\bbachelor(?:['’]?s)?\b|\bundergraduate degree\b/gi, abbr: /\b(?:B\.\s?[AS]\.|B\.Sc\.|BBA|BSBA|BSc|BA|BS)(?=[\s,.;)]|$)/g },
  { type: "master's", words: /\bmaster(?:['’]?s)?\b(?! of ceremonies)|\bgraduate degree\b/gi, abbr: /\b(?:M\.\s?[AS]\.|MBA|M\.Ed\.|MSc|MPA|MPH|MA|MS)(?=[\s,.;)]|$)/g },
  { type: "doctorate", words: /\bdoctora(?:te|l)\b/gi, abbr: /\b(?:Ph\.?\s?D\.?|J\.D\.|Ed\.D\.)/g },
]
function degreeTypesIn(text: string): Array<{ type: string; index: number; text: string }> {
  const out: Array<{ type: string; index: number; text: string }> = []
  for (const { type, words, abbr } of DEGREE_WORDS) {
    for (const r of [words, abbr]) for (const m of text.matchAll(r)) out.push({ type, index: m.index ?? 0, text: m[0] })
  }
  return out
}

const MONTHS_DS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
/** Month index (year*12+month) of every date on a line: "May 2026", "05/2026", "2026". */
function lineDates(line: string): number[] {
  const out: number[] = []
  for (const m of line.matchAll(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+((?:19|20)\d{2})\b/gi)) out.push(Number(m[2]) * 12 + MONTHS_DS.indexOf(m[1].toLowerCase().slice(0, 3)))
  for (const m of line.matchAll(/\b(0?[1-9]|1[0-2])\s*[/.-]\s*((?:19|20)\d{2})\b/g)) out.push(Number(m[2]) * 12 + Number(m[1]) - 1)
  if (!out.length) for (const m of line.matchAll(/\b((?:19|20)\d{2})\b/g)) out.push(Number(m[1]) * 12 + 4)
  return out
}

export interface ResumeDegree { type: string; line: string; endMonth: number; completed: boolean }

/** Degrees the resume dates, completed when the latest date on the line is before this month. */
export function resumeDegrees(profile: string, today = new Date()): ResumeDegree[] {
  const now = today.getFullYear() * 12 + today.getMonth()
  const out: ResumeDegree[] = []
  const lines = String(profile || "").split(/\r?\n/)
  lines.forEach((line, i) => {
    const types = [...new Set(degreeTypesIn(line).map((d) => d.type))]
    if (!types.length) return
    // The date may sit on the next line ("Master of Arts, ...\n05/2026").
    let dates = lineDates(line)
    if (!dates.length && lines[i + 1] && !degreeTypesIn(lines[i + 1]).length) dates = lineDates(lines[i + 1])
    if (!dates.length) return
    const endMonth = Math.max(...dates)
    for (const type of types) out.push({ type, line: line.trim(), endMonth, completed: endMonth < now })
  })
  return out
}

/** "Master's (completed 05/2026)" lines for a prompt; empty when the resume dates no degree. */
export function degreeStatusBlock(profile: string, today = new Date()): string {
  const ds = resumeDegrees(profile, today)
  if (!ds.length) return ""
  const when = (m: number) => `${String((m % 12) + 1).padStart(2, "0")}/${Math.floor(m / 12)}`
  return (
    "DEGREES (from the resume's dates; a degree whose end date is past is completed):\n" +
    [...new Map(ds.map((d) => [`${d.line}|${d.type}`, d])).values()].filter((d, i, a) => a.findIndex((x) => x.line === d.line) === i).map((d) => `- ${d.line.slice(0, 120)}: ${d.completed ? `completed ${when(d.endMonth)}` : `in progress, ends ${when(d.endMonth)}`}`).join("\n") +
    "\nNever call a completed degree underway, in progress, ongoing, being pursued, expected, or something the candidate is working toward or will finish."
  )
}

// Before the degree: "pursuing a Master of Arts", "will complete my MBA".
const IN_PROGRESS_BEFORE =
  /\b(?:currently\s+|now\s+|still\s+)?(?:pursuing|completing|finishing|earning|working toward(?:s)?|studying for|will (?:graduate|complete|finish|earn)|on track to (?:graduate|complete|finish|earn)|expected to (?:graduate|complete|finish|earn))\b/gi
// After it: "a Master's ... underway", "MBA candidate", "MBA expected May 2026".
const IN_PROGRESS_AFTER =
  /\b(?:underway|under way|in progress|ongoing|candidate|(?:expected|anticipated)\s+(?:in\s+)?(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+)?(?:19|20)\d{2})\b/gi
const NOT_A_DEGREE_GAP = /[.;:!?]|\b(?:role|position|job|internship|opportunity|career|work)\b/i

interface DegreeHit { sentence: string; phrase: string; at: number; claim: string }

function degreeStatusHits(text: string, profile: string, today: Date): DegreeHit[] {
  const degrees = resumeDegrees(profile, today)
  if (!degrees.length) return []
  // A type counts as completed only when every dated degree of that type is.
  const completed = (type: string) => {
    const of = degrees.filter((d) => d.type === type)
    return of.length > 0 && of.every((d) => d.completed)
  }
  const out: DegreeHit[] = []
  for (const s of sentences(String(text || ""))) {
    const mentions = degreeTypesIn(s)
    if (!mentions.length) continue
    for (const p of s.matchAll(IN_PROGRESS_BEFORE)) {
      const end = (p.index ?? 0) + p[0].length
      const d = mentions.filter((m) => m.index >= end && m.index - end <= 45 && !NOT_A_DEGREE_GAP.test(s.slice(end, m.index))).sort((a, b) => a.index - b.index)[0]
      if (d && completed(d.type)) out.push({ sentence: s, phrase: p[0], at: p.index ?? 0, claim: `${p[0].trim()} ${d.text}` })
    }
    for (const p of s.matchAll(IN_PROGRESS_AFTER)) {
      const at = p.index ?? 0
      const max = /^candidate/i.test(p[0]) ? 3 : 70
      const d = mentions
        .filter((m) => m.index + m.text.length <= at && at - (m.index + m.text.length) <= max && !/[.;!?]/.test(s.slice(m.index + m.text.length, at)))
        .sort((a, b) => b.index - a.index)[0]
      if (d && completed(d.type)) out.push({ sentence: s, phrase: p[0], at, claim: `${d.text} ${p[0].trim()}` })
    }
  }
  return out
}

/** In-progress wording put on a degree the resume shows completed. */
export function findDegreeStatusClaims(text: string, profile: string, today = new Date()): ClaimViolation[] {
  return degreeStatusHits(text, profile, today).map((h) => ({ kind: "degree", claim: h.claim, sentence: h.sentence }))
}

const PAST: Record<string, string> = { graduate: "graduated", complete: "completed", finish: "finished", earn: "earned" }

/** Rewrites only the flagged wording: "underway" goes, "I am pursuing" -> "I earned", "pursuing" -> "having earned". */
export function fixDegreeStatus(text: string, profile: string, today = new Date()): string {
  let out = String(text || "")
  const bySentence = new Map<string, DegreeHit[]>()
  for (const h of degreeStatusHits(out, profile, today)) bySentence.set(h.sentence, [...(bySentence.get(h.sentence) ?? []), h])
  for (const [sentence, hits] of bySentence) {
    let s = sentence
    // Right to left, so earlier positions stay valid.
    for (const h of hits.sort((a, b) => b.at - a.at)) {
      const w = h.phrase
      let rep: string
      let from = h.at
      if (/^(?:underway|under way|in progress|ongoing)$/i.test(w) && /\b(?:is|was|remains|are)\s+$/i.test(s.slice(0, from))) rep = "complete"
      else if (/^(?:underway|under way|in progress|ongoing)$/i.test(w)) {
        rep = ""
        // Take the space or comma in front with it.
        while (from > 0 && /[\s,]/.test(s[from - 1])) from--
      } else if (/^candidate$/i.test(w)) rep = "graduate"
      else if (/^(?:expected|anticipated)/i.test(w)) rep = w.replace(/^(?:expected|anticipated)\s+(?:in\s+)?/i, "completed ")
      else if (/will|on track to|expected to/i.test(w)) rep = w.replace(/^.*?\b(graduate|complete|finish|earn)$/i, (_, v: string) => PAST[v.toLowerCase()])
      else {
        const iAm = s.slice(0, from).match(/\b(?:I am|I['’]m)\s+$/)
        if (iAm) { from -= iAm[0].length; rep = "I earned" } else rep = "having earned"
      }
      s = s.slice(0, from) + rep + s.slice(h.at + w.length)
    }
    out = out.replace(sentence, s.replace(/\s{2,}/g, " "))
  }
  return out
}

// ── results stay with their work ─────────────────────────────────────────────
//
// The resume says "Produced 20+ feature stories, developed social media
// content to increase fan engagement": the engagement came from the social
// media content. The letter and Positioning both wrote "produced feature
// stories and game recaps to increase fan engagement" (Warren Wilson, preview
// 2026-12-09). A result the resume states is flagged when the work in front
// of it shares nothing with the work the resume puts in front of it.

const RESULT =
  /\b(?:to\s+)?(?:increas\w*|boost\w*|driv(?:e|es|ing)|drove|grow(?:s|ing)?|grew|improv\w*|expand\w*|enhanc\w*|rais(?:e|es|ed|ing)|strengthen\w*|maximiz\w*|elevat\w*)\s+((?:[\w'’-]+\s+){0,3}?[\w'’-]+?)(?=\s+(?:for|across|through|by|at|in|among|with|while|and|to|on|of)\b|\s*[,.;:)]|\s*$)/gi

function resultStems(t: string): string[] {
  return (t.toLowerCase().match(/[a-z]{3,}/g) ?? []).filter((w) => !RELABEL_STOP.has(w)).map(stem)
}

// The work just before a result: the clause after the last comma or
// semicolon, or the clause before it when the result opens its own clause
// ("..., increasing fan engagement").
function workBefore(text: string, at: number): string {
  const parts = text.slice(0, at).split(/[,;]/)
  let w = parts.pop() ?? ""
  if (!/[a-z]{3,}/i.test(w)) w = parts.pop() ?? ""
  return w
}

// About the candidate: "I", "my", "you", "your", or a resume bullet that opens
// on a past-tense verb ("Produced 20+ feature stories..."). A sentence about
// the job ("Warren Wilson needs someone to produce feature stories that drive
// fan engagement", a Why connection) is not judged.
const ABOUT_CANDIDATE_RESULT = /\b(?:I|my|me|you|your)\b|^\s*[A-Z][a-z]+ed\b/

export function findMovedResults(sentence: string, profile: string): ClaimViolation[] {
  if (!ABOUT_CANDIDATE_RESULT.test(sentence)) return []
  const lines = String(profile || "").split(/\n|•/)
  const out: ClaimViolation[] = []
  for (const m of sentence.matchAll(RESULT)) {
    const object = resultStems(m[1])
    if (!object.length) continue
    // The work the resume ties this same result to, on each line stating it.
    const anchors: string[][] = []
    for (const line of lines) {
      for (const r of line.matchAll(RESULT)) {
        const ro = resultStems(r[1])
        if (!object.every((o) => ro.includes(o))) continue
        // Its work, without the leading verb ("developed social media content").
        const work = resultStems(workBefore(line, r.index ?? 0)).slice(1)
        if (work.length) anchors.push(work)
      }
    }
    if (!anchors.length) continue
    const mine = new Set(resultStems(workBefore(sentence, m.index ?? 0)))
    if (!anchors.some((a) => a.some((w) => mine.has(w)))) {
      out.push({ kind: "relabel", claim: m[0].trim(), sentence })
    }
  }
  return out
}

// ── a rewrite keeps what the Why advice wants ────────────────────────────────
//
// Positioning rewrote "Produced 20+ feature stories, developed social media
// content to increase fan engagement" without "social media content", while
// Why #2 told the client to add a social media bullet (Warren Wilson, preview
// 2026-12-09). A rewrite may not drop content words the Why advice names:
// two or more dropped words that the advice uses is a violation.

const ADVICE_STOP = new Set([
  "bullet", "bullets", "resume", "section", "role", "roles", "add", "adding", "reword", "rewrite", "retitle",
  "lead", "leading", "emphasize", "highlight", "show", "shows", "quantify", "quantifies", "mention",
  "include", "list", "listing", "sentence", "experience", "your", "you", "this", "that", "with", "from",
  "hiring", "manager", "managers", "posting", "job", "employer", "sees", "see", "work",
])

/** Words `before` has, `after` lacks, and the advice names. Empty when fewer than two. */
export function droppedAdvisedContent(before: string, after: string, advice: string[]): string[] {
  const keep = (w: string) => !RELABEL_STOP.has(w) && !ADVICE_STOP.has(w)
  const adviceStems = new Set(advice.flatMap((a) => (a.toLowerCase().match(/[a-z]{4,}/g) ?? []).filter(keep).map(stem)))
  const afterStems = new Set((after.toLowerCase().match(/[a-z]{4,}/g) ?? []).map(stem))
  const dropped = [...new Set((before.match(/[A-Za-z]{4,}/g) ?? []).filter((w) => keep(w.toLowerCase())))]
    .filter((w) => !afterStems.has(stem(w)) && adviceStems.has(stem(w)))
  return dropped.length >= 2 ? dropped : []
}

// ── advice never claims what a Risk says is missing ──────────────────────────
//
// Why #5 told the client to "emphasize media accommodations, press kit
// preparation, and game operations support" while Risk #2 said the profile
// lacks game operations and press accommodations (Warren Wilson, preview
// 2026-12-09). Flagged: a word, or a pair of adjacent words, that the risk
// text uses and the resume and intake never do.

const RISK_STOP = new Set(["profile", "detail", "details", "requires", "require", "required", "requirement", "including", "does", "shows", "listed", "lists", "mentions", "mention", "absence", "absent", "missing", "unclear", "lack", "lacks", "limited", "proficiency", "experience", "direct", "directly", "explicitly", "demonstrate", "preferred", "role", "this", "your", "posting"])

function adviceTokens(text: string): string[] {
  return (String(text || "").toLowerCase().match(/[a-z]{3,}/g) ?? []).filter(
    (w) => !RELABEL_STOP.has(w) && !ADVICE_STOP.has(w) && !RISK_STOP.has(w),
  )
}
function rawPairs(text: string): Set<string> {
  const toks = String(text || "").toLowerCase().match(/[a-z]{3,}/g) ?? []
  const out = new Set<string>()
  for (let i = 0; i + 1 < toks.length; i++) out.add(`${stem(toks[i])} ${stem(toks[i + 1])}`)
  return out
}

// What a risk says is missing: the words after "does not detail", "lacks",
// "does not mention"... in its gap or evidence text. "Your profile does not
// detail directing staff, running the press box, or coordinating real-time
// game operations" gives "directing staff, running the press box, or
// coordinating real-time game operations". The rest of a risk (the job's
// requirement, what the candidate does have) is not a lack.
const LACK =
  /\b(?:does not|doesn['’]t|do not|don['’]t|did not|has not|have not|hasn['’]t|haven['’]t)\s+(?:yet\s+)?(?:detail|mention|show|include|list|demonstrate|reference|indicate|cite|name|describe|reflect)\w*(?:\s+([^.;]+))?|\b(?:lacks?|lacking|missing|without|no (?:demonstrated\s+)?(?:evidence|mention|record|sign|experience) (?:of|with|in))\s+([^.;]+)/gi

// "does not show this work explicitly", "which your profile does not yet
// demonstrate": the missing thing is named before the verb, so the sentence
// up to the verb counts instead. The keyword always counts: it names the gap.
const PRONOUN_LACK = /^(?:(?:this|that|it|these|those|them|such)\b.*|\w+ly)?$/i

export function riskLackText(risk: { keyword?: unknown; gap?: unknown; adjacent_evidence?: unknown }): string {
  const out: string[] = typeof risk?.keyword === "string" ? [risk.keyword] : []
  for (const field of [risk?.gap, risk?.adjacent_evidence]) {
    if (typeof field !== "string") continue
    for (const sentence of splitSentences(field).flatMap((s) => s.split(/(?<=;)\s+/))) {
      for (const m of sentence.matchAll(LACK)) {
        const what = (m[1] ?? m[2] ?? "").trim()
        out.push(PRONOUN_LACK.test(what) ? sentence.slice(0, m.index) : what)
      }
    }
  }
  return out.filter(Boolean).join("\n")
}

/** Advice words or word pairs from what a risk says is missing, that the resume and intake never use. */
export function findRiskClaims(text: string, risks: string[], profile: string): ClaimViolation[] {
  const riskText = risks.join("\n")
  if (!String(text || "").trim() || !riskText.trim()) return []
  const riskStems = new Set(adviceTokens(riskText).map(stem))
  const profileStems = new Set((String(profile || "").toLowerCase().match(/[a-z]{3,}/g) ?? []).map(stem))
  const riskPairs = rawPairs(riskText)
  const profilePairs = rawPairs(profile)
  const out: ClaimViolation[] = []
  const seen = new Set<string>()
  const toks = String(text).match(/[A-Za-z]{3,}/g) ?? []
  const keep = (w: string) => !RELABEL_STOP.has(w.toLowerCase()) && !ADVICE_STOP.has(w.toLowerCase()) && !RISK_STOP.has(w.toLowerCase())
  for (let i = 0; i < toks.length; i++) {
    const w = toks[i]
    if (!keep(w)) continue
    const s = stem(w)
    if (w.length >= 5 && riskStems.has(s) && !profileStems.has(s) && !seen.has(s)) {
      seen.add(s)
      out.push({ kind: "relabel", claim: w, sentence: text })
    }
    const n = toks[i + 1]
    if (n && n.length >= 4 && w.length >= 4 && keep(n)) {
      const pair = `${s} ${stem(n)}`
      if (riskPairs.has(pair) && !profilePairs.has(pair) && !seen.has(pair)) {
        seen.add(pair)
        out.push({ kind: "relabel", claim: `${w} ${n}`, sentence: text })
      }
    }
  }
  return out
}

// ── relabels ─────────────────────────────────────────────────────────────────
//
// A resume rewrite that takes the posting's words for an activity the resume
// never describes: "reconciled position and cash activity" rewritten as
// "verified daily cashiering", "processed investment subscriptions" as
// "coordinated client onboarding and account opening" (dev audit rerun,
// 2026-12-07). Flagged: a content word that the posting uses and the resume
// and intake never use. Words in neither (plain paraphrase) pass.

const RELABEL_STOP = new Set([
  "about", "across", "also", "within", "while", "their", "these", "those", "this", "that", "with", "from",
  "into", "your", "have", "more", "most", "other", "such", "than", "them", "they", "were", "will", "when",
  "where", "which", "what", "work", "team", "teams", "role", "skills", "strong", "ability", "including",
  // Generic process words: paraphrase, not a different activity.
  "workflow", "workflows", "process", "processes", "support", "supporting", "ensure", "ensuring",
  "accurate", "detail", "detailed", "timely", "experience", "experienced",
  // Ordinary English. Without these, words like "both", "directly",
  // "becomes", "seeking" read as relabels because the posting happens to use
  // them and the resume does not (dev rerun 2026-12-07).
  ...`able above after again against already always among another anyone around because become becomes
  becoming been before being below best better between both bring brings came cannot come comes could
  daily day days does doing done down during each early either else enough even every exact exactly first
  following four full fully further gain gained gives given going good great having help helps here
  high highly however just keep known large last least less like likely look looking made make makes
  making many matter means might much must need needs never next nothing often only open order own
  part past place plus point possible quickly rather ready real really right same seek seeking seeks
  several should show shown simply since some something soon still take takes taking then there
  thing things though three today together toward towards under unique until upon used
  using very want ways well whether whole whose wide without word words would year years yourself
  directly clearly closely mainly mostly truly fluency immediate immediately signal signals
  mirror mirrors match matches matching reflect reflects specific specifically language phrase terms
  context translate translates relevant relevance focus focused existing core responsibility
  responsibilities duties function functions`.split(/\s+/),
])

function stem(w: string): string {
  // First five letters, after a plural "s": "operations" and "operational"
  // match, "cash" and "cashiering" do not.
  return w.toLowerCase().replace(/s$/, "").slice(0, 5)
}
function contentStems(text: string): Set<string> {
  const out = new Set<string>()
  for (const w of String(text || "").toLowerCase().match(/[a-z]{4,}/g) ?? []) {
    if (!RELABEL_STOP.has(w)) out.add(stem(w))
  }
  return out
}

/**
 * Words `text` takes from the posting that the resume and intake never use.
 * For resume rewrites (the whole text) and for quoted wording inside advice
 * (pass only the quoted phrases).
 */
export function findImportedJobTerms(text: string, src: { profile: string; job: string }): ClaimViolation[] {
  const profile = contentStems(src.profile)
  // A degree the resume dates as finished was completed, earned and
  // graduated from: those are the resume's facts, not the posting's words
  // ("Having recently completed my Master of Arts" lost its verb to a relabel
  // cut, preview 2026-12-09).
  if (resumeDegrees(src.profile).some((d) => d.completed)) for (const w of COMPLETION_WORDS) profile.add(stem(w))
  const job = contentStems(src.job)
  const out: ClaimViolation[] = []
  const seen = new Set<string>()
  for (const s of sentences(String(text || ""))) {
    for (const w of s.toLowerCase().match(/[a-z]{4,}/g) ?? []) {
      if (RELABEL_STOP.has(w)) continue
      const st = stem(w)
      if (profile.has(st) || !job.has(st) || seen.has(st)) continue
      seen.add(st)
      out.push({ kind: "relabel", claim: w, sentence: s })
    }
  }
  return out
}

/** The quoted phrases in a piece of advice ('...' or "..."), joined. */
export function quotedPhrases(text: string): string {
  const out: string[] = []
  for (const m of String(text || "").matchAll(/[“"']([^“”"']{3,120})[”"']/g)) out.push(m[1] + ".")
  return out.join(" ")
}

// ── removing only the bad phrase ─────────────────────────────────────────────
//
// For text that is worth keeping when part of it fails (the resume summary,
// the reframe advice): drop the list item or clause that carries a rejected
// claim and keep the rest. "Economics graduate with experience in portfolio
// reconciliation, client onboarding, and account processing" loses only
// "client onboarding". A sentence whose opening clause fails keeps its
// structure and loses only the rejected words.

const SHORT_ITEM_WORDS = 4

function hasClaim(text: string, claims: string[]): boolean {
  const t = text.toLowerCase()
  return claims.some((c) => c && t.includes(c.toLowerCase()))
}

function words(s: string): number {
  return s.trim().split(/\s+/).filter(Boolean).length
}

const FUNCTION_WORDS = new Set([
  "and", "or", "in", "of", "to", "for", "with", "as", "the", "a", "an", "across", "by", "on", "at",
  "from", "into", "through", "your", "their", "while", "within",
])
const isFunctionWord = (w: string | undefined) => !!w && FUNCTION_WORDS.has(w.toLowerCase().replace(/[^a-z]/g, ""))

/**
 * Drops the rejected words. A two-word phrase standing alone between function
 * words goes whole ("and client onboarding in" loses "client onboarding");
 * inside a longer phrase only the word goes ("portfolio performance updates"
 * keeps "portfolio performance").
 */
function dropWords(clause: string, claims: string[]): string {
  let out = clause
  for (const c of claims) {
    if (!c) continue
    const esc = c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    // "account creation and maintenance" -> "account maintenance".
    out = out.replace(new RegExp(`\\b(\\w+)\\s+${esc}\\s+(?:and|or)\\s+`, "gi"), "$1 ")
  }
  const t = out.split(/\s+/).filter(Boolean)
  const bad = t.map((w) => hasClaim(w, claims))
  const drop = bad.slice()
  bad.forEach((b, i) => {
    if (!b || i === 0) return
    if (bad[i - 1] || isFunctionWord(t[i - 1])) return
    const before = i >= 2 ? t[i - 2] : undefined
    const after = t[i + 1]
    if ((i < 2 || isFunctionWord(before)) && (after === undefined || isFunctionWord(after))) drop[i - 1] = true
  })
  // A dropped word keeps its quote marks and punctuation: "'performance
  // updates,'" loses "updates" but keeps ",'".
  out = t
    .map((w, i) => (drop[i] ? (/^[^\w$]*/.exec(w)?.[0] ?? "") + (/[^\w%]*$/.exec(w)?.[0] ?? "") : w))
    .filter(Boolean)
    .join(" ")
    // An opening quote left on its own ("' support'") rejoins its word.
    .replace(/(^|\s)(['‘“"])\s+(?=\w)/g, "$1$2")
  out = out
    .replace(/\b(and|or)\s+(and|or)\b/gi, "$1")
    .replace(/\b(and|or)\s+(in|of|to|for|with|as|across|by|on|at|into)\b/gi, "$2")
    .replace(/\b(as|in|of|with|to|for|into)\s+(and|or)\s+/gi, "$1 ")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([,;.])/g, "$1")
    .replace(/,\s*,/g, ",")
  // A phrase that lost its noun ends on a function word ("onto their."):
  // drop those words, one at a time, until a content word ends it.
  const DANGLING = /\s*\b(in|of|with|as|to|and|or|onto|into|their|your|the|a|an)\s*([,;.]|$)/i
  for (let prev = ""; prev !== out; ) {
    prev = out
    out = out.replace(DANGLING, "$2")
  }
  return out.trim()
}

/** Removes a short list item ("A and B") that carries a claim, when the clause is such a list. */
function dropListItems(clause: string, claims: string[]): string | null {
  const items = clause.split(/\s+(?:and|or)\s+/i)
  if (items.length < 2 || items.some((i) => words(i) > SHORT_ITEM_WORDS)) return null
  const kept = items.filter((i) => !hasClaim(i, claims))
  return kept.length ? kept.join(" and ") : ""
}

const TAIL_START = new Set(["in", "for", "with", "to", "at", "on", "across", "into", "through", "within", "seeking", "while"])

/** The clause up to the phrase that carries the claim, or "" if too little is left. */
function cutTail(clause: string, claims: string[]): string {
  const t = clause.split(/\s+/).filter(Boolean)
  const first = t.findIndex((w) => hasClaim(w, claims))
  if (first < 1) return ""
  let cut = -1
  for (let j = first - 1; j > 0; j--) {
    if (TAIL_START.has(t[j].toLowerCase())) { cut = j; break }
  }
  if (cut < 0) return ""
  const head = t.slice(0, cut)
  const content = head.filter((w) => !/^(and|or)$/i.test(w))
  return content.length >= 2 ? head.join(" ") : ""
}

function cleanSentence(sentence: string, claims: string[]): string {
  const end = /[.!?]$/.test(sentence) ? sentence.slice(-1) : ""
  const body = end ? sentence.slice(0, -1) : sentence
  // Not at a comma inside quotes ("'portfolio performance updates,' 'account").
  const clauses = body.split(/\s*[,;](?![’'"”])\s*/)
  const kept: string[] = []
  let droppedListTail = false
  clauses.forEach((clause, i) => {
    if (!hasClaim(clause, claims)) return kept.push(clause)
    if (i === clauses.length - 1 && i > 0 && /^(and|or)\s+/i.test(clause)) droppedListTail = true
    const listed = dropListItems(clause.replace(/^(and|or)\s+/i, ""), claims)
    if (listed !== null) {
      if (listed) kept.push((/^(and|or)\s+/i.test(clause) ? "and " : "") + listed)
      return
    }
    // The opening clause carries the sentence: keep it, minus the words.
    if (i === 0) {
      const d = dropWords(clause, claims)
      if (d) kept.push(d)
      return
    }
    // A later clause keeps its head when the claim sits in a trailing
    // phrase: "and documentation coordination in an onboarding role".
    const head = cutTail(clause, claims)
    if (head) kept.push(head)
  })
  if (!kept.length) return ""
  // The list's "and C" went: the new last item takes the "and".
  const last = kept.length - 1
  if (droppedListTail && last > 0 && !/^(and|or)\s+/i.test(kept[last]) && words(kept[last]) <= SHORT_ITEM_WORDS) {
    kept[last] = "and " + kept[last]
  }
  // "A, and B" after a middle item went: "A and B".
  let out = kept.join(", ").replace(/^(and|or)\s+/i, "")
  if (kept.length === 2) out = out.replace(/,\s+(and|or)\s+/i, " $1 ")
  out = out.charAt(0).toUpperCase() + out.slice(1)
  return out + (end || "")
}

/**
 * Text with only the phrases that carry `claims` removed. Empty when nothing
 * is left. The caller re-checks the result.
 */
const COMPLETION_WORDS = ["completed", "complete", "completion", "earned", "graduated", "graduate", "finished", "conferred"]

// A cut that took the verb: "Having recently my Master of Arts" (preview
// 2026-12-09), "I the role". An adverb, "having" or "I" straight before a
// determiner has lost the word between them.
const BROKEN_CUT = /\b(?:recently|just|having|I)\s+(?:my|a|an|the|our|their|his|her)\b/i

// A cut that took the complement: "..., I am drawn." (prod letter 2026-12-09,
// "I am drawn to <company> because..." cut at "to"). A sentence may not end
// on a word that needs what follows it.
const CUT_OFF_END = /\b(?:drawn|eager|keen|attracted|looking forward|to|for|with|in|at|of|by|from|and|or|the|a|an|my|as)\s*[.!?]?["”’)]?\s*$/i

/** True when cutting words left a sentence with a hole where the verb was. */
export function brokenCut(before: string, after: string): boolean {
  if (after && CUT_OFF_END.test(after) && !CUT_OFF_END.test(before)) return true
  return BROKEN_CUT.test(after) && !BROKEN_CUT.test(before)
}

/**
 * Drops the clauses or words that carry rejected claims. A sentence the cut
 * would leave ungrammatical is returned as it was, so the caller's re-check
 * still sees the claim and falls back, rather than shipping a broken sentence.
 */
export function removeClaimPhrases(text: string, claims: string[]): string {
  return sentences(String(text || ""))
    .map((s) => {
      if (!hasClaim(s, claims)) return s
      const cut = cleanSentence(s, claims)
      return brokenCut(s, cut) ? s : cut
    })
    .filter((s) => words(s) >= 3)
    .join(" ")
    .trim()
}

/** Prompt text listing rejected claims, for a single retry. */
export function describeViolations(vs: ClaimViolation[]): string {
  return vs
    .map((v) => `- ${v.kind} "${v.claim}" in: ${v.sentence}`)
    .join("\n")
}

/** Shared prompt rule. Same wording in all three generators. */
export const FACT_RULE = `FACT RULE (ABSOLUTE, checked by code):
Never state or suggest a number, license, certification, tool, or result that is not in the candidate's resume or intake. This includes advice: never tell the candidate to add a figure ("100% accuracy", "zero errors", "reduced costs 20%") or a credential they do not show. You may name a license or tool the candidate lacks only to say they lack it, will get it, or the job asks for it. Text that breaks this rule is rejected.`

/** Shared prompt rule for findSkillsInRoles. Same wording in all three generators. */
export const SKILL_RULE = `SKILLS RULE (checked by code):
An item that appears only in the resume's Skills list may be named as a skill ("skills include analytics reporting"). Never attach it to a specific job, employer or project unless that job's own bullets say it: not "at High Point I produced analytics reports" when only the Skills list says "Analytics Reporting". Never add monitoring, metrics, KPIs, dashboards or analytics work the resume does not describe. Text that breaks this rule is rejected.`

// ── renames: one activity called another ─────────────────────────────────────
//
// Reframe advice may give a bullet the posting's words only for work that
// bullet already describes. "Rename account reconciliation as 'account
// maintenance'" calls one activity another (dev rerun, IEQ, 2026-12-07):
// every content word of the new name must appear in the resume line(s) the
// advice points at, not just somewhere in the resume.

const RENAME_VERBS = "rename|relabel|retitle|reframe|recast|reword|describe|present|position|call"
const RENAME_LINK = "as|into|to\\s+(?=§)|to\\s+(?:surface|highlight|emphasize|show|stress|reflect|read\\s+as)"
// Qualities, not activities: "highlight ... accuracy" renames nothing.
const QUALITY_WORDS = new Set(
  "accuracy accurate precision precise attention reliability reliable efficiency efficient quality ownership rigor diligence".split(" "),
)
// Words that name where the work sits, not the work: "your Northfield bullets".
const CONTAINER_WORDS = new Set(
  "bullet bullets section sections experience work role roles internship job position entry entries line lines".split(" "),
)

type Masked = { t: string; q: Array<{ open: string; inner: string; close: string }> }

// Quoted phrases become §n§ so their commas do not split clauses. A comma or
// period at the end of a quote moves outside it ("'portfolio performance,'"
// becomes "§0§,") and goes back inside on restore.
function maskQuotes(text: string): Masked {
  const q: Masked["q"] = []
  const t = text.replace(
    /(^|[^\p{L}\p{N}])(['‘"“])([^'’"”‘“§]{2,240}?)(['’"”])(?![\p{L}\p{N}])/gu,
    (_m, pre: string, open: string, inner: string, close: string) => {
      const punct = /[,.;]$/.exec(inner)?.[0] ?? ""
      q.push({ open, inner: punct ? inner.slice(0, -1) : inner, close })
      return `${pre}§${q.length - 1}§${punct}`
    },
  )
  return { t, q }
}
function unmask(t: string, q: Masked["q"]): string {
  return t.replace(/§(\d+)§([,.;]?)/g, (_m, i: string, p: string) => {
    const x = q[Number(i)]
    return x ? `${x.open}${x.inner}${p}${x.close}` : ""
  })
}

function stemsOf(text: string, drop: Set<string>): string[] {
  const out: string[] = []
  for (const w of String(text || "").toLowerCase().match(/[a-z]{4,}/g) ?? []) {
    if (RELABEL_STOP.has(w) || drop.has(w)) continue
    out.push(stem(w))
  }
  return out
}

/** The resume lines a piece of advice points at ("account reconciliation", a quoted bullet, "your Northfield bullets"). */
function linesFor(src: string, profile: string): string[] {
  const lines = profile.split(/\n|\s\|\s/).map((l) => l.trim())
  // A quoted bullet: the line it comes from.
  const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()
  const excerpt = norm(src)
  if (/^\s*['‘"“]/.test(src) && excerpt.split(" ").length >= 4) {
    const hit = lines.filter((l) => norm(l).includes(excerpt))
    if (hit.length) return hit
  }
  const block = stemsOf(src, new Set()).length > stemsOf(src, CONTAINER_WORDS).length
  const out = new Set<string>()
  // "your reconciliation and subscription processing bullets" points at two.
  const parts = /§\d+§/.test(src) ? [src] : src.split(/\s*,\s*|\s+(?:and|or)\s+/)
  for (const part of parts) {
    const want = stemsOf(part, CONTAINER_WORDS)
    if (!want.length) continue
    lines.forEach((l, i) => {
      const have = contentStems(l)
      if (!want.every((s) => have.has(s))) return
      out.add(l)
      // "your Northfield bullets": a heading brings the lines under it.
      if (block && !/^[-•*]/.test(l)) {
        for (let j = i + 1; j < lines.length && lines[j] && !/^[A-Z &]+$/.test(lines[j]); j++) out.add(lines[j])
      }
    })
  }
  return [...out]
}

/** A new name is backed only when one line describes all of it: "account" and "maintained" on different lines do not make "account maintenance". */
function backedByOneLine(item: string, lines: string[]): boolean {
  const want = stemsOf(item, QUALITY_WORDS)
  return lines.some((l) => {
    const have = contentStems(l)
    return want.every((s) => have.has(s))
  })
}

type RenamePair = {
  start: number
  end: number
  lead: string
  src: string
  link: string
  tgt: string
  items: string[]
  bad: string[]
}

const PAIR = new RegExp(
  `(?:^|(?<=[,;:]))(?<lead>\\s*(?:(?:and|or)\\s+)?(?:(?:${RENAME_VERBS})\\s+)?)` +
    `(?<src>[^,;:]{2,160}?)\\s+(?<link>${RENAME_LINK})(?![a-z])\\s*(?<tgt>[^,;:]{2,160}?)` +
    `(?=\\s*(?:[,;:.!?]|$)|\\s+(?:and|or)\\s+[^,;:]{2,160}?\\s+(?:as|into)\\s)`,
  "gi",
)

const allLines = (profile: string) => profile.split(/\n|\s\|\s/).map((l) => l.trim()).filter(Boolean)

function renamePairs(sentence: string, q: Masked["q"], profile: string): RenamePair[] {
  const out: RenamePair[] = []
  for (const m of sentence.matchAll(PAIR)) {
    const g = m.groups as Record<string, string>
    const found = linesFor(unmask(g.src, q), profile)
    // Pointing at nothing we can find: the new name needs a line anywhere.
    const lines = found.length ? found : allLines(profile)
    const quoted = /^§\d+§$/.test(g.tgt.trim())
    let tgt = g.tgt
    let end = m.index! + m[0].length
    // "to emphasize account, account maintenance, and ...": the list goes on
    // past the comma, until a segment that is itself a rename.
    if (!quoted) {
      for (;;) {
        const n = /^,\s*((?:(?:and|or)\s+)?)([^,;:.!?§]{2,120}?)(?=\s*(?:[,;:.!?]|$))/.exec(sentence.slice(end))
        if (!n || words(n[2]) > 12 || new RegExp(`\s(?:${RENAME_LINK})(?![a-z])`, "i").test(` ${n[2]} `)) break
        tgt += `, ${n[1]}${n[2]}`
        end += n[0].length
      }
    }
    const items = quoted ? [tgt.trim()] : tgt.split(/\s*,\s*(?:(?:and|or)\s+)?|\s+(?:and|or)\s+/).filter(Boolean)
    const bad = items.filter((it) => !backedByOneLine(unmask(it, q), lines))
    out.push({ start: m.index!, end, lead: g.lead, src: g.src, link: g.link, tgt, items, bad })
  }
  return out
}

// Quoted posting terms outside a rename ("use their language: 'account
// maintenance'") must also name work one resume line describes.
function badQuotedTerms(sentence: string, pairs: RenamePair[], q: Masked["q"], profile: string): Set<string> {
  const inPair = new Set(pairs.flatMap((p) => `${p.src} ${p.tgt}`.match(/§\d+§/g) ?? []))
  const lines = allLines(profile)
  const out = new Set<string>()
  for (const ph of sentence.match(/§\d+§/g) ?? []) {
    if (!inPair.has(ph) && !backedByOneLine(unmask(ph, q), lines)) out.add(ph)
  }
  return out
}

function maskedSentences(t: string): string[] {
  return splitSentences(t)
}

/** Advice that renames resume work as an activity that work does not describe. */
export function findActivityRenames(text: string, profile: string): ClaimViolation[] {
  const { t, q } = maskQuotes(String(text || ""))
  const out: ClaimViolation[] = []
  for (const s of maskedSentences(t)) {
    const pairs = renamePairs(s, q, profile)
    for (const p of pairs) {
      for (const b of p.bad) {
        out.push({ kind: "relabel", claim: `${unmask(p.src, q).trim()} as ${unmask(b, q).trim()}`, sentence: unmask(s, q) })
      }
    }
    for (const ph of badQuotedTerms(s, pairs, q, profile)) {
      out.push({ kind: "relabel", claim: unmask(ph, q), sentence: unmask(s, q) })
    }
  }
  return out
}

function listJoin(items: string[]): string {
  if (items.length <= 1) return items.join("")
  if (items.length === 2) return `${items[0]} and ${items[1]}`
  return `${items.slice(0, -1).join(", ")}, and ${items[items.length - 1]}`
}

/**
 * The advice without its bad renames. A rename whose new name is a list loses
 * only the bad items ("to surface reconciliation and account management"
 * keeps "reconciliation"); a rename with nothing left goes whole, and a list
 * of renames sharing one verb keeps the verb and the good ones. A list of
 * quoted terms loses the bad terms; a sentence left with none goes.
 */
export function removeActivityRenames(text: string, profile: string): string {
  if (!findActivityRenames(text, profile).length) return text
  const { t, q } = maskQuotes(String(text || ""))
  const kept: string[] = []
  for (const s of maskedSentences(t)) {
    const pairs = renamePairs(s, q, profile)
    const badTerms = badQuotedTerms(s, pairs, q, profile)
    if (!pairs.some((p) => p.bad.length) && !badTerms.size) { kept.push(s); continue }
    // Runs: renames joined only by "," share the first one's verb.
    const runs: RenamePair[][] = []
    pairs.forEach((p, i) => {
      const gap = i ? s.slice(pairs[i - 1].end, p.start).trim() : null
      if (gap === "," || gap === "") runs[runs.length - 1].push(p)
      else runs.push([p])
    })
    let out = ""
    let at = 0
    for (const run of runs) {
      const cores = run
        .map((p) => {
          const items = p.items.filter((it) => !p.bad.includes(it))
          if (!items.length) return ""
          const tgt = p.bad.length ? listJoin(items) : p.tgt
          return `${p.src.trim()} ${p.link} ${tgt.trim()}`
        })
        .filter(Boolean)
      const verb = /\S/.test(run[0].lead) ? run[0].lead.replace(/^\s*(?:(?:and|or)\s+)?/i, "") : ""
      const lead = /^\s/.test(run[0].lead) ? " " : ""
      out += s.slice(at, run[0].start) + (cores.length ? lead + verb + listJoin(cores) : "")
      at = run[run.length - 1].end
    }
    out += s.slice(at)
    let emptied = false
    out = out.replace(/§\d+§(?:(?:,\s*(?:(?:and|or)\s+)?|\s+(?:and|or)\s+)§\d+§)*/g, (list) => {
      const items = (list.match(/§\d+§/g) ?? []).filter((ph) => !badTerms.has(ph))
      if (!items.length) emptied = true
      return listJoin(items)
    })
    if (emptied) continue
    out = out
      .replace(/^\s*[,;:]\s*/, "")
      .replace(/\s*[,;:]\s*([.!?]|$)/, "$1")
      .replace(/([,;])\s*[,;]/g, "$1")
      .replace(/\s{2,}/g, " ")
      .trim()
    if (stemsOf(unmask(out, q), new Set()).length >= 2) kept.push(out.charAt(0).toUpperCase() + out.slice(1))
  }
  return unmask(kept.join(" "), q).trim()
}

// ── the hiring company's name ────────────────────────────────────────────────
//
// Advice names the company the candidate is applying to, as the tracker has
// it. A posting written by an affiliate ("SCS Financial", for a Focus
// Financial Partners job) must not lend its name: "use SCS's language"
// becomes "use Focus Financial Partners' language".

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

export function useCompanyName(text: string, company: string, src: { profile: string; job: string }): string {
  const name = String(company || "").trim()
  if (!name) return text
  const companyWords = new Set(name.toLowerCase().match(/[a-z0-9&]+/g) ?? [])
  const wrong = new Set<string>()
  for (const m of String(text || "").matchAll(/\b((?:[A-Z][\w&.-]*\s+)*[A-Z][\w&.-]*)['’]s\b/g)) {
    const run = m[1].split(/\s+/)
    for (let i = 0; i < run.length; i++) {
      const cand = run.slice(i).join(" ")
      const re = new RegExp(`\\b${esc(cand)}\\b`)
      if (!re.test(src.job)) continue
      const own = (cand.toLowerCase().match(/[a-z0-9&]+/g) ?? []).every((w) => companyWords.has(w))
      if (!own && !re.test(src.profile)) wrong.add(cand)
      break
    }
  }
  // Not possessive in the advice ("the tasks SCS Financial performs"): names
  // the posting itself uses for a firm, its own short form included.
  const ORG = "Financial|Partners|Capital|Group|Advisors|Advisory|Wealth|Management|Investments|LLC|Inc"
  for (const m of String(src.job || "").matchAll(new RegExp(`\\b([A-Z][A-Za-z&]*(?:\\s+(?:${ORG}))+)\\b`, "g"))) {
    for (const cand of [m[1], m[1].split(/\s+/)[0]]) {
      const words = cand.toLowerCase().match(/[a-z0-9&]+/g) ?? []
      if (words.every((w) => companyWords.has(w))) continue
      // "Wealth Management" is a team, not a firm.
      if (new RegExp(`^(?:${ORG}|The|Our|A|An|At|In|For|Join)\\b`).test(cand)) continue
      const re = new RegExp(`\\b${esc(cand)}\\b`)
      if (re.test(text) && !re.test(src.profile)) wrong.add(cand)
    }
  }
  let out = String(text || "")
  const possessive = /s$/i.test(name) ? `${name}'` : `${name}'s`
  // Longest first: "SCS Financial" before "SCS".
  for (const w of [...wrong].sort((a, b) => b.length - a.length)) {
    out = out.replace(new RegExp(`\\b${esc(w)}['’]s\\b`, "g"), possessive).replace(new RegExp(`\\b${esc(w)}\\b`, "g"), name)
  }
  return out
}

// ── carryover from a base cover letter ───────────────────────────────────────
//
// A letter adapted from the client's base letter must not keep anything about
// the company the base was written for. Flagged: a name in the base letter (a
// capitalized run or an acronym, or the "written for" company) that the
// resume, intake and new job posting never use, when it shows up in the new
// letter. The candidate's own employers, school and name are in the resume,
// so they pass.

const CARRYOVER_STOP = new Set(
  `i i'm i've i'd my me we our you your dear hiring manager managers team committee recruiter recruiting
  talent acquisition sincerely regards best thank thanks respectfully warmly cordially yours kind
  mr mrs ms dr the a an and in at for to of on with as this that these it its as from by
  january february march april may june july august september october november december
  monday tuesday wednesday thursday friday saturday sunday summer fall spring winter
  linkedin email phone resume cover letter`.split(/\s+/),
)

const nameRe = /\b(?:[A-Z][\w&'’.-]*(?:\s+(?:of|and|&|the)?\s*[A-Z][\w&'’.-]*)*|[A-Z]{2,6})\b/g

function baseNames(base: string): string[] {
  const out = new Set<string>()
  for (const s of sentences(base)) {
    for (const m of s.matchAll(nameRe)) {
      let name = m[0].replace(/['’]s$/, "").trim()
      // Sentence-initial capital proves nothing on its own: "Working with ..."
      if (m.index === 0 && !/\s/.test(name) && !/^[A-Z]{2,6}$/.test(name)) continue
      // Nor for the first word of a longer run: "Attending the Business of
      // Sport Symposium" flagged "Attending" (dev, 2026-12-08). An old-company
      // name at the start of a sentence is still caught by its other words and
      // by the "written for" company.
      if (m.index === 0 && /\s/.test(name) && !/^[A-Z]{2,6}\b/.test(name)) name = name.replace(/^\S+\s+/, "")
      const words = name.split(/\s+/).filter((w) => !CARRYOVER_STOP.has(w.toLowerCase().replace(/[^a-z']/g, "")))
      name = words.join(" ")
      if (name.length >= 2) out.add(name)
    }
  }
  return [...out]
}

export function findCarryover(
  letter: string,
  src: { base: string; writtenFor?: string | null; allowed: string },
): ClaimViolation[] {
  const allowed = String(src.allowed || "").toLowerCase()
  // Initials of a name the new context uses are that name: "UF" for
  // "University of Florida" (Islanders letter, dev 2026-12-09).
  const initials = new Set<string>()
  for (const m of String(src.allowed || "").matchAll(/\b[A-Z][a-z]+(?:\s+(?:of|the|and|&|for)?\s*[A-Z][a-z]+)+/g)) {
    const caps = m[0].split(/\s+/).filter((w) => /^[A-Z]/.test(w))
    initials.add(caps.map((w) => w[0]).join(""))
    initials.add(m[0].split(/\s+/).filter((w) => /^[A-Za-z]/.test(w)).map((w) => w[0].toUpperCase()).join(""))
  }
  // Her own job titles are not the old company: "Gameday Operation Intern"
  // in the base letter (the resume says "Operations") was flagged and cut
  // (browser test, 2026-12-09). A word in the resume in singular or plural
  // form counts as the resume's, and so does every word of a job title the
  // base letter gives her ("... Intern", "... Assistant"), except the old
  // company's own name.
  const oldCompany = new Set(String(src.writtenFor || "").toLowerCase().split(/\s+/).filter(Boolean))
  const titleWords = new Set<string>()
  for (const m of String(src.base || "").matchAll(
    /((?:[A-Z][\w&'’-]*\s+){1,4})(?:Intern|Assistant|Associate|Coordinator|Manager|Captain|Volunteer|Counselor|Coach|Analyst|Specialist|Representative|Ambassador|Lifeguard|Technician)\b/g,
  )) {
    for (const w of m[1].split(/\s+/)) {
      const bare = w.replace(/[^\w&]/g, "")
      if (bare && !oldCompany.has(bare.toLowerCase())) titleWords.add(bare)
    }
  }
  const forms = (w: string) => {
    const l = w.toLowerCase()
    return [l, l.endsWith("s") ? l.slice(0, -1) : `${l}s`]
  }
  const inAllowed = (w: string) =>
    initials.has(w) || titleWords.has(w) || forms(w).some((f) => new RegExp(`\\b${esc(f)}\\b`).test(allowed))
  const cands = new Set<string>()
  for (const n of baseNames(src.base)) {
    // "Goldman Sachs Asset Management": any word the new context never uses.
    for (const w of n.split(/\s+/)) {
      const bare = w.replace(/[^\w&]/g, "")
      if (bare.length < 2 || CARRYOVER_STOP.has(bare.toLowerCase()) || inAllowed(bare)) continue
      cands.add(bare)
    }
  }
  for (const w of String(src.writtenFor || "").split(/\s+/)) {
    const bare = w.replace(/[^\w&]/g, "")
    if (bare.length >= 2 && !CARRYOVER_STOP.has(bare.toLowerCase()) && !inAllowed(bare)) cands.add(bare)
  }
  const out: ClaimViolation[] = []
  for (const s of sentences(String(letter || ""))) {
    for (const c of cands) {
      // Names are capitalized: "partners" in plain prose is not "Partners".
      if (new RegExp(`\\b${esc(c)}\\b`).test(s)) {
        out.push({ kind: "carryover", claim: c, sentence: s })
      }
    }
  }
  return out
}

// ── a skill stays a skill ────────────────────────────────────────────────────
//
// "Analytics Reporting" is only in the resume's Skills list, but Why #2 said
// "producing analytics reports ... at High Point" and the letter "Through
// this, I gained valuable experience producing analytics reports" (preview
// 2026-12-09). A skill may be named as a skill; it may be attached to a job
// only when that job's bullets say it. "Monitoring performance metrics" was
// in neither: measurement claims must be in the resume somewhere.

const SKILLS_HEADING = /^(?:(?:technical|core|key|relevant|additional|computer|software|professional)\s+)?(?:skills?|competenc(?:y|ies)|proficienc(?:y|ies)|tools|technologies)(?:\s*(?:&|and)\s*(?:tools|technologies|interests|certifications|languages))?\s*:?$/i
const EXPERIENCE_HEADING = /^(?:(?:professional|work|relevant|related|athletic|sports|media|leadership|additional|other|industry)\s+)*experience\s*:?$|^(?:employment|work history|internships?)\s*:?$/i
const OTHER_HEADING = /^[A-Z][A-Z &/,'-]{2,40}:?$/
const BULLET = /^\s*(?:[•●▪◦‣*-]|\d+[.)])\s*/

// Dates and "to Current" do not make an all-caps title line mixed-case.
const DATE_WORDS = /\b\d{1,2}\/\d{4}\b|\b(?:to|present|current|now)\b|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\b/gi
const stem6 = (w: string) => w.toLowerCase().replace(/(?:'s|’s)$/, "").replace(/s$/, "").slice(0, 6)
function skillStems(text: string): string[] {
  return [...new Set((String(text).toLowerCase().match(/[a-z]{4,}/g) ?? []).filter((w) => !RELABEL_STOP.has(w)).map(stem6))]
}

interface RoleBlock { names: string[]; text: string; stems: Set<string> }
export interface ResumeLayout { skills: string[]; roles: RoleBlock[] }

/** The Skills-list items and the experience blocks (employer names + bullets) of a resume. */
export function resumeLayout(profile: string): ResumeLayout {
  const skills: string[] = []
  const roles: RoleBlock[] = []
  let mode: "skills" | "experience" | "other" = "other"
  let cur: { header: string[]; bullets: string[] } | null = null
  const close = () => {
    if (!cur) return
    // Employer names: the mixed-case header line(s), before the first comma
    // (the location follows it). An all-caps line is the job title.
    const names = cur.header
      .filter((h) => /[a-z]/.test(h.replace(DATE_WORDS, "")))
      .map((h) => h.split(/,|\s[|–—-]\s/)[0].replace(/\b\d{1,2}\/\d{4}.*$/, "").trim())
      .filter((n) => n.length >= 4)
    const text = [...cur.header, ...cur.bullets].join("\n")
    roles.push({ names, text, stems: new Set(skillStems(text)) })
    cur = null
  }
  for (const raw of String(profile || "").split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    const inline = /^skills?\s*:\s*(.+)$/i.exec(line)
    if (inline) { close(); skills.push(...splitSkills(inline[1])); continue }
    if (SKILLS_HEADING.test(line)) { close(); mode = "skills"; continue }
    if (EXPERIENCE_HEADING.test(line)) { close(); mode = "experience"; continue }
    if (OTHER_HEADING.test(line) && !/\d/.test(line) && mode !== "experience") { close(); mode = "other"; continue }
    if (mode === "experience" && OTHER_HEADING.test(line) && !/\d/.test(line) && !BULLET.test(raw) && (!cur || cur.bullets.length)) {
      // An all-caps line with no date after bullets: a new section, unless a
      // date line follows (handled as a header below on the next line).
      if (/^(?:EDUCATION|SUMMARY|PROFESSIONAL SUMMARY|PROJECTS|ACTIVITIES|CERTIFICATIONS|AWARDS|HONORS|INTERESTS|VOLUNTEER.*|REFERENCES|PUBLICATIONS|LANGUAGES)\s*:?$/i.test(line)) { close(); mode = "other"; continue }
    }
    if (mode === "skills") { skills.push(...splitSkills(line.replace(BULLET, ""))); continue }
    if (mode !== "experience") continue
    if (BULLET.test(raw)) {
      if (!cur) cur = { header: [], bullets: [] }
      cur.bullets.push(line.replace(BULLET, ""))
    } else {
      if (cur && cur.bullets.length) close()
      if (!cur) cur = { header: [], bullets: [] }
      cur.header.push(line)
    }
  }
  close()
  return { skills: [...new Set(skills)], roles }
}

function splitSkills(line: string): string[] {
  const out: string[] = []
  // "Adobe Creative Suite (Photoshop, InDesign)" -> the suite and each tool.
  for (const m of line.matchAll(/\(([^)]*)\)/g)) out.push(...m[1].split(/[,/;|•]/))
  out.push(...line.replace(/\([^)]*\)/g, "").split(/[,/;|•]/))
  return out.map((s) => s.trim()).filter((s) => skillStems(s).length > 0)
}

// The posting's side of a sentence: what the role requires, values, needs.
const JOB_SIDE = /\b(?:requires?|required|needs?|values|seeks?|wants?|asks? for|expects?|calls? for|looks? for|looking for|prefers?|demands?|involves?|includes?)\b/i
// A sentence pointing back at the work just named ("Through this, I gained...").
const BACK_REFERENCE = /^\s*(?:through|in|from|with|during|at)?\s*(?:this|that|these|those|there|the role|this role|that role|the position|this position)\b/i
// About the candidate's own work: "I", "my", "you", "your", or a resume
// bullet opening on a past-tense verb.
const ABOUT_CANDIDATE_WORK = /\b(?:I|my|me)\b|\b(?:you|your|you['’](?:ve|re))\b|^\s*(?:You|Your)\b|^\s*[A-Z][a-z]+ed\b/
// Measurement work the model likes to add ("monitoring performance metrics").
const MEASUREMENT = /\b(?:monitor\w*|metrics?|kpis?|dashboards?|analytics?)\b/gi

const GENERIC_ORG_WORDS = new Set(`national american united international global first new north south east west northern southern eastern western central
  university college state city county community department office center centre institute school group the athletic athletics sports media`.split(/\s+/))

function rolesNamed(sentence: string, roles: RoleBlock[]): RoleBlock[] {
  const s = sentence.toLowerCase()
  return roles.filter((r) =>
    r.names.some((n) => {
      const words = n.toLowerCase().match(/[a-z0-9][a-z0-9'&.+]*/g) ?? []
      if (words.length === 1) return words[0].length >= 5 && new RegExp(`\\b${words[0].replace(/[.+]/g, "\\$&")}\\b`).test(s)
      // Its first word alone, as written ("at Riverside"), unless generic.
      const first = n.split(/\s+/)[0]
      if (first.length >= 5 && !GENERIC_ORG_WORDS.has(first.toLowerCase()) && new RegExp(`\\b${first.replace(/[.+]/g, "\\$&")}\\b`).test(sentence)) return true
      // Any two consecutive words of the employer name ("High Point", "Scouting Combine").
      for (let i = 0; i + 1 < words.length; i++) {
        if (words[i].length < 3 && words[i + 1].length < 3) continue
        if (s.includes(`${words[i]} ${words[i + 1]}`)) return true
      }
      return false
    }),
  )
}

/** Skills-list items and unbacked measurement claims attached to the candidate's work. */
export function findSkillsInRoles(text: string, profile: string, opts: { role?: string } = {}): ClaimViolation[] {
  const layout = resumeLayout(profile)
  if (!layout.roles.length) return []
  const profileStems = new Set(skillStems(profile))
  const out: ClaimViolation[] = []
  const ss = sentences(String(text || ""))
  // An edit to one resume bullet belongs to that bullet's role.
  const fixedRoles = opts.role ? layout.roles.filter((r) => r.text.toLowerCase().includes(opts.role!.toLowerCase())) : []
  ss.forEach((s, i) => {
    if (!ABOUT_CANDIDATE_WORK.test(s) && !opts.role) return
    let named = fixedRoles.length ? fixedRoles : rolesNamed(s, layout.roles)
    if (!named.length && i > 0 && BACK_REFERENCE.test(s)) named = rolesNamed(ss[i - 1], layout.roles)
    // What follows "requires", "values"... is the posting's, not her work:
    // "This role requires you to report website clicks" (dev rerun).
    const jobSideAt = s.search(JOB_SIDE)
    const jobSide = (at: number) => jobSideAt >= 0 && jobSideAt < at
    const sStems = new Set(skillStems(s))
    // A skill named without a job is a skill ("hands-on experience with
    // SIDEARM CMS"). Only a job the sentence names must state it.
    if (named.length) {
      for (const item of layout.skills) {
        const st = skillStems(item)
        if (!st.length || !st.every((x) => sStems.has(x))) continue
        if (jobSide(s.toLowerCase().indexOf(st[0]))) continue
        if (named.some((r) => st.every((x) => r.stems.has(x)))) continue
        out.push({ kind: "relabel", claim: `"${item}" is in the Skills list, not in the ${named[0].names[0] ?? "named"} bullets`, sentence: s })
      }
    }
    for (const m of s.matchAll(MEASUREMENT)) {
      if (profileStems.has(stem6(m[0])) || jobSide(m.index ?? 0)) continue
      out.push({ kind: "relabel", claim: `"${m[0]}" is not in the resume`, sentence: s })
    }
  })
  const seen = new Set<string>()
  return out.filter((v) => (seen.has(v.claim + v.sentence) ? false : (seen.add(v.claim + v.sentence), true)))
}
