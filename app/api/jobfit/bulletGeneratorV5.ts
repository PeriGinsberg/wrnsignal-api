/**
 * bulletGeneratorV5.ts
 * Drop into: app/api/jobfit/bulletGeneratorV5.ts
 *
 * AI-powered bullet renderer. Replaces the deterministic V4 templates with
 * Claude-generated, specific, actionable, personalized bullets.
 *
 * Returns the same shape as V4 ({ why, risk, renderer_debug })
 * PLUS why_structured, risk_structured, cover_letter_strategy,
 * positioning_strategy, and networking_strategy. All three strategy fields
 * are null on Pass decisions (where application strategy is incoherent —
 * the user shouldn't apply).
 */

import type { EvalOutput } from "./signals"
import { segmentJobText } from "./extract"

import { noEmDashesDeep } from "../../../lib/text/noEmDash"
import { findUnsupportedClaims, findSkillsInRoles, SKILL_RULE, findImportedJobTerms, quotedPhrases, removeClaimPhrases, findActivityRenames, removeActivityRenames, useCompanyName, findRiskClaims, riskLackText, fixDegreeStatus, degreeStatusBlock, describeViolations, FACT_RULE, type ClaimViolation } from "../_lib/factCheck"

// ─── Output types ─────────────────────────────────────────────────────────────

export interface WhyBullet {
  keyword: string
  lead: string
  connection: string
  action: string
}

// v5.1 — field rename, see bullet-quality-investigation.md §3.2
export interface RiskBullet {
  keyword: string
  gap: string                // one sentence, named clearly without hedge
  adjacent_evidence: string  // one or two sentences, secondary support; may be empty string if no adjacent evidence exists
  severity: "low" | "medium" | "high"
}

export interface CoverLetterStrategy {
  open_with: string
  lead_signal: string
  address_gap: string | null
  tone: string
}

export interface NetworkingStrategy {
  /** Who to reach at this company — seniority and function specific to this role. One sentence, max 25 words. */
  target_contacts: string
  /** What to lead with in the first message, anchored on the same lead_signal as cover_letter_strategy. One sentence, max 25 words. */
  outreach_angle: string
}

export interface PositioningStrategy {
  /** Which specific existing resume section/experience to lead with for this role. One sentence, max 25 words. */
  lead_section: string
  /** How to reframe that section's language to mirror the JD's own keywords, anchored on the same lead_signal as cover_letter_strategy. One to two sentences, max 40 words. */
  reframe: string
}

export interface V5Output {
  /** Formatted strings — backward-compatible with every V4 consumer */
  why: string[]
  risk: string[]
  /** Structured objects for the frontend and cover letter route */
  why_structured: WhyBullet[]
  risk_structured: RiskBullet[]
  /** Null on Pass decisions, or when the model returned a malformed/missing object for a non-Pass decision. */
  cover_letter_strategy: CoverLetterStrategy | null
  /** Null on Pass decisions, or when the model returned a malformed/missing object for a non-Pass decision. */
  positioning_strategy: PositioningStrategy | null
  /** Null on Pass decisions, or when the model returned a malformed/missing object for a non-Pass decision. */
  networking_strategy: NetworkingStrategy | null
  renderer_debug: {
    renderer_stamp: string
    model: string
    decision: string
    why_count: number
    risk_count: number
    prompt_tokens?: number
    completion_tokens?: number
    latency_ms?: number
  }
}

// ─── Constants ────────────────────────────────────────────────────────────────

export const RENDERER_V5_STAMP =
  "RENDERER_V5_STAMP__2026_03__AI_BULLET_RENDERER__CLAUDE"

// Use Haiku for speed + cost. Swap to "claude-sonnet-4-5" for higher quality.
const MODEL = "claude-haiku-4-5-20251001"

// ─── Prompt ───────────────────────────────────────────────────────────────────

// Current-date anchor for the prompt: "July 2026 (2026-07)". Gives the model a
// reference point so it never reads a past graduation date as future.
function currentDateLabel(): string {
  const d = new Date()
  const months = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
  ]
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0")
  return `${months[d.getUTCMonth()]} ${d.getUTCFullYear()} (${d.getUTCFullYear()}-${mm})`
}

// ─── Risk grounding ──────────────────────────────────────────────────────────
//
// The model writes risk bullets ONLY for the engine's risk codes, one each,
// and each bullet names the code it explains. Told this in the prompt alone,
// it wrote its own risks from the posting text instead: "no SQL or cloud
// tools that FOX's BI team likely uses" on a posting that asks for neither
// (prod run 378022a7; 30 of 645 runs since Sept 1 had more risks than codes).
// So the ids are checked in code and anything unmatched is dropped.

// Not given to the model. RISK_LIMITED_MATCH_EVIDENCE says the engine found
// little to match, and its own wording already reaches the user through
// risk_flags; a model asked to explain it fills the gap with requirements
// the posting never states.
const WRITER_SKIPPED_RISK_CODES = new Set(["RISK_LIMITED_MATCH_EVIDENCE"])

// A gap is a fact about the posting or the profile, never a guess.
const SPECULATIVE_GAP = /\b(likely|probably|typically|presumably|may use|might use|tends? to)\b/i

