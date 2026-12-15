// lib/coverletter/letterRules.ts
//
// House rules for every cover letter, base letter or not (Peri, 2026-12-08),
// checked in code after the model writes. The route retries once with the
// violations listed, then repairs what is left with fixLetterRules:
//   1. no gap sentences ("While I have not yet...", "While I am new to...")
//   2. no sentence describing the company, no "aligns with"
//   3. no generic close ("Thank you for considering...", "at your convenience")
//   4. the opener carries the full education status, grad plans included
//   5. one "why this job" sentence tying a dated real experience to the job
//   6. the candidate's experience in the resume's words, not the posting's
//   7. no "I'm excited to apply" (and the like) anywhere in the first sentence
//   8. a sentence that opens on the candidate goes on with "I" (2026-12-09)

import { splitSentences as splitText } from "../text/sentences"
import type { ClaimViolation } from "@/app/api/_lib/factCheck"

export const RULE = {
  gap: "gap sentence",
  company: "describes the company",
  close: "generic close",
  opener: "forbidden phrase in the first sentence",
  education: "opener without full education status",
  why: "no dated why-this-job sentence",
  subject: "opens on the candidate, then makes something else the subject",
  nextStep: "no closing sentence stating interest in the role and a conversation as the next step",
  vague: "vague filler about the job; name the posting's actual need or leave it out",
  qualifier: "a qualifier the resume does not attach to that work",
} as const

export function splitSentences(text: string): string[] {
  return sentences(text)
}

// Not after a degree or initial ("B.A. in Sociology", "M.B.A.", "Ph.D.",
// "U.S. Army"): lib/text/sentences.ts.
function sentences(text: string): string[] {
  return splitText(text)
}

// The letter body: no greeting, no sign-off.
function bodyParas(letter: string): string[] {
  return String(letter || "")
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p && !/^dear\b/i.test(p) && !/^[^.!?\n]{0,80},$/.test(p) && !/^(sincerely|best|regards|warmly|respectfully|thank you),?\s*(\n|$)/i.test(p))
}

/** The first sentence of the letter body. */
export function firstSentence(letter: string): string {
  return sentences(bodyParas(letter)[0] ?? "")[0] ?? ""
}