export function writerRisks(out: EvalOutput): Array<Record<string, unknown> & { risk_id: string }> {
  const codes: any[] = out.risk_codes ?? []
  // The engine raises a missing tool twice: RISK_MISSING_TOOLS ("Posting lists
  // salesforce as required.") and RISK_MISSING_PROOF ("salesforce tool
  // usage"). One code per bullet would then say the same gap twice.
  const missingTools = codes.filter((c) => c?.code === "RISK_MISSING_TOOLS").map((c) => String(c.job_fact ?? "").toLowerCase())
  const sameToolTwice = (c: any) => {
    const m = c?.code === "RISK_MISSING_PROOF" && /^(.+) tool usage$/i.exec(String(c.job_fact ?? "").trim())
    return !!m && missingTools.some((f) => f.includes(m[1].toLowerCase()))
  }
  const kept = codes.filter((c: any) => !WRITER_SKIPPED_RISK_CODES.has(c?.code) && !sameToolTwice(c))
  // The preferred-tools note (low) is a footnote, never the only thing a
  // client reads (C024: "the only bullet we got was needing R").
  const isPreferredToolNote = (c: any) => c?.code === "RISK_MISSING_TOOLS" && c?.severity === "low"
  const onlyNote = !(out.why_codes ?? []).length && kept.every(isPreferredToolNote)
  return kept
    .filter((c: any) => !(onlyNote && isPreferredToolNote(c)))
    .map((c: any, i: number) => ({ risk_id: `R${i + 1}`, ...c }))
}

// The engine does not yet detect every stated requirement ("strong sports
// betting knowledge", "experience with a CMS"). The writer may add up to this
// many risks beyond the codes, but only for a requirement it quotes word for
// word from the posting, and never for one the posting calls optional.
const MAX_QUOTED_RISKS = 2
const OPTIONAL_LINE = /\b(a plus|plus\b|preferred|nice[- ]to[- ]have|not required|bonus|ideally|you('ll| will) learn|exposure to|familiarity with .{0,40} helpful)/i

// Requirement sections whose header makes them wishes, not requirements.
const SOFT_SECTION_HEADER = /preferred|nice|bonus|plus|ideal|standing out|successful|desired|additional/i

const squash = (s: string) => s.toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim()

/**
 * The posting line holding `quote`, when that line sits in a stated
 * requirements section. Null otherwise: a duty ("track earned media") is what
 * an intern will learn, not a requirement they lack, and a "Successful
 * students have" list is a wish list (prod runs 9875d6c0, 378022a7).
 */
function requiredLineQuoted(jobText: string, quote: string): string | null {
  const q = squash(quote)
  if (q.length < 12) return null
  for (const s of segmentJobText(jobText)) {
    if (s.kind !== "qualifications" || SOFT_SECTION_HEADER.test(s.headerText ?? "")) continue
    for (const line of s.lines) if (squash(line).includes(q)) return line
  }
  return null
}

// Location, work setup and work authorization are heads-ups, never penalties
// (Peri, 2026-10-22). A bullet about them is always low severity; it may quote
// any line of the posting (where the job is, "must be a U.S. citizen", "no
// sponsorship"), since those rarely sit under a requirements header; and one
// per run is enough.
const LOGISTICS_GAP = /\b(relocat\w*|locat(ed|ion)|on-?site|in[- ]office|in person|commut\w*|hybrid|remote|based in|citizen\w*|(visa|immigration) sponsorship|(not|cannot|unable to|no|without) (offer |provide )?sponsor\w*|work authori[sz]ation|authori[sz]ed to work|visa|permanent resident|green card)\b/i
const MAX_LOGISTICS_RISKS = 1

/** The posting line holding `quote`, anywhere in the posting. */
function anyLineQuoted(jobText: string, quote: string): string | null {
  const q = squash(quote)
  if (q.length < 6) return null
  for (const line of jobText.split(/\r?\n/)) if (squash(line).includes(q)) return line
  return null
}

/**
 * Keeps one valid bullet per known risk_id, in the order given, plus up to
 * MAX_QUOTED_RISKS bullets that quote a required line of the posting and one
 * quoted location / work-authorization heads-up. Drops the rest: no id and no
 * verified quote, an unknown or repeated id, or a speculative gap.
 */
export function groundRiskBullets(raw: unknown[], riskIds: string[], jobText = ""): RiskBullet[] {
  const allowed = new Set(riskIds)
  const used = new Set<string>()
  const kept: RiskBullet[] = []
  let quoted = 0
  let logistics = 0
  for (const b of raw) {
    const id = (b as any)?.risk_id
    const quote = (b as any)?.jd_quote
    const isLogistics = isValidRiskBullet(b) && LOGISTICS_GAP.test(b.gap)
    let reason: string | null = null
    let via: "code" | "quote" | "logistics" = "code"
    if (!isValidRiskBullet(b)) reason = riskBulletInvalidReason(b)
    else if (SPECULATIVE_GAP.test(b.gap)) reason = "speculative_gap"
    else if (isLogistics && logistics >= MAX_LOGISTICS_RISKS) reason = "too_many_logistics_risks"
    else if (typeof id === "string" && allowed.has(id)) {
      if (used.has(id)) reason = "risk_id_repeated"
    } else if (typeof quote === "string" && quote.trim()) {
      if (isLogistics) {
        if (!anyLineQuoted(jobText, quote)) reason = "jd_quote_not_in_posting"
        else via = "logistics"
      } else {
        const line = requiredLineQuoted(jobText, quote)
        if (!line) reason = "jd_quote_not_a_stated_requirement"
        else if (OPTIONAL_LINE.test(line) || OPTIONAL_LINE.test(b.gap)) reason = "jd_quote_is_optional"
        else if (quoted >= MAX_QUOTED_RISKS) reason = "too_many_quoted_risks"
        else via = "quote"
      }
    } else reason = "risk_id_not_an_engine_risk"
    if (reason) {
      console.warn("[V5] dropped risk bullet", { reason, bullet: b })
      continue
    }
    if (via === "quote") quoted++
    else if (via === "code") used.add(id)
    if (isLogistics) logistics++
    const { keyword, gap, adjacent_evidence, severity } = b as RiskBullet
    kept.push({ keyword, gap, adjacent_evidence, severity: isLogistics ? "low" : severity })
  }
  return kept
}

function buildPrompt(out: EvalOutput): string {
  const profileText =
    String((out as any).profile_text || (out as any).profileText || "").trim() ||
    "(profile text not provided)"

  const jobText =
    String((out as any).job_text || (out as any).jobText || "").trim() ||
    "(job description not provided)"

  // Engine-computed degree status, passed to the LLM as authoritative ground
  // truth so it never contradicts a completed degree (the "still in school"
  // future-date misread). "unknown" when profile signals are absent.
  const degreeStatus = (out.profile_signals?.degreeStatus as string) ?? "unknown"
  const companyName = String(out.job_signals?.companyName ?? "").trim()

  return `You are a career coach generating JobFit analysis bullets for SIGNAL, a career decision engine for college students.

## STUDENT PROFILE
${profileText}

${degreeStatusBlock(profileText)}

## JOB DESCRIPTION
${jobText}

## WHY MATCH CODES (evidence of fit)
${JSON.stringify(out.why_codes ?? [], null, 2)}

## RISK CODES (gaps or concerns)
${JSON.stringify(writerRisks(out), null, 2)}

## DECISION
${out.decision} (score: ${out.score})

## TODAY'S DATE
${currentDateLabel()}

## DEGREE STATUS (authoritative)
${degreeStatus}

---

## CRITICAL INSTRUCTIONS

### On specificity
- Always address the student directly using "you" and "your". Never use their name or third person.
- Name the employer, metric, or outcome. Never say "your background includes X". Say what you specifically did.
- If the profile_fact mentions a metric, that number MUST appear in the bullet.
- No comma-separated lists inside a sentence. Pick the single strongest detail.
- CRITICAL: Never confuse the two employers in this prompt. The student worked at their past employer(s) named in the STUDENT PROFILE. The company they are applying to is named in the JOB DESCRIPTION. These are always different companies. Never attribute the student's work experience to the target employer, and never say the student worked at the company in the job description.

### On dates and degree status
- DEGREE STATUS above is the engine's ground truth for whether the candidate has completed their degree. You MUST NOT contradict it. If "has_degree", never describe the candidate as still in school, still finishing a degree, or future-dated; a recent completion may be called a "recent grad" but the degree is complete. If "in_progress", treat the degree as not yet finished. If "no_degree" or "unknown", do not assert either way.
- Use TODAY'S DATE as the reference for any temporal phrasing (past vs upcoming, how recent). A date before today is in the past; do not assume a date is in the future without comparing it to today. Do not re-decide degree completion from resume dates; DEGREE STATUS governs that.

### On facts
${FACT_RULE}

${SKILL_RULE}
- This applies to every field: lead, connection, action, and all three strategy objects.
- A why bullet never tells the candidate to emphasize, add or claim something one of your risk bullets says the profile lacks. If a risk says the profile does not show game operations or running a press box, no why bullet may suggest "emphasize game operations support" or "press kit preparation".
- Use the job description's words only where they name the same activity the profile already describes. Never relabel an activity as a different one (reconciling portfolio records is not "daily cashiering"; processing investment subscriptions is not "client onboarding"). Never tell the candidate to name a company, stock, sector, client, or figure the profile does not already name, or to add a quantifier the profile does not show.

### On transferable skills
- Make the translation explicit. Show them their experience in the hiring manager's language.
- Never leave the student to make the connection themselves.

### On length (STRICT)
- WHY bullets: one sentence per field, 20 words max per field.
- Cut every word that doesn't add specific information.

### On action instructions
- Broaden beyond cover letters: can be resume framing, application strategy, interview prep, or networking.
- One specific instruction. Not "highlight this". Tell them exactly what to do, where, and how.
- Never put quoted language in the action instruction. Tell them what to convey, not the exact words to use.

### On risk bullets
- CRITICAL: Risk bullets come from the risk_codes provided, plus the quoted exception below. Never invent risks: no requirement the job description does not state.
- Write at most ONE risk bullet per risk code, and set its risk_id to that code's risk_id.
- You may add at most TWO further risk bullets, only for a requirement listed in the job description's requirements or qualifications section (never a duty from the responsibilities, never a preferred or "successful candidates have" list) that your profile clearly lacks and no risk code covers. The gap must say what that line says, no stronger: "knowledge of X" is not "experience in X". For these, omit risk_id and set jd_quote to the requirement copied word for word from the job description. A bullet with neither a matching risk_id nor an exact jd_quote is discarded, as is one quoting a line that says "a plus", "preferred", "nice to have", or "not required".
- The gap restates that code's job_fact in plain words. Never add a requirement, tool, industry, or years figure the job description does not state. Never guess what the employer uses or typically seeks: no "likely", "probably", "typically", "may use".
- Location, relocation, on-site / hybrid / remote setup, and U.S. citizenship, visa sponsorship or work authorization are heads-ups, never reasons against applying. At most one such bullet, severity "low", worded as something to confirm or plan for, not as a gap in the candidate. For one with no risk_id, set jd_quote to the posting's own words (for example the city, or "must be a U.S. citizen").
- If the job description calls something "a plus", "preferred", "nice to have", "not required", or something you will learn on the job, never describe it as required.
- The gap is the point. Name the gap clearly in one sentence. State it as a direct concern, not as setup for a bridge. Do not soften with hedge words ("a bit," "somewhat," "may be challenging"). Do not bury it inside a long sentence describing evidence.
- After naming the gap, give adjacent evidence as secondary support. One or two sentences. This is context the student can use when deciding whether to apply and how to address the gap. It is not a rebuttal of the gap.
- CRITICAL: adjacent_evidence must cite only evidence that actually appears in the profile text. Never say "you likely did X" or "you probably Y". Only reference what is explicitly stated. Never interpret biographical facts as proof of disposition (e.g. do not interpret a study abroad semester as "geographic flexibility").
- If there is no adjacent evidence in the profile, set adjacent_evidence to an empty string. Do not pad with general competence claims or generic encouragement.
- Word limits: gap = max 25 words. adjacent_evidence = max 50 words.
- Do not use the phrases "however," "that said," "still," or "but" as the first word of adjacent_evidence. The space-join already provides separation; explicit connectors signal rebuttal and undermine the diagnostic frame.

### Examples (Risk bullets in the target voice)

GOOD (hard skill gap):
{
  "keyword": "NO PROGRAMMING EXPERIENCE",
  "gap": "This role requires Python, Java, C++, or Scala, and your profile shows no coding projects or technical coursework.",
  "adjacent_evidence": "Your AI Academy enrollment shows openness to technical learning, but it does not substitute for hands-on programming experience.",
  "severity": "high"
}

GOOD (soft fit concern):
{
  "keyword": "VALUES MISALIGNMENT",
  "gap": "This company is heavily profit-driven, which may not align with the values your work history suggests.",
  "adjacent_evidence": "You have spent years on nonprofit and advocacy-focused work, including unpaid volunteer experience, a pattern, not a coincidence.",
  "severity": "medium"
}

GOOD (no adjacent evidence):
{
  "keyword": "CLOUD ENGINEERING GAP",
  "gap": "This role requires specialized GCP cloud engineering knowledge, which is absent from your profile.",
  "adjacent_evidence": "",
  "severity": "high"
}

BAD, gap buried (do not do this):
{
  "gap": "Your work history shows a strong nonprofit and advocacy focus, including sustained volunteer commitment.",
  "adjacent_evidence": "If this company is profit-driven, the cultural fit may not be ideal."
}
(The gap field describes evidence, not the gap. The gap is in adjacent_evidence. This is the inversion the v1 fix exists to eliminate.)

### On voice and tone
- Write like a sharp advisor talking directly to the student, not like a bot generating output.
- Vary your sentence structure across bullets. Don't start every lead the same way.
- The connection sentence should feel like an insight, not a label.
- The action should feel like advice from someone who knows hiring, not a checklist item.

### On punctuation (absolute)
- Do NOT use em dashes or en dashes (the characters — and –) anywhere in your output: not in lead, connection, action, gap, adjacent_evidence, or any cover_letter_strategy, positioning_strategy, or networking_strategy string. Use a period, comma, colon, or parentheses instead. This is a hard style rule with no exceptions.

### On cover letter, positioning, and networking strategy
- CRITICAL: If the input DECISION is "Pass", you MUST return null for ALL THREE: cover_letter_strategy, positioning_strategy, and networking_strategy. The user should NOT apply, so application strategy is incoherent. All three fields must be the literal JSON null, not empty objects, not placeholder strings.
- LEAD SIGNAL ANCHOR: cover_letter_strategy.lead_signal, positioning_strategy.reframe, and networking_strategy.outreach_angle MUST all anchor on the SAME match_key: the top why_code's match_key. The candidate's strongest qualification is the through-line across all three assets (cover letter, resume positioning, networking). Do not pick a different qualification for any of them.
- cover_letter_strategy.address_gap: must address one of the risk_bullets you wrote, by that bullet's own subject (for a licensing risk, the license; for a tool risk, the tool). It must never state or imply that the candidate already has what that risk says is missing: say how to acknowledge the gap honestly and what adjacent evidence to point to. If risk_bullets is empty, address_gap is null.
- positioning_strategy.lead_section: name a SPECIFIC existing resume section or role from the STUDENT PROFILE: name the employer or section title (e.g. "Lead with your Investments Internship at FSU Foundation", "Lead with the Hearts for Healthcare partnership work"). One sentence, max 25 words. Forbid generic phrasing: no "your strongest experience," "your relevant background."
- positioning_strategy.reframe: a specific reframing instruction that uses the JOB DESCRIPTION's own keywords to relabel the candidate's existing bullets, only where a keyword names the same activity the bullet already describes (see On facts). Every word of a new name must already describe that bullet's work: never rename one activity as a different one (account reconciliation is not "account maintenance"; reconciling accounts is not "account management"). Anchor on the lead_signal. One to two sentences, max 40 words.${companyName ? `
- In positioning_strategy, name the hiring company only as "${companyName}". Never use another name the posting mentions (a parent firm, affiliate, or abbreviation).` : ""}
- networking_strategy.target_contacts must reference seniority, function, or team specific to THIS role. Pull from the JOB DESCRIPTION body and from job_signals (function_tags, isSeniorRole, jobFamily, salesSubFamily). Forbid generic phrasing: no "alumni network," "LinkedIn connections," "people at the company," "industry professionals." Must name a role type and team context (e.g., "engineering managers and recent hires on the platform team," "senior product designers in the consumer org," "directors of investor relations at mid-market PE firms").
- networking_strategy.outreach_angle: one sentence, anchored on the lead_signal. Max 25 words.
- IMPORTANT: Adding positioning_strategy and networking_strategy must NOT cause why_bullets, risk_bullets, or cover_letter_strategy to be shortened. Each section must remain at the length specified above. Do not reduce field counts or word counts in earlier sections to make room.

---

## OUTPUT FORMAT
Respond ONLY with valid JSON. No preamble, no markdown fences, no commentary.

CRITICAL: Each risk bullet carries either the risk_id of a risk code above, or a jd_quote copied word for word from a required line of the job description (at most two of those). If risk_codes is empty and nothing stated as required is missing, return "risk_bullets": []. Never invent risks.

CRITICAL: If the DECISION is "Pass", you MUST return null for ALL THREE: cover_letter_strategy, positioning_strategy, and networking_strategy (literal JSON null, not empty objects). The user shouldn't apply.

{
  "why_bullets": [
    {
      "keyword": "3-5 WORD ALL-CAPS LABEL",
      "lead": "One sentence naming the specific employer, role, outcome, or metric from their profile.",
      "connection": "One sentence connecting that specific experience to the job requirement, using the job's own language.",
      "action": "One concrete instruction: exactly what to do, where, and how."
    }
  ],
  "risk_bullets": [
    {
      "risk_id": "The risk_id of the one risk code this bullet explains, e.g. R1",
      "jd_quote": "Only on a bullet with no risk_id: the stated requirement, copied word for word from the job description",
      "keyword": "3-5 WORD ALL-CAPS LABEL",
      "gap": "One sentence naming the gap directly. The gap is the point of this bullet.",
      "adjacent_evidence": "Zero to two sentences of secondary support from the profile. Empty string if no adjacent evidence exists.",
      "severity": "low | medium | high"
    }
  ],
  "cover_letter_strategy": {
    "open_with": "Specific experience or metric to open the cover letter with",
    "lead_signal": "The match_key from the top why_code",
    "address_gap": "Specific gap to address and how, or null if no risks",
    "tone": "One short phrase"
  },
  "positioning_strategy": {
    "lead_section": "Which specific existing resume section/experience to lead with for this role (name the employer or section title). One sentence, max 25 words.",
    "reframe": "How to relabel that section's bullets using the JD's own keywords, anchored on the same lead_signal as cover_letter_strategy. One to two sentences, max 40 words."
  },
  "networking_strategy": {
    "target_contacts": "Specific role type, seniority, and team context (e.g. 'senior product designers in the consumer org'). One sentence, max 25 words.",
    "outreach_angle": "What to lead with in the first message, anchored on the same lead_signal as cover_letter_strategy. One sentence, max 25 words."
  }
}
`
}

// ─── Formatters (structured → string for backward compat) ────────────────────

function formatWhyBullet(b: WhyBullet): string {
  return b.lead + " " + b.connection + " -> " + b.action
}

function formatRiskBullet(b: RiskBullet): string {
  if (!b.adjacent_evidence) return b.gap
  return b.gap + " " + b.adjacent_evidence
}

// ─── Validators for nullable strategy fields ─────────────────────────────────
// Both strategy fields are nullable (Pass-skip) and may also be missing or
// malformed in the model response. These helpers return true only if every
// required sub-field is a non-empty string. address_gap on
// cover_letter_strategy is allowed to be null per its type contract.

function isValidCoverLetterStrategy(s: any): s is CoverLetterStrategy {
  if (s == null || typeof s !== "object") return false
  if (typeof s.open_with !== "string" || s.open_with.length === 0) return false
  if (typeof s.lead_signal !== "string" || s.lead_signal.length === 0) return false
  if (typeof s.tone !== "string" || s.tone.length === 0) return false
  // address_gap may be null; only reject if explicitly the wrong type
  if (s.address_gap != null && typeof s.address_gap !== "string") return false
  return true
}

function isValidNetworkingStrategy(s: any): s is NetworkingStrategy {
  if (s == null || typeof s !== "object") return false
  if (typeof s.target_contacts !== "string" || s.target_contacts.length === 0) return false
  if (typeof s.outreach_angle !== "string" || s.outreach_angle.length === 0) return false
  return true
}

function isValidPositioningStrategy(s: any): s is PositioningStrategy {
  if (s == null || typeof s !== "object") return false
  if (typeof s.lead_section !== "string" || s.lead_section.length === 0) return false
  if (typeof s.reframe !== "string" || s.reframe.length === 0) return false
  return true
}

// Bullet validators. Same purpose as the strategy validators above: gate
// model output against the shape contract before it reaches the formatters,
// where missing fields silently coerce to the string "undefined" and surface
// in the UI as "-> undefined". Non-empty string check only — content
// quality is the eval rubric's job, not a runtime guard.

function isValidWhyBullet(b: any): b is WhyBullet {
  if (b == null || typeof b !== "object") return false
  if (typeof b.keyword !== "string" || b.keyword.length === 0) return false
  if (typeof b.lead !== "string" || b.lead.length === 0) return false
  if (typeof b.connection !== "string" || b.connection.length === 0) return false
  if (typeof b.action !== "string" || b.action.length === 0) return false
  return true
}

function isValidRiskBullet(b: any): b is RiskBullet {
  if (b == null || typeof b !== "object") return false
  if (typeof b.keyword !== "string" || b.keyword.length === 0) return false
  if (typeof b.gap !== "string" || b.gap.length === 0) return false
  // adjacent_evidence may be empty string per Risk v1 spec (the "no
  // adjacent evidence" case), but must still be a string — not undefined,
  // null, or any other type, since the formatter's short-circuit relies
  // on `!b.adjacent_evidence` and the consumer reads .length.
  if (typeof b.adjacent_evidence !== "string") return false
  if (b.severity !== "low" && b.severity !== "medium" && b.severity !== "high") return false
  return true
}

// Helpers used only at the drop-and-log site below. Pure inverse of the
// validators — first field that fails the validator becomes the reason.
// Order MUST match the validator order so the reason is accurate.

function whyBulletInvalidReason(b: any): string {
  if (b == null || typeof b !== "object") return "not_an_object"
  if (typeof b.keyword !== "string" || b.keyword.length === 0) return "keyword_missing_or_empty"
  if (typeof b.lead !== "string" || b.lead.length === 0) return "lead_missing_or_empty"
  if (typeof b.connection !== "string" || b.connection.length === 0) return "connection_missing_or_empty"
  if (typeof b.action !== "string" || b.action.length === 0) return "action_missing_or_empty"
  return "unknown"
}

function riskBulletInvalidReason(b: any): string {
  if (b == null || typeof b !== "object") return "not_an_object"
  if (typeof b.keyword !== "string" || b.keyword.length === 0) return "keyword_missing_or_empty"
  if (typeof b.gap !== "string" || b.gap.length === 0) return "gap_missing_or_empty"
  if (typeof b.adjacent_evidence !== "string") return "adjacent_evidence_not_a_string"
  if (b.severity !== "low" && b.severity !== "medium" && b.severity !== "high") return "severity_invalid"
  return "unknown"
}

// ─── Model call ──────────────────────────────────────────────────────────────

type V5Parsed = {
  why_bullets: WhyBullet[]
  risk_bullets: RiskBullet[]
  cover_letter_strategy: CoverLetterStrategy | null
  positioning_strategy: PositioningStrategy | null
  networking_strategy: NetworkingStrategy | null
}

async function callV5(prompt: string): Promise<{ parsed: V5Parsed; usage: any }> {
  const apiResponse = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": process.env.ANTHROPIC_API_KEY ?? "",
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: MODEL,
      // Bumped from 2048 to 4096 because candidate profiles with many
      // evidence units (e.g. pre-med candidates with 25+ clinical bullets)
      // produce output JSON that gets truncated mid-response at 2048,
      // causing JSON.parse to fail and silently falling back to the V4
      // template renderer — which produces generic placeholder bullets.
      max_tokens: 4096,
      messages: [{ role: "user", content: prompt }],
    }),
  })

  if (!apiResponse.ok) {
    throw new Error(
      "Anthropic API error: " + apiResponse.status + " " + (await apiResponse.text())
    )
  }

  const json = await apiResponse.json()
  const usage = json.usage ?? {}

  const rawJson = (json.content ?? [])
    .filter((b: any) => b.type === "text")
    .map((b: any) => String(b.text ?? ""))
    .join("")

  // Strip markdown fences and extract JSON object
  // Note: backtick chars built via fromCharCode to avoid Turbopack parse error
  const _t = String.fromCharCode(96)
  const _fence = _t + _t + _t
  const fenceStripped = rawJson.split(_fence + "json").join("").split(_fence).join("").trim()
  const firstBrace = fenceStripped.indexOf("{")
  const lastBrace = fenceStripped.lastIndexOf("}")
  if (firstBrace === -1 || lastBrace === -1) {
    throw new Error(
      "V5 no JSON object found. Raw snippet: " + rawJson.slice(0, 200)
    )
  }
  const clean = fenceStripped.slice(firstBrace, lastBrace + 1)

  try {
    return { parsed: JSON.parse(clean), usage }
  } catch {
    throw new Error(
      "V5 JSON parse failed. Raw snippet: " + rawJson.slice(0, 400)
    )
  }
}