// ── 1. gaps ──────────────────────────────────────────────────────────────────
const GAP =
  /\b(?:have not yet|haven['’]t yet|have not (?:worked|used|had|managed)|not yet (?:worked|used|had)|have yet to|am new to|I['’]m new to|new to (?:crm|registration|these|this|the)|(?:I|I['’]m|I am) (?:still )?lacking|I lack|lack (?:direct|formal|prior|hands-on)|do not (?:yet )?have|don['’]t (?:yet )?have|no (?:direct|prior|formal|hands-on) experience|limited (?:direct |prior |formal |hands-on )?experience)\b/i

// Any wording that says the skill is new, thin or missing, not only the fixed
// phrases above: "While hands-on game-day operations and supervising staff
// are newer areas for me" (Warren Wilson letter, preview 2026-12-09).
const GAP_NEW =
  /\b(?:is|are|remains?|feels?) (?:a |an )?(?:newer|new|less familiar|unfamiliar|developing|growing|emerging)(?: [\w-]+){0,2} (?:for|to) me\b|\bnewer (?:areas?|territory|ground|skills?|to me)\b|\b(?:less|limited|little|minimal) (?:direct |hands-on |formal |prior |professional )?(?:experience|exposure|background|familiarity)\b|\bnot (?:yet )?(?:had|gained|built|developed) (?:the |much |any )?(?:chance|opportunity|experience|exposure)\b|\bstill (?:learning|developing|building|growing into)\b|\boutside (?:of )?my (?:experience|background|comfort zone)\b|\b(?:am|I['’]m) (?:still )?(?:new|unfamiliar|less familiar) (?:to|with)\b|\bwithout (?:direct|formal|prior|hands-on|much) (?:experience|exposure)\b/i

// Saying a skill the job asks for still has to be built: "I am eager to build
// my operational and supervisory abilities" (same letter). Counts only when
// what is to be built names something in the posting, so a plain goal ("to
// further develop my skills") is not a gap.
const GAP_BUILD =
  /\b(?:eager|excited|looking|hoping|hope|want|wish|aim|plan|ready|keen|motivated|working|committed)\s+to\s+(?:further\s+|continue\s+to\s+)?(?:build|develop|gain|grow|strengthen|expand|acquire|learn|improve)\s+(?:on\s+)?(?:up\s+)?(?:my\s+|more\s+|new\s+|stronger\s+|the\s+)?((?:[\w'’-]+\s+){0,5}?)(?:abilities|ability|skills?|skillset|experience|knowledge|expertise|proficiency|familiarity|capabilit(?:y|ies)|competenc(?:e|ies)|background)\b/i
const GAP_BUILD_STOP = new Set(["professional", "overall", "existing", "current", "personal", "career", "these", "those", "such", "both", "further", "relevant", "practical", "real-world", "hands-on", "own", "and"])

// Learning a named part of the job: "learn systems like Neptune Gametime",
// "apply to learning the Neptune Gametime system" (Warren Wilson reruns,
// 2026-12-09). Counts only for a named system the posting uses, so "learn
// more about your program", "commitment to learning in a sports setting" and
// "Master of Arts" are not gaps.
const GAP_LEARN =
  /\b(?:[Ll]earn(?:ing)?|[Mm]astering|[Pp]ick(?:ing)? up|[Gg]et(?:ting)? up to speed (?:on|with))\s+(?!more\b|about\b|from\b|how\b|in\b|within\b|while\b|and\b)((?:the\s+|new\s+|(?:systems?|tools?|platforms?|software)\s+(?:like|such as)\s+)?(?:[\w’'+-]+\s*){1,5})/

function learnsNamedSystem(s: string, jobStems: Set<string>): boolean {
  const l = s.match(GAP_LEARN)
  if (!l) return false
  const names = l[1].match(/\b[A-Z][\w+-]+/g) ?? []
  return names.length > 0 && namesJobTerm(names.join(" "), jobStems)
}

// Saying the experience was only in a supporting part: "my game-day
// operations experience is primarily in supporting roles ... rather than in
// direct operations leadership", "my role has been on the communications side".
const GAP_SECONDARY =
  /\brather than (?:in |as |through )?(?:a |the )?(?:direct|hands-on|leading|lead|full|primary|formal|core|day-to-day)\b|\b(?:primarily|mostly|largely|only|limited to)\s+(?:in|on|from|to|through)\s+(?:a\s+)?(?:supporting|support|secondary|adjacent|assisting|peripheral|observ)|\bmy (?:role|experience|work|involvement) (?:has been|was|is|have been) (?:primarily |mostly |largely |only )?(?:on the|limited to|confined to|adjacent to)\b/i

function jobStemSet(job: string): Set<string> {
  return new Set((job.toLowerCase().match(/[a-z]{4,}/g) ?? []).map((w) => w.replace(/s$/, "").slice(0, 5)))
}
function namesJobTerm(text: string, jobStems: Set<string>): boolean {
  return (text.toLowerCase().match(/[a-z][a-z-]{3,}/g) ?? [])
    .filter((w) => !GAP_BUILD_STOP.has(w))
    .some((w) => jobStems.has(w.replace(/s$/, "").slice(0, 5)))
}

function buildsRequiredSkill(s: string, job: string): boolean {
  if (!job) return false
  const jobStems = jobStemSet(job)
  const m = s.match(GAP_BUILD)
  if (m) {
    // What is to be built may come before the noun ("my supervisory
    // abilities") or after it ("my capabilities in event management", "my
    // abilities to include Neptune Gametime").
    const after = s.slice((m.index ?? 0) + m[0].length).match(/^\s+(?:in|for|with|around|to include|including|across)\s+([^,.;]+)/i)
    if (namesJobTerm(`${m[1]} ${after?.[1] ?? ""}`, jobStems)) return true
  }
  return learnsNamedSystem(s, jobStems)
}

// "While my profile strongly emphasizes content creation ..., I recognize
// that Warren Wilson requires direct hands-on operations involvement", "prepares
// me to quickly master these responsibilities" (Warren Wilson rerun, dev
// 2026-12-09).
const GAP_CONTRAST =
  /\b(?:recogni[sz]e|understand|realize|know|acknowledge|appreciate)\s+(?:that\s+)?(?:[\w’'&-]+\s+){0,5}?(?:requires?|needs?|calls? for|demands?|expects?)\s+(?:more\s+|a\s+)?(?:direct|hands-on|formal|deeper|additional|more)\b|\b(?:learn(?:ing)?|master(?:ing)?|pick(?:ing)? up|get(?:ting)? up to speed (?:on|with))\s+(?:of\s+)?(?:these|those|the required|the necessary|such)\b/i

/** A sentence saying the candidate lacks, is new to, or still has to build a skill. */
export function isGapSentence(s: string, job = ""): boolean {
  if (!/\b(?:I|my|me)\b/.test(s)) return false
  return GAP.test(s) || GAP_NEW.test(s) || GAP_SECONDARY.test(s) || GAP_CONTRAST.test(s) || buildsRequiredSkill(s, job)
}

// ── sentences left pointing at nothing ───────────────────────────────────────
// "This technical familiarity prepares me...", "These design skills
// provide...": the sentence they pointed back to was cut by the repair
// (Warren Wilson rerun, dev 2026-12-09).
const BACK_REF =
  /^(?:This|These|That|Those|Such)\s+(?:(?:[\w-]+\s+){0,2}?(?:experience|exposure|familiarity|skills?|skill set|background|work|knowledge|expertise|foundation|training|combination|blend|mix|versatility|abilit(?:y|ies)|responsibilit(?:y|ies)|efforts?|achievements?|accomplishments?)\b|(?:has|have|had|gave|taught|prepared|helped|built|developed|sharpened|strengthened|equipped|allowed|enabled|deepened|honed)\b)/

function paraSentences(letter: string): string[][] {
  return letter.split(/\n{2,}/).map((p) => sentences(p))
}

/** Drops a back-reference sentence whose preceding sentence (in `before`) is gone from `after`. */
export function dropOrphanedReferences(before: string, after: string): string {
  const prevIn = (text: string) => {
    const m = new Map<string, string>()
    for (const ss of paraSentences(text)) ss.forEach((s, i) => m.set(s, i ? ss[i - 1] : ""))
    return m
  }
  const was = prevIn(before)
  let out = after
  for (let guard = 0; guard < 5; guard++) {
    const now = prevIn(out)
    const orphan = [...now.entries()].find(([s, prev]) => BACK_REF.test(s) && was.has(s) && was.get(s) !== "" && was.get(s) !== prev)
    if (!orphan) break
    out = out
      .replace(orphan[0], "")
      .split(/\n{2,}/)
      .map((p) => p.replace(/[ \t]{2,}/g, " ").trim())
      .filter(Boolean)
      .join("\n\n")
  }
  return out
}

/** The strength left once the gap goes: the clause after the gap, else nothing. */
export function gapRepair(s: string, job = ""): string {
  const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1)
  // "While I have not yet worked with X, I have used Y..." -> "I have used Y..."
  const lead = s.match(/^(?:While|Although|Though|Even though|Despite)\b[^,]*,\s*([\s\S]+)$/i)
  // "...prepared me to handle these tools": the tools were named in the gap.
  const unrefer = (t: string) => t.replace(/\bthese (tools|systems|platforms|programs|technologies)\b/gi, "similar $1")
  if (lead && !isGapSentence(lead[1], job)) return cap(unrefer(lead[1].trim()))
  // "I have not yet worked with X, but I have used Y..." -> "I have used Y..."
  const but = s.match(/^[\s\S]*?(?:,\s*but|;\s*however,?|,\s*however,?)\s+([\s\S]+)$/i)
  if (but && !isGapSentence(but[1], job)) return cap(unrefer(but[1].trim()))
  // "I led a team of interns, and I am eager to build my supervisory
  // abilities." -> "I led a team of interns."
  const tail = s.match(/^([\s\S]+?)(?:,\s*and|;)\s+((?:I|my)\b[\s\S]+)$/)
  if (tail && !isGapSentence(tail[1], job) && isGapSentence(tail[2], job)) return `${tail[1].trim().replace(/[,;]$/, "")}.`
  return ""
}

// ── 2. the company ───────────────────────────────────────────────────────────
const ALIGN = /\balign(?:s|ed|ing)?\b(?:\s+\w+){0,3}\s+with\b|\bin (?:line|alignment) with\b/i
const ORG_TRAITS =
  "mission|vision|values|commitment|dedication|legacy|reputation|history|culture|focus|emphasis|approach|leadership|tradition|excellence|success|growth|passion|investment"
const ABOUT_ORG = new RegExp(
  // "The Panthers' focus on...", "USA Hockey's commitment to..."
  `[A-Z][\\w&.-]*(?:\\s+[A-Z][\\w&.-]*)*['’]s?\\s+(?:${ORG_TRAITS})\\b` +
  // "Your organization...", "The organization is..."
  `|^(?:Your|The)\\s+(?:organization|company|team|club|franchise|department|program|programs|mission|work)\\b`,
)

// Short praise: "an iconic NHL franchise" (Islanders letter, 2026-12-09).
const PRAISE =
  /\b(iconic|storied|renowned|legendary|prestigious|esteemed|celebrated|world-class|historic)\s+(?:[\w-]+\s+){0,2}?(?:franchise|organization|organisation|brand|club|team|institution|company|program)s?\b/i

/**
 * "..., I manage merchandise sales and coordinate arena lighting and music,
 * developing skills that align well with the Florida Panthers Internship
 * Program." -> "..., I manage merchandise sales and coordinate arena lighting
 * and music." The whole sentence went, and it was the education opener
 * (Panthers base letter, dev 2026-12-09). Only when what is left stands on
 * its own; otherwise the sentence goes.
 */
export function dropAlignClause(s: string): string {
  const m = s.match(ALIGN)
  if (m?.index == null) return ""
  const cut = s.slice(0, m.index).lastIndexOf(",")
  if (cut < 0) return ""
  const head = s.slice(0, cut).trim()
  if (head.split(/\s+/).length < 8 || isCompanySentence(head) || !/\b(?:I|my)\b/.test(head)) return ""
  return `${head}.`
}

export function isCompanySentence(s: string): boolean {
  if (ALIGN.test(s)) return true
  return ABOUT_ORG.test(s) || PRAISE.test(s)
}

/** "an iconic NHL franchise" -> "an NHL franchise"; the rest of the sentence stays. */
function dropPraise(s: string): string {
  return s.replace(new RegExp(`(\\b(?:a|an)\\s+)?${PRAISE.source}`, "gi"), (m: string, art: string | undefined, adj: string) => {
    const rest = m.slice((art ?? "").length).replace(new RegExp(`^${adj}\\s+`, "i"), "")
    if (!art) return rest
    // "an iconic franchise" -> "a franchise"; "an iconic NHL franchise" keeps "an".
    const a = art.trim()
    const fixed = /^[aeiou]/.test(rest) ? "an" : /^[a-z]/.test(rest) ? "a" : a.toLowerCase()
    return `${a[0] === "A" ? fixed[0].toUpperCase() + fixed.slice(1) : fixed} ${rest}`
  })
}

// ── qualifiers ───────────────────────────────────────────────────────────────
//
// "the primary on-site athletics communications contact for NCAA Division I
// events" (Warren Wilson letter, preview 2026-12-09): the resume says
// "Primary athletic communications contact for multiple varsity programs" and,
// on another line, "on-site athletic communications contact". The qualifier
// moved to a role it is not attached to. A qualifier passes only when one
// source line has it together with every content word it describes.
const QUALIFIERS = "primary|lead|sole|senior|chief|head|principal|main"
const QUALIFIER = new RegExp(`\\b(?:a|an|the|as|my|our)\\s+(${QUALIFIERS})\\s+((?:[\\w-]+\\s+){0,5}?)(?=(?:for|at|of|with|in|on|during|to|across|who|that|and|while|from)\\s|[,.;:]|$)`, "gi")
const QUAL_STOP = new Set(["the", "and", "for", "with", "team", "role", "member", "position"])
const qualStem = (w: string) => w.toLowerCase().replace(/s$/, "").slice(0, 5)

/** Qualifiers ("primary", "lead", "sole", "senior") the sources do not attach to that thing. */
export function unsupportedQualifiers(s: string, sources: string): string[] {
  if (!/\b(?:I|my|me)\b/.test(s)) return []
  const lines = String(sources || "").split(/\n|•|(?<=[.!?])\s+/).map((l) => l.toLowerCase())
  const out: string[] = []
  for (const m of s.matchAll(QUALIFIER)) {
    const q = m[1].toLowerCase()
    const heads = (m[2].toLowerCase().match(/[a-z]{3,}/g) ?? []).filter((w) => !QUAL_STOP.has(w)).map(qualStem)
    if (!heads.length) continue
    const backed = lines.some((l) => new RegExp(`\\b${escRe(q)}\\b`).test(l) && heads.every((h) => (l.match(/[a-z]{3,}/g) ?? []).some((w) => qualStem(w) === h)))
    if (!backed) out.push(m[1])
  }
  return out
}

/**
 * A resume bullet rewrite that adds a qualifier the original bullet never had:
 * "Served as on-site athletic communications contact for NCAA Division 1
 * events" became "...acted as the primary communications contact during NCAA
 * Division 1 events" (Positioning, Warren Wilson rerun, dev 2026-12-09).
 */
export function addedQualifiers(before: string, after: string): string[] {
  const had = new Set((String(before || "").toLowerCase().match(/[a-z]+/g) ?? []))
  const out = new Set<string>()
  for (const m of String(after || "").matchAll(new RegExp(`\\b(?:a|an|the|as|my|our)\\s+(${QUALIFIERS})\\b`, "gi"))) {
    if (!had.has(m[1].toLowerCase())) out.add(m[1])
  }
  return [...out]
}

// Every character that means something in a pattern.
const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

function dropQualifier(s: string, word: string): string {
  return s.replace(new RegExp(`(\\b(?:a|an)\\s+)?\\b${escRe(word)}\\s+`, "i"), (m: string, art: string | undefined) => {
    if (!art) return ""
    const rest = s.slice(s.indexOf(m) + m.length)
    const a = art.trim()
    const fixed = /^[aeiou]/i.test(rest) ? "an" : "a"
    return `${a[0] === "A" ? fixed[0].toUpperCase() + fixed.slice(1) : fixed} `
  })
}

// ── 3. the close ─────────────────────────────────────────────────────────────
const GENERIC_CLOSE =
  /\bthank you for (?:your )?(?:time|consideration|considering)|\bthanks for (?:your )?(?:time|considering)|\b(?:at|available at) your (?:earliest )?convenience\b|\blook forward to hearing from you\b|\bI hope to (?:speak|hear) (?:with|from) you\b|\bplease (?:feel free to )?(?:contact|reach) (?:me|out)\b|\bI appreciate (?:your|the) (?:time|consideration)\b|\bthank you for reviewing\b/i

export function isGenericClose(s: string): boolean {
  return GENERIC_CLOSE.test(s)
}

// Vague filler about the job instead of what the posting asks for: "adapt
// efficiently to this internship's operational tools" (Islanders letter,
// browser test 2026-12-09), "the needs of the role". Name the posting's
// actual need, or leave it out.
const VAGUE_JOB =
  /\b(?:this|the|your) (?:internship|role|position|job|team|organization|program|department)['’]s (?:[a-z-]+ )?(?:tools|needs|requirements|demands|goals|objectives|tasks|responsibilities|priorities|operations|systems|processes|platforms|work|environment)\b|\b(?:the|your) (?:[a-z-]+ )?(?:needs|requirements|demands|tools|systems|goals|priorities) of (?:this|the|your) (?:internship|role|position|job|team|organization|program|department)\b/i

export function vagueJobPhrase(s: string): string {
  return s.match(VAGUE_JOB)?.[0] ?? ""
}

// The last paragraph states interest in the role and the next step, a
// conversation, without hedging (Peri, 2026-12-09): "I look forward to
// discussing how I can contribute to the Islanders' community relations team."
const NEXT_STEP =
  /\b(?:look forward to|welcome (?:the|a) (?:chance|opportunity) to|would welcome|eager to|excited to)\b[^.!?]*\b(?:discuss\w*|conversation|talk\w*|speak\w*|meet\w*|interview\w*)\b/i
const HEDGE = /\b(?:I hope|hopefully|perhaps|maybe|might|if (?:given|you|I am|selected)|would be happy|feel free|whenever|should you)\b/i

export function isNextStepSentence(s: string): boolean {
  return NEXT_STEP.test(s) && !HEDGE.test(s) && !GENERIC_CLOSE.test(s)
}

/**
 * A new paragraph after the first body paragraph: after the opener, never
 * before it or after a "Dear ..." line or sign-off the letter may still carry
 * (Panthers base letter, dev 2026-12-09: the dated why sentence went in
 * ahead of the opener).
 */
export function insertAfterOpener(letter: string, paragraph: string): string {
  const paras = String(letter || "").split(/\n\s*\n/)
  const opener = bodyParas(letter)[0]
  const at = opener ? paras.findIndex((p) => p.trim() === opener) : -1
  paras.splice(at >= 0 ? at + 1 : paras.length, 0, paragraph)
  return paras.join("\n\n")
}

/** Whether the letter's last body paragraph has the next-step sentence. */
export function hasNextStep(letter: string): boolean {
  const paras = bodyParas(letter)
  return sentences(paras[paras.length - 1] ?? "").some(isNextStepSentence)
}

// "Intern, Community Relations" -> "Community Relations internship";
// "Florida Panthers 2027 Summer Internship Program" (company Florida
// Panthers) -> "2027 Summer Internship Program".
function rolePhrase(title: string, company: string): string {
  let t = String(title || "").replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim()
  if (company) t = t.replace(new RegExp(`^${company.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s+`, "i"), "")
  const intern = t.match(/^Intern(?:ship)?\s*[,:-]\s*(.+)$/i)
  if (intern) t = `${intern[1].trim()} internship`
  // "in the Assistant Director of Athletics / Director of Athletic
  // Communications." is not a sentence (prod 2026-12-09): a bare job title
  // needs a noun after it. One that already ends on one keeps its words.
  if (t && !ROLE_NOUN_END.test(t)) t = `${t} role`
  return t
}

const ROLE_NOUN_END = /\b(?:internship|internships|program|programme|role|position|fellowship|apprenticeship|rotation|co-op|opportunity)\.?$/i

/**
 * The next-step sentence code adds when the retry still left it out:
 * "I look forward to discussing how I can contribute to the New York
 * Islanders as part of the Community Relations internship."
 */
export function nextStepSentence(company: string, title: string): string {
  const c = String(company || "").trim()
  if (!c) return "I look forward to discussing how I can contribute to your team."
  // "the New York Islanders", "USA Hockey"
  const org = /\s/.test(c) && /s$/.test(c) && !/^the /i.test(c) ? `the ${c}` : c
  const role = rolePhrase(title, c)
  return `I look forward to discussing how I can contribute to ${org}${role ? ` in the ${role}` : ""}.`
}

/**
 * The letter with the next-step sentence as its last paragraph: a hedged
 * one ("I hope to discuss...") is replaced, a missing one added.
 */
export function addNextStep(letter: string, company: string, title: string): string {
  if (hasNextStep(letter)) return letter
  // Added after the body, not after a sign-off the base letter carried
  // (frameLetter cuts from the sign-off down, and took the sentence with it).
  let out = letterBody(letter)
  for (const s of sentences(out)) if (NEXT_STEP.test(s) && !isNextStepSentence(s)) out = out.replace(s, "")
  out = out.split(/\n{2,}/).map((p) => p.replace(/[ \t]{2,}/g, " ").trim()).filter(Boolean).join("\n\n")
  return `${out}\n\n${nextStepSentence(company, title)}`
}

// ── 7. the first sentence ────────────────────────────────────────────────────
const OPENER_PHRASES: Array<[RegExp, string]> = [
  [/\bI am writing to express my (?:strong |sincere )?interest in\b/i, "I am pursuing"],
  [/\bI want to express my interest in\b/i, "I am pursuing"],
  [/\b(?:I am|I['’]m) (?:very |so |truly )?excited to apply (?:for|to)\b/i, "I am pursuing"],
  [/\b(?:I am|I['’]m) (?:very |so |truly )?excited (?:about|by)\b/i, "I am drawn to"],
  [/\b(?:I am|I['’]m) (?:very |so |truly )?excited to\b/i, "I look forward to the chance to"],
  [/\bI(?: would|['’]d) like to apply (?:for|to)\b/i, "I am pursuing"],
  [/\bI(?: am|['’]m) applying (?:for|to)\b/i, "I am pursuing"],
  [/\bI(?: am|['’]m) (?:very |really |particularly |especially )?interested in\b/i, "I am drawn to"],
  [/\bPlease accept (?:this letter|my application)(?: as my application)?(?: for)?\b/i, "I am pursuing"],
]

export function openerPhrase(s: string): RegExp | null {
  return OPENER_PHRASES.find(([re]) => re.test(s))?.[0] ?? null
}

export function fixOpener(s: string): string {
  let out = s
  for (const [re, to] of OPENER_PHRASES) out = out.replace(re, to)
  return out
}

// ── 4. education in the opener ───────────────────────────────────────────────
const SCHOOL = /\b(?:universit(?:y|ies)|college|institute|school)\b|\b[A-Z]{2,5}\b(?= (?:senior|junior|student|graduate))/i
const GRAD_PLAN = /\b(?:graduate (?:study|studies|school|degree|program)|master['’]?s|mba|ph\.?d)\b/i

/** Missing pieces of the education status in the first sentence. Empty when it is all there. */
export function educationGaps(first: string, sources: string): string[] {
  const out: string[] = []
  if (!SCHOOL.test(first)) out.push("school and degree")
  if (GRAD_PLAN.test(sources) && !GRAD_PLAN.test(first)) out.push("graduate school plans")
  return out
}

/**
 * The grad plan the retry still left out (USA Hockey letter without a base,
 * 2026-12-09, twice), in the sources' own words: "goal of pursuing graduate
 * study in sports management" gives "graduate study in sports management".
 * Added to an "As a ..., I ..." opener before its ", I"; any other opener
 * stays as the retry left it.
 */
export function addGradPlan(first: string, sources: string): string {
  const plan = String(sources || "").match(/\b(?:graduate (?:study|studies|school|degree|program)|master['’]?s(?: degree)?|mba)(?: in [A-Za-z][A-Za-z &]{0,40}?)?(?=[.,;]|\s+and\b|\s*$)/im)?.[0]
  const at = first.search(/,\s+I\b/)
  if (!plan || at < 0 || !/^As (?:a|an)\b/.test(first)) return first
  return `${first.slice(0, at)}, with plans for ${plan.trim()}${first.slice(at)}`
}

// ── 5. a dated "why this job" sentence ───────────────────────────────────────
const MONTHS = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?"
const MONTH_YEAR = new RegExp(`\\b(${MONTHS})\\.?\\s+(\\d{4})\\b`, "gi")
const monthKey = (m: string) => m.toLowerCase().slice(0, 3)

/** Month-year dates in the resume, intake or base letter ("sep 2026"). */
// "08/2025", "8-2025": a resume that writes its dates in numbers had no dates
// as far as rule 5 knew, so the rule passed with no why sentence at all
// (Warren Wilson letter, preview 2026-12-09).
const NUM_MONTH_YEAR = /\b(0?[1-9]|1[0-2])\s*[/.-]\s*((?:19|20)\d{2})\b/g
const MONTH_KEYS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]

function datesIn(text: string): Set<string> {
  const out = new Set<string>()
  for (const m of String(text || "").matchAll(MONTH_YEAR)) out.add(`${monthKey(m[1])} ${m[2]}`)
  for (const m of String(text || "").matchAll(NUM_MONTH_YEAR)) out.add(`${MONTH_KEYS[Number(m[1]) - 1]} ${m[2]}`)
  return out
}

export function sourceDates(sources: string): Set<string> {
  return datesIn(sources)
}

/** True when the letter dates an experience with a date from the sources, or the sources have none. */
// The why sentence names the job it is about: a dated sentence that only says
// "Attending the Symposium last November deepened my understanding..." passed
// (USA Hockey letter, 2026-12-09). The date and the job go in one sentence.
// "the Hockey Development Operations internship" counts; "my internship with
// the Ice Hockey Club" is the candidate's own.
const THIS_JOB = /(?<!\b(?:my|our)\s(?:\w+\s){0,2})\b(?:opportunity|role|internship|position|job)\b|\bstands out\b/i

export function hasDatedWhy(letter: string, sources: string): boolean {
  const dates = sourceDates(sources)
  if (!dates.size) return true
  // A month without its year ("last November", "since September") counts when
  // the sources date something in that month.
  const months = new Set([...dates].map((d) => d.split(" ")[0]))
  const bare = new RegExp(`\\b(?:since|in|last|this|during|from)\\s+(${MONTHS})\\b`, "gi")
  const dated = (s: string) =>
    [...s.matchAll(MONTH_YEAR)].some((m) => dates.has(`${monthKey(m[1])} ${m[2]}`)) ||
    [...s.matchAll(bare)].some((m) => months.has(monthKey(m[1])))
  // The date may also be in the sentence right after the one naming the job
  // ("...the internship at USA Hockey... Since September 2026, I have
  // supported...", Peri 2026-12-09), but only when that sentence says why
  // she wants the job and the date follows in the same paragraph. "...adapt
  // efficiently to this internship's operational tools." then a new
  // paragraph "In November 2026, I supported event operations at the
  // Symposium..." passed, connecting to nothing (Islanders letter, dev
  // 2026-12-09).
  return bodyParas(letter).some((p) => {
    const ss = sentences(p)
    return ss.some((s, i) => THIS_JOB.test(s) && (dated(s) || (WHY_JOB.test(s) && i + 1 < ss.length && dated(ss[i + 1]))))
  })
}

// A sentence saying why she wants the job: "I am drawn to...", "stands out",
// "a chance to...", "because...".
const WHY_JOB =
  /\b(?:stands? out|drawn|draws me|interest(?:ed|s)?|appeal\w*|attract\w*|excit\w*|chance to|opportunity to|because|why|fits?|match(?:es)?|connects?|eager|seek\w*|pursu\w*|see (?:the|this))\b/i

// ── 6. the candidate's experience in the posting's words ─────────────────────
//
// The cover letter fact check covered numbers, licenses and tools only. A
// posting word laid over the candidate's own work passed: "I manage
// merchandise sales, coordinate arena lighting and music, and support event
// logistics" (USA Hockey letter, 2026-12-08); the resume says "support
// collegiate hockey game-day operations", "logistics" is the posting's word.
// Checked: what a sentence says the candidate DID, the part before it turns
// to the job ("preparing me to...", "for your..."). A word the posting uses
// and the resume, intake and base letter never do is flagged.

const RELABEL_OK = new Set(
  `about across also within while their these those this that with from into your have more most other such than
  them they were will when where which what work team teams role skills strong ability including support supporting
  ensure ensuring experience experienced hands handson help helped helping daily over during each every events event
  current currently gaining gained valuable well like role roles position internship intern summer fall spring
  season seasons skill program programs multiple various several creating create created providing provide
  provided building build enhancing enhance making required requires essential`.split(/\s+/),
)
const TURN = /,?\s*(?:which|preparing|prepared|equip|equips|equipped|that (?:will|would|prepare)|to help|to bring|to contribute|to support|for your|qualities|skills (?:I|that)|and (?:I am|I'm) (?:eager|ready|confident)|eager|ready to|look forward|this (?:role|internship|position|opportunity|program)|your\b|ambition|goal|career|while (?:expanding|building|learning|growing|developing|deepening))/i
// Any "I <verb>" except wanting, planning or being ("I am eager", "I hope to"):
// "I bring hands-on experience supporting ... event logistics" (dev,
// 2026-12-08) used a verb the first list did not have.
const DID = /\b(?:I|I['’]ve)\s+(?:\w+ly\s+)?(?!(?:am|was|were|want|wanted|hope|plan|look|looking|would|will|can|could|should|seek|wish|aim|believe|feel|know|think|see|appreciate|welcome|thrive|enjoy|value|admire|love|like|am|bring\s+(?:enthusiasm|energy|a\s+passion))\b)[a-z]+\b|\bmy (?:role|work|experience|time) (?:as|at|with|in)\b/

const stem5 = (w: string) => w.toLowerCase().replace(/['’]s$/, "").replace(/s$/, "").slice(0, 5)
function stems(text: string): Set<string> {
  const out = new Set<string>()
  for (const w of String(text || "").toLowerCase().match(/[a-z]{3,}/g) ?? []) out.add(stem5(w))
  return out
}

// Work the candidate is often credited with when the resume shows something
// smaller: flagged in what the candidate did when the resume, intake and base
// letter never say it, whether or not the posting does ("Volunteering at the
// Symposium involved ... logistics coordination", Islanders letter,
// 2026-12-08: the resume says welcomed attendees and gave seating guidance).
const INFLATED = /\b(?:logistic(?:s|al)?|budget(?:s|ing)?|forecast(?:s|ing)?|analytics|fundrais(?:ing|ed|er)|sponsorships?|partnerships?|marketing|campaigns?|recruit(?:ing|ed|ment)|onboarding|procurement|vendors?|contracts?|negotiat\w*|ticketing|scouting|compliance|inventory|payroll|crm)\b/gi

// Stretches with no posting word to catch them, checked anywhere in a sentence
// about the candidate ("I am comfortable troubleshooting ... and operational
// oversight", "During my time coordinating operations at Dogtown", USA Hockey
// letters, 2026-12-08). Each is fine when the resume, intake or base letter
// says it: the second pattern is what the sources must contain.
const INFLATED_PHRASES: [RegExp, RegExp][] = [
  [/\boperational oversight\b/i, /\boperational oversight\b/i],
  [/\btroubleshoot\w*/i, /\btroubleshoot/i],
  [/\bcoordinat\w* (?:the )?operations\b/i, /\bcoordinat\w* (?:the )?operations\b/i],
]

// A sentence about the candidate: "I", "my" or "me" in it, or it starts on her
// background ("This experience gave me...", "These roles...").
const ABOUT_CANDIDATE =
  /\b(?:I|my|me)\b|^(?:This|That|These|Those|Such|Both)\s+(?:[\w-]+\s+)?(?:experiences?|background|training|roles?|work|responsibilit(?:y|ies)|skills?)\b|^[A-Z][a-z]+ing\b/

// Where a sentence starts on what the candidate did: "I <verb>", "my role
// as", or a sentence-initial "-ing" ("Volunteering at ...", "Having supported").
function didStart(s: string): number {
  if (/^[A-Z][a-z]+ing\b/.test(s)) return 0
  return s.search(DID)
}

export function findExperienceRelabels(letter: string, src: { profile: string; job: string }): ClaimViolation[] {
  const profile = stems(src.profile)
  const job = stems(src.job)
  const out: ClaimViolation[] = []
  const seen = new Set<string>()
  for (const s of sentences(letter)) {
    // The inflated words and phrases: the whole of every sentence about the
    // candidate, "prepared me to manage ... logistics" included, and
    // sentences that start "This experience..." (Peri, 2026-12-09). Not the
    // job's own work: "support your event logistics", "USA Hockey's camp
    // logistics".
    if (ABOUT_CANDIDATE.test(s)) {
      const theJobs = (at: number) => /(?:\b(?:your|their|its)\s+(?:[\w-]+\s+){0,2}|['’]s\s+(?:[\w-]+\s+){0,2})$/i.test(s.slice(0, at))
      for (const [said, source] of INFLATED_PHRASES) {
        const m = s.match(said)
        if (!m || m.index == null || theJobs(m.index) || source.test(src.profile) || seen.has(m[0].toLowerCase())) continue
        seen.add(m[0].toLowerCase())
        // The word checks below do not flag the same word again.
        for (const w of m[0].toLowerCase().split(/\s+/)) seen.add(stem5(w))
        out.push({ kind: "relabel", claim: m[0], sentence: s })
      }
      for (const m of s.matchAll(INFLATED)) {
        const st = stem5(m[0].toLowerCase())
        if (m.index == null || theJobs(m.index) || profile.has(st) || seen.has(st)) continue
        seen.add(st)
        out.push({ kind: "relabel", claim: m[0], sentence: s })
      }
    }
    const at = didStart(s)
    if (at < 0) continue
    const rest = s.slice(at)
    const cut = rest.search(TURN)
    const did = cut > 0 ? rest.slice(0, cut) : rest
    // Names (the company, a team) are not activities.
    const plain = did.replace(/\b[A-Z][\w&'’.-]*/g, " ").toLowerCase()
    for (const w of plain.match(/[a-z]{4,}/g) ?? []) {
      if (RELABEL_OK.has(w)) continue
      const st = stem5(w)
      if (profile.has(st) || !job.has(st) || seen.has(st)) continue
      seen.add(st)
      out.push({ kind: "relabel", claim: w, sentence: s })
    }
  }
  return out
}

// ── 8. the subject ───────────────────────────────────────────────────────────
//
// "As a senior at the University of Florida..., this internship caught my
// attention" makes the internship the senior (USA Hockey letter, 2026-12-08),
// and so does "Having supported hockey events since 2026, this opportunity
// stands out". A sentence that opens with "As a/an ..." or "Having ..." goes
// on with "I".
const SUBJECT_LEAD = /^(?:As (?:a|an)\b(?! result\b| reminder\b)|Having\b|Being\b)/
// Where the main clause starts when it is not "I": ", this internship ...".
const OTHER_SUBJECT = /,\s+(?=(?:this|that|these|the|it|such|my|your)\b)/

export function isDanglingOpener(s: string): boolean {
  return SUBJECT_LEAD.test(s) && !/,\s+I\b/.test(s)
}

/**
 * "As a senior at X, this internship caught my attention" -> "I am a senior
 * at X, and this internship caught my attention"; "Having supported Y since
 * 2026, this opportunity stands out" -> "I have supported Y since 2026, and
 * this opportunity stands out". Left as is when the main clause is not found.
 */
export function fixDanglingOpener(s: string): string {
  const m = s.match(OTHER_SUBJECT)
  if (m?.index == null) return s
  const lead = s.slice(0, m.index)
  const rest = s.slice(m.index + m[0].length)
  let i: string
  if (/^As (?:a|an)\b/.test(lead)) i = lead.replace(/^As /, "I am ")
  else if (/^Having\b/.test(lead)) i = lead.replace(/^Having /, "I have ")
  else i = lead.replace(/^Being /, "I am ")
  return `${i}, and ${rest}`
}

// ── all of it ────────────────────────────────────────────────────────────────

export function findLetterRuleViolations(
  letter: string,
  src: { profile: string; job: string },
): ClaimViolation[] {
  const out: ClaimViolation[] = []
  const first = firstSentence(letter)
  if (first && openerPhrase(first)) out.push({ kind: "status", claim: RULE.opener, sentence: first })
  // Every candidate, not only students (Peri, 2026-12-09): graduates and
  // experienced candidates give school and degree in the first sentence too.
  const eduGaps = first ? educationGaps(first, src.profile) : []
  if (eduGaps.length) out.push({ kind: "status", claim: `${RULE.education} (missing: ${eduGaps.join(", ")})`, sentence: first })
  for (const p of bodyParas(letter)) {
    for (const s of sentences(p)) {
      if (isDanglingOpener(s)) out.push({ kind: "status", claim: RULE.subject, sentence: s })
      if (isGapSentence(s, src.job)) out.push({ kind: "status", claim: RULE.gap, sentence: s })
      else if (isCompanySentence(s)) out.push({ kind: "status", claim: RULE.company, sentence: s })
      else if (isGenericClose(s)) out.push({ kind: "status", claim: RULE.close, sentence: s })
      for (const q of unsupportedQualifiers(s, src.profile)) out.push({ kind: "status", claim: `${RULE.qualifier}: "${q}"`, sentence: s })
      const vague = vagueJobPhrase(s)
      if (vague) out.push({ kind: "status", claim: `${RULE.vague}: "${vague}"`, sentence: s })
    }
  }
  if (!hasNextStep(letter)) out.push({ kind: "status", claim: RULE.nextStep, sentence: "" })
  if (!hasDatedWhy(letter, src.profile)) {
    out.push({ kind: "status", claim: `${RULE.why} (dates in the resume: ${[...sourceDates(src.profile)].join(", ")})`, sentence: "" })
  }
  out.push(...findExperienceRelabels(letter, src))
  return out
}

/**
 * Repairs what the retry left. Gap sentences keep their strength clause;
 * company, "aligns with" and generic-close sentences go; a forbidden opener
 * phrase is replaced; a missing grad plan is added from the sources
 * (addGradPlan). School and degree, and the dated why sentence, cannot be made
 * up in code: they stay as the retry left them (logged by the route).
 */
export function fixLetterRules(letter: string, vs: ClaimViolation[], sources = "", job = ""): string {
  let out = String(letter || "")
  for (const v of vs) {
    if (!v.sentence || !out.includes(v.sentence)) continue
    if (v.claim === RULE.opener) out = out.replace(v.sentence, fixOpener(v.sentence))
    else if (v.claim === RULE.subject) out = out.replace(v.sentence, fixDanglingOpener(v.sentence))
    else if (v.claim === RULE.gap) out = out.replace(v.sentence, gapRepair(v.sentence, job))
    // Praise alone: only the adjective goes.
    else if (v.claim === RULE.company && !ALIGN.test(v.sentence) && !ABOUT_ORG.test(v.sentence)) out = out.replace(v.sentence, dropPraise(v.sentence))
    else if (v.claim === RULE.company) out = out.replace(v.sentence, dropAlignClause(v.sentence))
    else if (v.claim === RULE.close) out = out.replace(v.sentence, "")
    // Only the qualifier goes: "the primary on-site contact" -> "the on-site contact".
    else if (v.claim.startsWith(RULE.qualifier)) {
      const word = v.claim.match(/"([^"]+)"$/)?.[1]
      if (word) out = out.replace(v.sentence, dropQualifier(v.sentence, word))
    }
  }
  // Last, on the first sentence as the fixes above left it.
  if (vs.some((v) => v.claim.startsWith(RULE.education) && v.claim.includes("graduate school plans"))) {
    const first = firstSentence(out)
    if (first) out = out.replace(first, addGradPlan(first, sources))
  }
  return out
    .split(/\n{2,}/)
    .map((p) => p.replace(/[ \t]{2,}/g, " ").replace(/ +\n/g, "\n").trim())
    .filter(Boolean)
    .join("\n\n")
}

// ── greeting and sign-off ────────────────────────────────────────────────────

const GREETING_LINE = /^\s*(?:dear|to whom|hello|hi|greetings)\b/i
const SIGNOFF_LINE = /^\s*(?:sincerely|best|best regards|kind regards|warm regards|regards|warmly|respectfully|thank you|thanks|cheers|with gratitude|yours truly)[,.!]?\s*$/i

/**
 * Every letter, base or not, opens "Dear Hiring Manager," and closes
 * "Sincerely," with the client's name (Peri, 2026-12-09). Any greeting or
 * sign-off the model or the base letter carried is replaced.
 */
export function frameLetter(letter: string, name: string): string {
  return `Dear Hiring Manager,\n\n${letterBody(letter)}\n\nSincerely,${name.trim() ? `\n${name.trim()}` : ""}`
}

/** The letter without its greeting line and sign-off. */
export function letterBody(letter: string): string {
  const lines = String(letter || "").trim().split("\n")
  while (lines.length && (!lines[0].trim() || GREETING_LINE.test(lines[0]))) lines.shift()
  for (let i = lines.length - 1; i >= Math.max(0, lines.length - 6); i--) {
    if (SIGNOFF_LINE.test(lines[i])) {
      lines.length = i
      break
    }
  }
  return lines.join("\n").trim()
}