// ─── Fact check ──────────────────────────────────────────────────────────────
//
// Text about the candidate (lead, action, open_with, positioning_strategy)
// may use only the profile. Text that also describes the job (connection,
// address_gap) may quote the posting's own figures. See app/api/_lib/factCheck.ts.

type V5Facts = {
  profileOnly: { profile: string }
  withJob: { profile: string; job: string; allowJobNumbers: true }
  jobTitle: string
  company: string
}

function factSources(out: EvalOutput): V5Facts {
  const profile = String((out as any).profile_text || (out as any).profileText || "")
  const job = String((out as any).job_text || (out as any).jobText || "")
  return {
    profileOnly: { profile },
    withJob: { profile, job, allowJobNumbers: true },
    jobTitle: String(out.job_signals?.jobTitle ?? ""),
    company: String(out.job_signals?.companyName ?? ""),
  }
}

// Advice that quotes the posting's words for an activity the profile never
// describes ("retitle it 'new client onboarding'") is a relabel.
function adviceRelabels(text: string, f: V5Facts): ClaimViolation[] {
  return findImportedJobTerms(quotedPhrases(text), f.withJob)
}

// A Why bullet never tells the client to claim what a risk bullet says they
// lack ("emphasize ... game operations support" next to a risk saying the
// profile does not show game operations; Warren Wilson, preview 2026-12-09).
function whyBulletViolations(b: WhyBullet, f: V5Facts, risks: RiskBullet[] = []): ClaimViolation[] {
  return [
    ...findUnsupportedClaims(b.lead, f.profileOnly),
    ...findUnsupportedClaims(b.action, f.profileOnly),
    ...findUnsupportedClaims(b.connection, f.withJob),
    ...adviceRelabels(b.action, f),
    ...findRiskClaims(`${b.lead} ${b.action}`, risks.map(riskLackText), f.profileOnly.profile),
    // A Skills-list item never becomes work done at a job (action is advice).
    ...findSkillsInRoles(b.lead, f.profileOnly.profile),
    ...findSkillsInRoles(b.connection, f.profileOnly.profile),
  ]
}

function positioningStrategyViolations(s: PositioningStrategy, f: V5Facts): ClaimViolation[] {
  return [
    ...findUnsupportedClaims(String(s.lead_section ?? ""), f.profileOnly),
    ...findUnsupportedClaims(String(s.reframe ?? ""), f.profileOnly),
    ...reframeRelabels(String(s.reframe ?? ""), f),
    ...findActivityRenames(String(s.reframe ?? ""), f.profileOnly.profile),
  ]
}

// The reframe is the instruction Positioning follows, so it is checked whole,
// quoted or not: "reframe reconciliation work as daily cashiering" names an
// activity the profile never describes. The job title, the company and the
// words of the instruction itself are not relabels.
const REFRAME_WORDS =
  "reframe retitle rename relabel emphasize highlight mirror signal language terminology exact wording phrase phrases description posting bullet bullets section"
function reframeRelabels(text: string, f: V5Facts): ClaimViolation[] {
  return findImportedJobTerms(text, {
    profile: `${f.profileOnly.profile} ${f.jobTitle} ${f.company} ${REFRAME_WORDS}`,
    job: f.withJob.job,
  })
}

function v5Violations(p: V5Parsed, f: V5Facts): ClaimViolation[] {
  const vs: ClaimViolation[] = []
  const risks: RiskBullet[] = Array.isArray(p?.risk_bullets) ? p.risk_bullets : []
  for (const b of p?.why_bullets ?? []) if (isValidWhyBullet(b)) vs.push(...whyBulletViolations(b, f, risks))
  const cls = p?.cover_letter_strategy
  if (cls && typeof cls === "object") {
    vs.push(...findUnsupportedClaims(String(cls.open_with ?? ""), f.profileOnly))
    vs.push(...findUnsupportedClaims(String(cls.address_gap ?? ""), f.withJob))
  }
  const ps = p?.positioning_strategy
  if (ps && typeof ps === "object") vs.push(...positioningStrategyViolations(ps, f))
  return vs
}

// address_gap must be about one of the risk bullets the user actually sees.
// Shared content words (5-letter stems) with a kept risk's keyword + gap.
const GAP_STOP = new Set([
  "about", "acknowledge", "address", "adjacent", "candidate", "directly", "evidence", "experience",
  "frame", "highlight", "honestly", "profile", "role", "show", "shows", "skills", "that", "their",
  "this", "with", "your", "you", "have", "not", "and", "the", "for", "job", "while", "work",
])
function gapStems(text: string): Set<string> {
  return new Set(
    String(text || "")
      .toLowerCase()
      .split(/[^a-z0-9+]+/)
      .filter((w) => w.length >= 3 && !GAP_STOP.has(w))
      .map((w) => w.slice(0, 5)),
  )
}
export function addressGapMatchesRisk(addressGap: string, risks: RiskBullet[]): boolean {
  const g = gapStems(addressGap)
  return risks.some((r) => {
    const rs = gapStems(r.keyword + " " + r.gap)
    let shared = 0
    for (const w of g) if (rs.has(w)) shared++
    return shared >= 2
  })
}

function groundCoverLetterStrategy(
  s: CoverLetterStrategy,
  risks: RiskBullet[],
  f: V5Facts,
): CoverLetterStrategy | null {
  if (findUnsupportedClaims(s.open_with, f.profileOnly).length) {
    console.warn("[V5] cover_letter_strategy.open_with has unsupported claims; setting strategy to null", { open_with: s.open_with })
    return null
  }
  let addressGap = s.address_gap
  if (addressGap) {
    const vs = findUnsupportedClaims(addressGap, f.withJob)
    if (vs.length) {
      console.warn("[V5] address_gap has unsupported claims; setting to null", { claims: vs })
      addressGap = null
    } else if (!addressGapMatchesRisk(addressGap, risks)) {
      console.warn("[V5] address_gap matches no risk bullet; setting to null", { address_gap: addressGap })
      addressGap = null
    }
  }
  return { ...s, address_gap: addressGap }
}

// ─── Main export ─────────────────────────────────────────────────────────────

export async function generateBulletsV5(out: EvalOutput): Promise<V5Output> {
  const t0 = Date.now()

  // The ids a risk bullet may cite; see groundRiskBullets for the rest.
  const riskIds = writerRisks(out).map((r) => r.risk_id)

  // For PASS decisions, cap WHY bullets at 2 — enough to show transferable strengths
  // without making an apply case for a role the student shouldn't pursue
  const isPass = String(out.decision).toLowerCase() === "pass"

  const prompt = buildPrompt(out)
  const first = await callV5(prompt)
  let parsed = first.parsed
  let usage = first.usage

  // Fact check, one retry. A claim the profile does not contain (a number,
  // license, tool or result) is sent back once with the rejected claims named.
  // Whatever still fails after the retry is dropped below.
  const facts = factSources(out)
  const firstViolations = v5Violations(parsed, facts)
  if (firstViolations.length) {
    console.warn("[V5] unsupported claims, retrying once", { claims: firstViolations })
    try {
      const retry = await callV5(
        prompt +
          "\n\n## REJECTED: UNSUPPORTED CLAIMS\nYour previous answer contained these claims, which the STUDENT PROFILE does not support. Rewrite without them. Do not replace them with other invented specifics.\n" +
          describeViolations(firstViolations),
      )
      parsed = retry.parsed
      usage = {
        input_tokens: (usage.input_tokens ?? 0) + (retry.usage.input_tokens ?? 0),
        output_tokens: (usage.output_tokens ?? 0) + (retry.usage.output_tokens ?? 0),
      }
    } catch (err: any) {
      console.warn("[V5] fact-check retry failed; keeping first answer, dropping its unsupported parts", err?.message || err)
    }
  }

  // Drop malformed bullets BEFORE the Pass-cap slice so an invalid bullet
  // doesn't crowd out a valid one when capped at 2. The validators catch
  // the "-> undefined" bug class at source (missing/empty/wrong-type
  // fields) without touching content quality.
  const rawWhyBullets = parsed.why_bullets ?? []
  const validWhyBullets: WhyBullet[] = []
  for (const b of rawWhyBullets) {
    if (isValidWhyBullet(b)) {
      validWhyBullets.push(b)
    } else {
      console.warn("[V5] dropped malformed why bullet", {
        reason: whyBulletInvalidReason(b),
        decision: out.decision,
        score: out.score,
        bullet: b,
      })
    }
  }
  const parsedRisks: RiskBullet[] = Array.isArray(parsed.risk_bullets) ? parsed.risk_bullets : []
  // A completed degree called underway is reworded, not dropped.
  const fixDegree = (t: string) => fixDegreeStatus(t, facts.profileOnly.profile)
  const groundedWhyBullets = validWhyBullets.map((b) => ({ ...b, lead: fixDegree(b.lead), action: fixDegree(b.action), connection: fixDegree(b.connection) })).filter((b) => {
    const vs = whyBulletViolations(b, facts, parsedRisks)
    if (vs.length) console.warn("[V5] dropped why bullet with unsupported claims", { claims: vs, bullet: b })
    return vs.length === 0
  })
  const whyBullets = isPass ? groundedWhyBullets.slice(0, 2) : groundedWhyBullets

  const jobText = String((out as any).job_text || (out as any).jobText || "")
  const riskBullets = groundRiskBullets(parsed.risk_bullets ?? [], riskIds, jobText)

  // The result page shows risk bullets, not risk_flags. When the only risk is
  // the skipped limited-match note, a Pass would show no reason at all
  // (C014 / DEF-042), so its engine wording is shown as is.
  const limitedMatch = (out.risk_codes ?? []).find((c: any) => c?.code === "RISK_LIMITED_MATCH_EVIDENCE") as any
  if (riskBullets.length === 0 && limitedMatch?.risk) {
    riskBullets.push({
      keyword: "LIMITED MATCH EVIDENCE",
      gap: String(limitedMatch.risk),
      adjacent_evidence: "",
      severity: limitedMatch.severity === "high" || limitedMatch.severity === "low" ? limitedMatch.severity : "medium",
    })
  }

  // Strategy field guards. Belt-and-suspenders against model ignoring the
  // Pass-skip rule: force null for all three on Pass regardless of model
  // output. For non-Pass decisions, validate shape; missing or malformed →
  // null + warn rather than throwing. The result page handles null gracefully.
  let coverLetterStrategy: CoverLetterStrategy | null = null
  let positioningStrategy: PositioningStrategy | null = null
  let networkingStrategy: NetworkingStrategy | null = null

  if (!isPass) {
    if (isValidCoverLetterStrategy(parsed.cover_letter_strategy)) {
      coverLetterStrategy = groundCoverLetterStrategy(parsed.cover_letter_strategy, riskBullets, facts)
    } else {
      console.warn(
        "[V5] cover_letter_strategy missing or malformed for non-Pass decision; setting to null. Decision: " +
          out.decision
      )
    }
    if (isValidPositioningStrategy(parsed.positioning_strategy)) {
      const ps = parsed.positioning_strategy
      const leadClaims = findUnsupportedClaims(ps.lead_section, facts.profileOnly)
      if (leadClaims.length) {
        console.warn("[V5] positioning_strategy.lead_section has unsupported claims; setting to null", { claims: leadClaims })
      } else {
        // The reframe keeps whatever passes: only the phrases carrying a
        // rejected claim or relabel are removed (see removeClaimPhrases).
        const reframeIssues = (t: string) => [...findUnsupportedClaims(t, facts.profileOnly), ...reframeRelabels(t, facts)]
        // The company as the tracker names it, then no renames of one
        // activity as another, then no unsupported claims.
        let reframe = useCompanyName(ps.reframe, facts.company, facts.withJob)
        const renames = findActivityRenames(reframe, facts.profileOnly.profile)
        if (renames.length) {
          const before = reframe
          reframe = removeActivityRenames(reframe, facts.profileOnly.profile)
          console.warn("[V5] positioning_strategy.reframe: removed renames", { renames: renames.map((v) => v.claim), before, after: reframe })
        }
        const issues = reframeIssues(reframe)
        if (issues.length) {
          reframe = removeClaimPhrases(reframe, issues.map((v) => v.claim))
          const left = reframeIssues(reframe)
          if (left.length) reframe = ""
          console.warn("[V5] positioning_strategy.reframe: removed rejected phrases", {
            claims: issues.map((v) => v.claim),
            before: ps.reframe,
            after: reframe,
          })
        }
        positioningStrategy = { lead_section: ps.lead_section, reframe }
      }
    } else {
      console.warn(
        "[V5] positioning_strategy missing or malformed for non-Pass decision; setting to null. Decision: " +
          out.decision
      )
    }
    if (isValidNetworkingStrategy(parsed.networking_strategy)) {
      networkingStrategy = parsed.networking_strategy
    } else {
      console.warn(
        "[V5] networking_strategy missing or malformed for non-Pass decision; setting to null. Decision: " +
          out.decision
      )
    }
  }
  // else: isPass — leave all three as null (the initialized values).

  // No em dashes in anything shown (house style; the model writes them).
  const shownWhy = noEmDashesDeep(whyBullets)
  const shownRisk = noEmDashesDeep(riskBullets)
  return {
    why: shownWhy.map(formatWhyBullet),
    risk: shownRisk.map(formatRiskBullet),
    why_structured: shownWhy,
    risk_structured: shownRisk,
    cover_letter_strategy: noEmDashesDeep(coverLetterStrategy),
    positioning_strategy: noEmDashesDeep(positioningStrategy),
    networking_strategy: noEmDashesDeep(networkingStrategy),
    renderer_debug: {
      renderer_stamp: RENDERER_V5_STAMP,
      model: MODEL,
      decision: out.decision,
      why_count: whyBullets.length,
      risk_count: riskBullets.length,
      prompt_tokens: usage.input_tokens,
      completion_tokens: usage.output_tokens,
      latency_ms: Date.now() - t0,
    },
  }
}