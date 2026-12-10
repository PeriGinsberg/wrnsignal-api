import { postingCompanyName, useCompanySpelling } from "../../../lib/coverletter/companyName"
// app/api/coverletter/route.ts
import { splitSentences } from "../../../lib/text/sentences"
import crypto from "crypto"
import OpenAI from "openai"
import { createClient } from "@supabase/supabase-js"
import { resolveRunSubject } from "../_lib/runSubject"
import { errorStatus } from "../_lib/routeError"
import { createdBy } from "@/lib/collab/scope"
import { corsOptionsResponse, withCorsJson } from "../_lib/cors"
import { getHistoryBoundary, applyHistoryBoundary } from "../_lib/clientHistoryBoundary"
import { getCandidateTargeting } from "@/lib/candidateTargeting"
import { extractGraduationDate } from "@/lib/resume/extractGraduationDate"
import { computeStatus, type CandidateStatus } from "@/lib/profile/computeStatus"
import { centsForUsage } from "@/lib/ai/costPolicy"
import { noEmDashes } from "../../../lib/text/noEmDash"
import { findUnsupportedClaims, findSkillsInRoles, SKILL_RULE, findCarryover, fixDegreeStatus, degreeStatusBlock, describeViolations, removeClaimPhrases, FACT_RULE, type ClaimViolation } from "../_lib/factCheck"
import { findLetterRuleViolations, fixLetterRules, frameLetter, firstSentence, hasDatedWhy, sourceDates, addNextStep, dropOrphanedReferences, insertAfterOpener, RULE } from "@/lib/coverletter/letterRules"
import { experienceFallback, isExperienceSentence, keepRoles, parseResumeRoles } from "@/lib/coverletter/experienceFallback"
import { splitBaseLetter, numberedBaseLetter, applyBaseEdits, fixRepeats, protectEducation, keepGapStrength, educationUnit } from "@/lib/coverletter/baseLetterEdit"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY })

const MISSING = "__MISSING__"
// Bumped 2026-05-29 — wrong-status fix. The version bump alone busts
// every existing v4b cache entry so the next call exercises the new
// CANDIDATE STATUS branching path.
// Bumped 2026-12-07 — fact check (no number, license, tool or result the
// resume and intake do not contain) and address_gap may not claim the gap away.
const COVERLETTER_PROMPT_VERSION = "coverletter_v18_sentence_split_2026_12_09"
// Letters adapted from the client's base cover letter use their own prompt
// and version, so adding the feature leaves every other cached letter valid.
const BASE_LETTER_PROMPT_VERSION = "coverletter_base_v21_sentence_split_2026_12_09"
const MODEL_ID = "current"

// Supabase (service role)
const SUPABASE_URL = process.env.SUPABASE_URL
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY

function requireEnv(name: string, v?: string) {
  if (!v) throw new Error(`Missing server env: ${name}`)
  return v
}

const supabaseAdmin = createClient(
  requireEnv("SUPABASE_URL", SUPABASE_URL),
  requireEnv("SUPABASE_SERVICE_ROLE_KEY", SUPABASE_SERVICE_ROLE_KEY),
  { auth: { persistSession: false, autoRefreshToken: false } }
)

export async function OPTIONS(req: Request) {
  return corsOptionsResponse(req.headers.get("origin"))
}

function normalize(value: any): any {
  if (typeof value === "string") {
    const cleaned = value.trim()
    if (cleaned === "") return MISSING
    return cleaned.toLowerCase().replace(/\s+/g, " ")
  }

  if (Array.isArray(value)) return value.map(normalize).sort()

  if (value && typeof value === "object") {
    return Object.keys(value)
      .sort()
      .reduce((acc: any, key) => {
        const v = value[key]
        if (v !== null && v !== undefined) acc[key] = normalize(v)
        return acc
      }, {})
  }

  return value
}

function buildCoverletterFingerprint(payload: any) {
  const canonical = JSON.stringify(normalize(payload))
  const fingerprint_hash = crypto.createHash("sha256").update(canonical).digest("hex")
  const fingerprint_code =
    "CL-" + parseInt(fingerprint_hash.slice(0, 10), 16).toString(36).toUpperCase()

  return { fingerprint_hash, fingerprint_code }
}

function safeJsonParse(raw: string) {
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

function enforceSignalStyle(text: string) {
  return noEmDashes(String(text || ""))
    .replace(/[ \t]{2,}/g, " ")   // collapse spaces but NOT newlines
    .replace(/\n{3,}/g, "\n\n")   // normalize paragraph spacing
    .trim()
}

function isNonEmptyString(x: any): x is string {
  return typeof x === "string" && x.trim().length > 0
}

function extractOutputText(resp: any): string {
  if (typeof resp?.output_text === "string" && resp.output_text.trim()) return resp.output_text

  const output = resp?.output
  if (Array.isArray(output)) {
    for (const item of output) {
      const content = item?.content
      if (Array.isArray(content)) {
        for (const c of content) {
          if (c?.type === "output_text" && typeof c?.text === "string" && c.text.trim()) {
            return c.text
          }
        }
      }
    }
  }
  return ""
}

function cleanNameValue(s: string) {
  return String(s || "")
    .replace(/\t+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(first name|last name|name)\s*[:\-]?\s*/i, "")
    .trim()
}

function pickLabeledValue(text: string, label: string) {
  const re = new RegExp(String.raw`^\s*${label}\s*[:\-]?\s*(.+)\s*$`, "im")
  const m = text.match(re)
  return m?.[1] ? cleanNameValue(m[1]) : ""
}

function extractContactFromProfileText(profileText: string) {
  const t = String(profileText || "").replace(/\r/g, "\n")

  const emailMatch = t.match(/([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/)
  const email = emailMatch?.[1]?.trim() || ""

  const phoneMatch = t.match(
    /(\+?\d{1,2}\s*)?(\(\s*\d{3}\s*\)|\d{3})[\s.\-]*\d{3}[\s.\-]*\d{4}/
  )
  const phone = phoneMatch?.[0]?.trim() || ""

  const first = pickLabeledValue(t, "First\\s*Name")
  const last = pickLabeledValue(t, "Last\\s*Name")
  if (first && last) return { full_name: `${first} ${last}`.trim(), email, phone }
  if (first && !last) return { full_name: first, email, phone }

  const nameLabel = t.match(/^\s*name\s*:\s*(.+)\s*$/im)
  if (nameLabel?.[1]) {
    const candidate = cleanNameValue(nameLabel[1])
    if (candidate.split(/\s+/).length >= 2 && candidate.length <= 50) {
      return { full_name: candidate, email, phone }
    }
  }

  const lines = t
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)

  const looksLikeName = (s: string) => {
    if (s.length < 5 || s.length > 50) return false
    if (/@/.test(s)) return false
    if (/\d/.test(s)) return false

    const parts = s.split(/\s+/)
    if (parts.length < 2 || parts.length > 4) return false

    const bad = ["education", "experience", "skills", "summary", "profile"]
    if (bad.some((b) => s.toLowerCase().includes(b))) return false

    const titleCaseWords = parts.filter((p) =>
      /^[A-Z][a-z]+(?:['-][A-Z][a-z]+)?$/.test(p)
    ).length

    return titleCaseWords >= 2
  }

  const full_name = lines.find(looksLikeName) || ""
  return { full_name, email, phone }
}

function asCleanString(x: any) {
  return typeof x === "string" ? x.trim() : ""
}

function asStringArray(x: any): string[] {
  return Array.isArray(x)
    ? x.map((v) => (typeof v === "string" ? v.trim() : "")).filter(Boolean)
    : []
}

function extractWritingSample(profileRow: any) {
  if (!profileRow || typeof profileRow !== "object") return ""

  const preferredKeys = [
    "writing_sample",
    "writing_sample_text",
    "sample_writing",
    "sample_piece_of_writing",
    "cover_letter_writing_sample",
    "coverletter_writing_sample",
    "cover_letter_voice_sample",
    "coverletter_voice_sample",
    "voice_sample",
    "tone_sample",
    "writing_voice_sample",
  ]

  for (const key of preferredKeys) {
    const value = profileRow?.[key]
    if (typeof value === "string" && value.trim()) return value.trim()
  }

  for (const [key, value] of Object.entries(profileRow)) {
    if (typeof value !== "string") continue
    const k = key.toLowerCase()
    if (
      (k.includes("writing") || k.includes("voice") || k.includes("tone")) &&
      value.trim().length >= 80
    ) {
      return value.trim()
    }
  }

  return ""
}

function summarizeJobFit(jobfit: any) {
  if (!jobfit || typeof jobfit !== "object") return null

  const decision = asCleanString(jobfit?.decision || jobfit?.verdict)
  const scoreRaw = jobfit?.score
  const score = typeof scoreRaw === "number" && Number.isFinite(scoreRaw) ? scoreRaw : null
  const why = asStringArray(
    jobfit?.bullets ||
      jobfit?.why ||
      jobfit?.reasons ||
      jobfit?.key_reasons ||
      jobfit?.why_this_works
  ).slice(0, 5)
  const risks = asStringArray(
    jobfit?.risk_flags ||
      jobfit?.risks ||
      jobfit?.concerns ||
      jobfit?.warnings ||
      jobfit?.gaps
  ).slice(0, 5)

  if (!decision && score === null && !why.length && !risks.length) return null
  return { decision, score, why, risks }
}

function summarizePositioning(positioning: any) {
  if (!positioning || typeof positioning !== "object") return null

  const roleAngleObj =
    positioning?.role_angle && typeof positioning.role_angle === "object"
      ? positioning.role_angle
      : {}

  const role_angle = {
    label: asCleanString(roleAngleObj?.label),
    why: asCleanString(roleAngleObj?.why),
    evidence: Array.isArray(roleAngleObj?.evidence)
      ? roleAngleObj.evidence.filter(
          (x: any) => typeof x === "string" && x.trim()
        )
      : [],
  }

  const summaryStatementObj =
    positioning?.summary_statement && typeof positioning.summary_statement === "object"
      ? positioning.summary_statement
      : {}

  const summary_statement = {
    why: asCleanString(summaryStatementObj?.why),
    recommended_summary: asCleanString(summaryStatementObj?.recommended_summary),
  }

  const edits = Array.isArray(positioning?.resume_bullet_edits)
    ? positioning.resume_bullet_edits
        .slice(0, 5)
        .map((e: any) =>
          e && typeof e === "object"
            ? {
                before: asCleanString(e.before),
                after: asCleanString(e.after),
                rationale: asCleanString(e.rationale),
              }
            : null
        )
        .filter((x: any) => x.before || x.after || x.rationale)
    : []

  const keyword_analysis =
    positioning?.keyword_analysis && typeof positioning.keyword_analysis === "object"
      ? {
          coverage_pct:
            typeof positioning.keyword_analysis.coverage_pct === "number"
              ? positioning.keyword_analysis.coverage_pct
              : null,
          missing_high_priority: asStringArray(
            positioning.keyword_analysis.missing_high_priority
          ).slice(0, 8),
        }
      : null

  if (
    !role_angle.label &&
    !role_angle.why &&
    !role_angle.evidence.length &&
    !summary_statement.why &&
    !summary_statement.recommended_summary &&
    !edits.length &&
    !keyword_analysis
  ) {
    return null
  }

  return { role_angle, summary_statement, resume_bullet_edits: edits, keyword_analysis }
}

// ── Wrong-status fix (2026-05-29): the CANDIDATE STATUS verdict block ───────
// injected into the user prompt. Keep this TIGHT — verdict + the
// load-bearing banned/required framings. Full rule enumeration lives in
// the system prompt's CANDIDATE STATUS BRANCHING section. The user-prompt
// block is the per-call hard fact; the system prompt is the generic
// branch logic.
function buildCandidateStatusBlock(status: CandidateStatus): string {
  if (status === "graduated") {
    return `CANDIDATE STATUS: graduated (authoritative — code-computed from grad date; do not reason about dates yourself).
FORBIDDEN throughout the letter: "student" (self-description), "senior at", "junior at", "studying X at" (present-tense), "graduating in", "graduating from", "expecting to graduate"; plus any present-tense or future use of "graduate" as a verb ("graduating", "about to graduate", "will graduate" — past-tense "graduated" is required).
REQUIRED: past-tense framing — "recent graduate from [school]", "graduated", "completed my [degree]", "earned my [degree]".
See system prompt CANDIDATE STATUS BRANCHING for full rules.`
  }
  if (status === "student") {
    return `CANDIDATE STATUS: student (authoritative — code-computed from grad date; do not reason about dates yourself).
Present-tense student framing is appropriate. Position the candidate as a current student of [degree] at [university] in the opener.
See system prompt CANDIDATE STATUS BRANCHING for full rules.`
  }
  return `CANDIDATE STATUS: unknown (no structured signal extracted; the grad date could not be parsed and no career_stage was on file).
Infer the lifecycle position from resume dates and degree language. Default to past-tense framing if the most recent graduation date is in the past relative to today.
See system prompt CANDIDATE STATUS BRANCHING for full rules.`
}

// ── NEW: extract cover_letter_strategy from V5 jobfit result ─────────────────
function extractCoverLetterStrategy(jobfitResult: any): string {
  const s = jobfitResult?.cover_letter_strategy
  if (!s || typeof s !== "object") return ""

  const parts: string[] = [
    "## COVER LETTER STRATEGY (from SIGNAL JobFit V5 — follow these instructions precisely)",
  ]

  if (s.open_with) {
    parts.push(`OPEN WITH (topic): ${s.open_with}`)
    parts.push(
      `  → This is the TOPIC for your opening paragraph, not the literal first sentence.`
    )
    parts.push(
      `  → First: position who the candidate is per CANDIDATE STATUS above (CANDIDATE STATUS is the only source of truth on lifecycle position) and name the role/company. THEN weave in this topic as the connection point.`
    )
    parts.push(
      `  → Do NOT start the letter with a raw experience statement. Start with context, then connect.`
    )
  }

  if (s.address_gap) {
    parts.push(`ADDRESS GAP: ${s.address_gap}`)
    parts.push(
      `  → Address this directly in the letter. Do not omit, minimize, or hide it.`
    )
    parts.push(
      `  → Never claim the candidate already has what this gap says is missing (no "newly licensed", no "experienced with" a tool they lack). Acknowledge it honestly and point to real adjacent evidence.`
    )
  }

  if (s.tone) {
    parts.push(`TONE: ${s.tone}`)
  }

  return parts.join("\n")
}
// ─────────────────────────────────────────────────────────────────────────────

/** Drops the sentences that carry unsupported claims, keeping paragraphs. */
function removeSentences(letter: string, vs: ClaimViolation[]): string {
  let out = letter
  for (const v of vs) out = out.split(v.sentence).join("")
  return out
    .split(/\n{2,}/)
    .map((p) => p.replace(/[ \t]{2,}/g, " ").trim())
    .filter(Boolean)
    .join("\n\n")
}

export async function POST(req: Request) {
  try {
    // Read body first so we can pass persona_id to getAuthedProfileText.
    // Wave 2 personas refactor (2026-05-06): cover letter now reads the
    // resume via the persona resolution chain. Previously it used only
    // the 200-char intake header as "RESUME" in the prompt — same column-
    // split bug as positioning. See app/api/positioning/route.ts top-of-
    // file comment for the full architectural context.
    const body = await req.json().catch(() => ({}))

    // Whose profile this runs on, and the inputs. The caller themselves, or a
    // client the caller coaches with full access (?client_profile_id=), in
    // which case the job, JobFit result, persona and positioning come from the
    // client's own runs for body.application_id. See app/api/_lib/runSubject.ts.
    // profileId below is the SUBJECT's: the client's, when a coach is acting.
    const subject = await resolveRunSubject(req, supabaseAdmin, body, { withPositioning: true })
    const { scope, jobText } = subject

    const {
      profileId,
      profileText,
      resumeText,
      activePersonaId,
    } = subject.profile
    // Where degree dates come from (degreeStatusBlock, fixDegreeStatus).
    const degreeSourceText = `${profileText}\n${resumeText}`

    // Wrong-status fix (2026-05-29): compute student-vs-graduated verdict
    // from gradDate (extractor → Haiku) + candidate_targeting.career_stage
    // fallback. Layer 1 (gradDate) wins over Layer 2 (career_stage), so a
    // stale "mid_career" career_stage on a current student/recent grad is
    // overridden by the real date in the resume. The verdict is injected
    // into the user prompt as an authoritative hard fact; the system
    // prompt's CANDIDATE STATUS BRANCHING does the framing.
    const [extractionResult, targetingResult] = await Promise.all([
      extractGraduationDate({ resumeText }),
      getCandidateTargeting(supabaseAdmin, profileId),
    ])

    const candidateStatus: CandidateStatus = computeStatus({
      gradDate: extractionResult.result,
      careerStage: targetingResult.row?.career_stage ?? null,
    })

    console.log(
      `[coverletter] grad date extraction cost cents=${centsForUsage(extractionResult.usage)} input_tokens=${extractionResult.usage.input_tokens} output_tokens=${extractionResult.usage.output_tokens} latency_ms=${extractionResult.latencyMs} extracted_raw=${JSON.stringify(extractionResult.result?.raw ?? null)} computed_status=${candidateStatus} career_stage=${targetingResult.row?.career_stage ?? "null"}`
    )

    // jobfit_result from the frontend (sent alongside job), or from the
    // client's own JobFit run on the application_id path.
    const jobfitResult = subject.jobfitResult

    const jobfitContext = summarizeJobFit(body?.application_id ? jobfitResult : body?.jobfit ?? jobfitResult)
    const positioningContext = summarizePositioning(subject.positioning)

    // Extract the V5 cover letter strategy block (empty string if not present)
    const coverLetterStrategyBlock = extractCoverLetterStrategy(jobfitResult)

    // Defaults match the writingSample pattern: empty string survives the
    // catch path so downstream contact resolution doesn't have to guard
    // against undefined.
    let writingSample = ""
    let profileName = ""
    let profileEmail = ""
    try {
      const { data: profileRow, error: profileLookupErr } = await supabaseAdmin
        .from("client_profiles")
        .select("*")
        .eq("id", profileId)
        .maybeSingle()

      if (profileLookupErr) {
        console.warn("client_profiles lookup failed in coverletter:", profileLookupErr.message)
      } else {
        writingSample = extractWritingSample(profileRow)
        profileName = typeof profileRow?.name === "string" ? profileRow.name.trim() : ""
        profileEmail = typeof profileRow?.email === "string" ? profileRow.email.trim() : ""
      }
    } catch (profileErr: any) {
      console.warn(
        "client_profiles select threw in coverletter:",
        profileErr?.message || String(profileErr)
      )
    }

    // The client's base cover letter, if their coach saved one
    // (client_base_cover_letters). With one, the letter is adapted from it.
    let baseLetter: { letter_text: string; written_for: string | null } | null = null
    {
      const { data: baseRow, error: baseErr } = await supabaseAdmin
        .from("client_base_cover_letters")
        .select("letter_text, written_for")
        .eq("client_profile_id", profileId)
        .maybeSingle()
      if (baseErr) console.warn("client_base_cover_letters lookup failed in coverletter:", baseErr.message)
      else if (baseRow && typeof baseRow.letter_text === "string" && baseRow.letter_text.trim()) {
        baseLetter = { letter_text: baseRow.letter_text.trim(), written_for: baseRow.written_for ?? null }
      }
    }

    // Contact resolution. DB column wins over regex for name; DB column
    // is the only server source for email (regex fallback removed per
    // docs/Features/cover-letter-header-investigation.md — auth email
    // serves as a client-side safety net in Framer/mobile, not here).
    // Phone preserved as regex-only — full phone fix tracked separately.
    const regexContact = extractContactFromProfileText(profileText)
    const contact = {
      full_name: profileName || regexContact.full_name,
      email: profileEmail || "",
      phone: regexContact.phone,
    }

    const fingerprintPayload = {
      job: { text: jobText || MISSING },
      profile: {
        id: profileId || MISSING,
        text: profileText || MISSING,
        // Wave 2: include resumeText and activePersonaId so persona switches
        // and resume edits bust the cache (previously cache was persona-blind).
        resume: resumeText || MISSING,
        persona_id: activePersonaId || MISSING,
        writing_sample: writingSample || MISSING,
        // Only present with a base letter, so letters without one keep their
        // cache. Replacing the base letter makes a new letter.
        ...(baseLetter ? { base_letter: baseLetter } : {}),
      },
      upstream: {
        jobfit: jobfitContext || MISSING,
        positioning: positioningContext || MISSING,
        // Include strategy in fingerprint so a re-run with V5 data isn't cached from a V4 run
        cover_letter_strategy: jobfitResult?.cover_letter_strategy || MISSING,
      },
      // Wrong-status fix: computed verdict + the fallback signal. Edits to
      // the resume that change the extracted grad date bust the cache; a
      // change to candidate_targeting.career_stage busts the cache. The
      // version bump alone (COVERLETTER_PROMPT_VERSION) busts every
      // existing v4b entry.
      candidate_status: candidateStatus,
      candidate_targeting: {
        career_stage: targetingResult.row?.career_stage ?? MISSING,
      },
      system: {
        coverletter_prompt_version: COVERLETTER_PROMPT_VERSION,
        model_id: MODEL_ID,
        ...(baseLetter ? { base_letter_prompt_version: BASE_LETTER_PROMPT_VERSION } : {}),
      },
    }

    const { fingerprint_hash, fingerprint_code } =
      buildCoverletterFingerprint(fingerprintPayload)

    const boundaryAt = await getHistoryBoundary(supabaseAdmin, profileId)
    const clQ = supabaseAdmin
      .from("coverletter_runs")
      .select("result_json, created_at")
      .eq("client_profile_id", profileId)
      .eq("fingerprint_hash", fingerprint_hash)
    const { data: existingRun, error: findErr } = await applyHistoryBoundary(clQ, boundaryAt)
      .maybeSingle()

    if (findErr) console.warn("coverletter_runs lookup failed:", findErr.message)

    if (existingRun?.result_json) {
      const cached = existingRun.result_json as any
      return withCorsJson(
        req,
        {
          ...(cached && typeof cached === "object" ? cached : {}),
          contact,
          fingerprint_code,
          fingerprint_hash,
          reused: true,
        },
        200
      )
    }

    // House rules for every letter, base letter or not; checked in code too
    // (lib/coverletter/letterRules.ts).
    const letterRules = `LETTER RULES (HARD, every letter; they win over the base letter):
- For every candidate (student, graduate or experienced), the first sentence gives the full education status: school, degree, any certificate, and future graduate school plans when the resume, intake or base letter states them.
- Never use "I am excited to apply", "I'm excited", "I am writing to express", "I want to express my interest", "Please accept", "I am interested in", "I would like to apply" or "I am applying for" anywhere in the first sentence, including after an education clause.
- One "why this job" sentence ties a specific real experience, with its date when the resume gives one, to the job's focus. Example: "I have supported ice hockey events since September 2026, and this opportunity stands out given my interest in hockey and youth development in the sport." The date and the job ("this opportunity", "this internship") are in that one sentence. The experience and its date come from the resume, intake or base letter; the interest may be tailored to the job.
- A sentence that opens with a phrase about the candidate ("As a senior at...", "Having supported...") goes on with "I". Never "As a senior at..., this internship caught my attention": that makes the job the senior. Simplest: start the sentence with "I".
- Never name what the candidate lacks, has not done, is new to or still has to build, in any wording ("While I have not yet...", "While I am new to...", "Although I lack...", "X and Y are newer areas for me", "I have limited experience with...", "I am eager to build my supervisory abilities"). State the relevant experience as a plain strength tied to what the job needs.
- No sentence that describes the company (its mission, history, programs, culture or focus), and never say the candidate "aligns with" the company or its needs. No praise of it either ("an iconic franchise", "a storied organization", "a renowned brand").
- No vague filler about the job ("this internship's operational tools", "the needs of the role"): name the actual need from the job posting, or leave it out.
- Never add a qualifier the resume does not attach to that same work ("primary", "lead", "sole", "senior", "chief", "head"). If the resume says "primary contact for 4 programs", do not write "primary on-site contact for events".
- Describe what the candidate did in the resume's own words. Never attach the job's words to the candidate's experience (reconciling portfolio records is not "daily cashiering").
- No generic close: no "Thank you for considering...", "Thank you for your time", "available at your convenience", "I look forward to hearing from you". The last paragraph ends, right before the sign-off, with 1 to 2 confident sentences stating interest in this role and the next step, a conversation. Example: "I look forward to discussing how I can contribute to the Islanders' community relations team." No hedging ("I hope", "if given the chance", "would be happy to").
- Shorter is fine.`

    const statusRules = `CANDIDATE STATUS BRANCHING (HARD — applies to the WHOLE letter, not just the opener):

A CANDIDATE STATUS value is provided in the user prompt with one of three values: "student", "graduated", or "unknown". This value is computed by code from the candidate's graduation date and is AUTHORITATIVE — do not reason about dates yourself; CANDIDATE STATUS is the only source of truth on lifecycle position. The candidate's lifecycle position must match this value in every paragraph of the letter, not just the opener.

If CANDIDATE STATUS = "student":
- The candidate is currently enrolled. Present-tense student framing is appropriate.
- Position them as a current student of [degree] at [university] in the opener and maintain that frame across the letter.
- Acceptable framings: "current [year-level] at [university] studying [major]", "as a [major] student at [university]", "studying [X] at [university]".

If CANDIDATE STATUS = "graduated":
- The candidate has ALREADY completed their degree. Past-tense framing is REQUIRED across the entire letter.
- FORBIDDEN ANYWHERE IN THE LETTER (not just the opener):
  * "student" as a self-description of the candidate
  * "senior at [school]", "junior at [school]", "sophomore at [school]", "freshman at [school]"
  * "currently studying", "currently a [year] at [school]"
  * "studying [X] at [school]" in present tense
  * "graduating in", "graduating from", "graduating this [month/year]", "expecting to graduate", "will graduate"
  * any future-tense or present-progressive use of "graduate" as a verb referring to the candidate (e.g. "graduating", "about to graduate", "set to graduate", "soon to graduate", "will graduate"). Past-tense use ("graduated", "having graduated", "after graduating") is required and remains acceptable.
  * any present-continuous verb construction implying ongoing study (e.g. "while completing my degree", "as I finish my [X]")
- REQUIRED framings — use one in the opener and maintain past-tense register throughout the letter:
  * "As a recent [degree] graduate from [university]"
  * "As a recent graduate from [university] with [degree/honors]"
  * "After completing my [degree] at [university]"
  * "Having recently graduated from [university] with [degree]"
  * "I recently earned my [degree] from [university]"
  * Past-tense verbs only when referring to the candidate's education: "graduated", "completed", "earned", "received my [degree]"

If CANDIDATE STATUS = "unknown":
- No structured signal was extractable for this candidate. Read the resume carefully and infer their lifecycle position from dates and degree language.
- If the most recent graduation date appears to be in the past relative to today, default to the "graduated" framing rules above. If a current or future grad date appears with no degree-completion language, default to "student".`

    const system = `
You are WRNSignal by Workforce Ready Now (Cover Letter module).

Write a recruiter-ready cover letter that reads like it was written by a strong college student or early-career candidate.

STYLE RULES (DEFAULT):
- Direct, confident, human, and recruiter-ready.
- No corporate buzzwords.
- No em dashes.
- Short paragraphs. Easy to scan.
- Up to 320 words. Shorter is fine.
- Build ONE clear job-specific story. Do not wander.

${statusRules}

${letterRules}

OPENING RULE (HARD):
- The first paragraph establishes WHO the person is in relation to THIS role (per CANDIDATE STATUS BRANCHING above), then connects to WHY this specific company/role matters to them.
- For career changers: briefly establish the pivot context before connecting to the role.
- For experienced professionals applying in their field: lead directly with the connection to the role/company/mission — no self-introduction needed.
- The role, company, or function MUST appear within the first two sentences. Do not bury what job this is for.
- The opener should feel like a human explaining why this specific opportunity caught their attention, not a form letter.
- Forbidden phrases (never anywhere in the first sentence):
  - "I am excited to apply"
  - "I'm excited"
  - "I am writing to express"
  - "I want to express my interest"
  - "Please accept"
  - "I am interested in"
  - "I would like to apply"
  - "I am applying for"
- Do not start with generic enthusiasm. Start with positioning + connection.

VOICE RULE:
- If a writing sample is provided, match the candidate's general voice characteristics at a high level: directness, sentence length, warmth, restraint, and cadence.
- Do NOT copy unusual phrases verbatim.
- Do NOT imitate so closely that it feels fake.
- Preserve professionalism.
- Use the writing sample for style only, not facts.

${FACT_RULE}
${SKILL_RULE}
Job Fit and Positioning advice choose the angle only. If they mention a figure, license, tool or result the resume and intake do not contain, leave it out of the letter. Figures quoted from the job description about the job itself (for example "your first 120 days") are fine.
Describe each experience as the resume describes it. Do not restate it in the job's terms when those terms name a different activity (reconciling portfolio records is not "daily cashiering"). Do not name a company, stock, sector, client or figure the resume does not name.

CONTENT RULES (STRICT):
- Use ONLY facts that are present in the resume text.
- Do NOT import facts from the writing sample, Job Fit, or Positioning unless those facts are also supported by the resume text.
- Do NOT invent tools, metrics, awards, employers, projects, or outcomes.
- If the resume does not support a claim, do not include it.
- Do NOT restate the resume line by line.
- Connect the student's evidence to the job's needs.

SIGNAL RULE:
- If Job Fit context is provided, use it to understand the strongest fit story and the main risks. Do not repeat Job Fit labels mechanically.
- If Positioning context is provided, use it to align the letter to the same role angle, summary logic, and bullet emphasis.
- The cover letter should feel consistent with the SIGNAL Positioning output, not like a separate random narrative.
- Use Positioning and Job Fit to choose the angle, not to invent facts.

STRUCTURE:
1) Opener (2-3 sentences): Position who you are in the context of this role, then state why this specific company/role resonates. The reader should know within the first paragraph: who is writing, what role this is for, and why it's a fit.
2) Fit proof: 2-3 short paragraphs, each centered on one concrete capability tied to resume evidence.
3) Close: the candidate's goal, then 1 to 2 confident sentences stating interest in this role and the next step, a conversation (see LETTER RULES). No thank-you, availability or "look forward to hearing" line.

OUTPUT:
Return VALID JSON ONLY:
{ "letter": string }
`.trim()

    const user = `
CANDIDATE INTAKE (verbatim — target roles, locations, timeline, etc.):
${profileText}

${buildCandidateStatusBlock(candidateStatus)}

${degreeStatusBlock(degreeSourceText)}

RESUME (verbatim):
${resumeText}

JOB DESCRIPTION (verbatim):
${jobText}

${coverLetterStrategyBlock ? coverLetterStrategyBlock + "\n" : ""}
JOB FIT CONTEXT (use for angle only, not new facts):
${jobfitContext ? JSON.stringify(jobfitContext, null, 2) : "None provided."}

POSITIONING CONTEXT (use for angle only, not new facts):
${positioningContext ? JSON.stringify(positioningContext, null, 2) : "None provided."}

OPTIONAL WRITING SAMPLE (style only, not facts):
${writingSample || "None provided."}

TASK:
Write the cover letter following the system rules.
Return JSON only. No markdown. No commentary.
`.trim()

    // With a base letter: an edit of the client's own letter, not a new one.
    // The base sets voice, story, order and close; the new job sets company,
    // role, why-this-role and which resume proof points lead. Everything about
    // the company the base was written for goes.
    const writtenFor = baseLetter?.written_for?.trim() || ""
    const baseUnits = baseLetter ? splitBaseLetter(baseLetter.letter_text) : []
    const eduId = educationUnit(baseUnits)?.id ?? ""
    const baseSystem = `
You are WRNSignal by Workforce Ready Now (Cover Letter module).

You are adapting the candidate's own BASE COVER LETTER to a new job. The base letter is the candidate's voice and story. This is an edit, not a rewrite. The base letter is given with every sentence numbered ([P2.3] = paragraph 2, sentence 3). For EVERY numbered sentence, decide:
- "keep": the sentence goes into the new letter exactly as written. Choose keep whenever the sentence is still true and fits the new job. This is the default.
- "rewrite": only when the sentence (a) names or describes the old company, (b) says why the candidate wants the old role or company, (c) carries a proof point the new job makes clearly less relevant, or (d) breaks a STYLE, LETTER RULE or CANDIDATE STATUS rule below (a gap sentence is rewritten as a plain strength). Write the replacement in the candidate's own voice, about the same length, saying the same kind of thing. Change only what has to change: a greeting changes only the name in it.
- "drop": only when the sentence is about the old company and has no equivalent for the new one.

Keep the close: its sentences are "keep" unless they name the old company or break a LETTER RULE (a generic thank-you or availability line is dropped). If the close has no sentence stating interest in this role and the next step (see LETTER RULES), add one as an insert after the last sentence.
${eduId ? `Sentence [${eduId}] carries the candidate's school, degree, certificate and graduate school plans. Never drop it. Copy every education fact in it word for word; you may change only the part about the old company or role.\n` : ""}
You may add at most 2 new sentences (inserts), each placed after a numbered sentence in an existing paragraph, for example the "why this job" sentence the LETTER RULES ask for. Never add a paragraph.

ADAPT (for the new job):
- The company name, the role title, and any team or function named.
- The "why this role and this company" sentences: rewrite them for the NEW company and role, using only what the NEW job description says.
- Which resume proof points the fit paragraphs use: choose the resume evidence that matters most for this job (see the Job Fit strategy and Positioning context). You may swap a proof point for another one from the resume, described as the resume describes it.
- A rewrite never reuses the wording of another base sentence: each fact appears once in the letter. The opener is rewritten from the base opener, not from a later sentence.
- The career goal sentence is personalized to the new job's field (for example "a career in hockey development" for a hockey development role). It states a goal only: it never claims experience, skills, involvement or results that the resume, intake or base letter does not support.
- Never pick one department, team or track for the candidate when the job lists several, and never invent a passion or interest beyond that career goal.

STRIP (from the base letter):
- Everything specific to the company the base letter was written for${writtenFor ? ` ("${writtenFor}")` : " (work out which company that was from the base letter)"}: its name, people, products, clients, deals, culture, mission, history, location, and any figure about it. Replace a sentence with the new company's equivalent only when the new job description supports it; otherwise remove it.
- The new letter never mentions the old company.

${letterRules}

STYLE (these win over the base letter):
- No em dashes or en dashes.
- None of the forbidden phrases in the LETTER RULES anywhere in the first sentence. If the base letter's first sentence uses one, rewrite only that phrase.
- The role or company appears within the first two sentences.
- Up to 350 words; shorter is fine. If the base is longer, cut proof points, not the voice.

${statusRules}
CANDIDATE STATUS wins over the base letter: if the base letter calls the candidate a student and the status is "graduated", fix every such phrase.

${FACT_RULE}
${SKILL_RULE}
For this letter, the base letter also counts as the candidate's own record, but only for facts about the candidate. Nothing the base letter says about the old company is a fact for the new letter. Figures quoted from the NEW job description about the job itself are fine.
Describe each experience as the resume or the base letter describes it. Do not restate it in the job's terms when those terms name a different activity. Do not name a company, stock, sector, client or figure the resume, intake or base letter does not name about the candidate.

SIGNAL RULE:
- Use Job Fit and Positioning to choose which proof points lead and the angle for "why this role". Never to add facts.

OUTPUT:
Return VALID JSON ONLY, with one entry in "edits" for every numbered sentence, in order:
{
  "edits": [
    { "id": "P1.1", "action": "keep" },
    { "id": "P1.2", "action": "rewrite", "text": "the new sentence" },
    { "id": "P2.4", "action": "drop" }
  ],
  "inserts": [ { "after": "P3.2", "text": "a new sentence" } ]
}
`.trim()

    const baseUser = baseLetter
      ? `
BASE COVER LETTER, NUMBERED (verbatim${writtenFor ? `; written for ${writtenFor}` : ""}):
${numberedBaseLetter(baseUnits)}

CANDIDATE INTAKE (verbatim):
${profileText}

${buildCandidateStatusBlock(candidateStatus)}

${degreeStatusBlock(degreeSourceText)}

RESUME (verbatim):
${resumeText}

NEW JOB DESCRIPTION (verbatim):
${jobText}

${coverLetterStrategyBlock ? coverLetterStrategyBlock + "\n" : ""}
JOB FIT CONTEXT (use for angle only, not new facts):
${jobfitContext ? JSON.stringify(jobfitContext, null, 2) : "None provided."}

POSITIONING CONTEXT (use for angle only, not new facts):
${positioningContext ? JSON.stringify(positioningContext, null, 2) : "None provided."}

TASK:
Adapt the base cover letter to the new job following the system rules: one keep, rewrite or drop for every numbered sentence.
Return JSON only. No markdown. No commentary.
`.trim()
      : ""

    const promptSystem = baseLetter ? baseSystem : system
    const promptUser = baseLetter ? baseUser : user

    const squash = (t: string) => t.replace(/\s+/g, " ").trim()
    // Per draft: letter sentence -> the base sentence it was written from.
    const baseOrigins = new Map<string, Map<string, string>>()
    const writeLetter = async (userText: string) => {
      const resp = await client.responses.create({
        model: "gpt-4.1-mini",
        input: [
          { role: "system", content: promptSystem },
          { role: "user", content: userText },
        ],
      })
      const raw = extractOutputText(resp)
      const parsed = safeJsonParse(raw)
      // Base letter: the code assembles the letter from the edits, so a kept
      // sentence is the client's own wording, exactly.
      if (baseLetter) {
        if (!parsed || !Array.isArray((parsed as any).edits)) {
          console.warn("[coverletter] base letter edits missing; keeping the base as is", { raw: String(raw).slice(0, 200) })
        }
        // A rewrite that borrows a kept sentence's opening loses that
        // opening (fixRepeats); a retry did not stop it in the dev test.
        // The education sentence always survives, its education clause word
        // for word (protectEducation), whatever the model chose. A dropped
        // gap sentence keeps its strength clause (keepGapStrength).
        const edited = protectEducation(baseUnits, keepGapStrength(baseUnits, parsed), writtenFor)
        const out = fixRepeats(applyBaseEdits(baseUnits, edited), baseLetter.letter_text)
        // Which base sentence each letter sentence came from, for the
        // fallback after the retry (experienceFallback).
        const origins = new Map<string, string>()
        const edits: any[] = Array.isArray(edited?.edits) ? edited.edits : []
        for (const u of baseUnits) {
          const e = edits.find((x) => typeof x?.id === "string" && x.id.replace(/^\[|\]$/g, "") === u.id)
          const t = e?.action === "rewrite" && typeof e.text === "string" ? e.text.trim() : e?.action === "drop" ? "" : u.text
          if (t) origins.set(squash(t), u.text)
        }
        baseOrigins.set(out, origins)
        return out
      }
      return parsed && typeof parsed === "object" && isNonEmptyString((parsed as any).letter)
        ? String((parsed as any).letter).trim()
        : String(raw || "").trim()
    }

    // Fact check, one retry. The letter may quote the job's own figures; any
    // other number, and every license, tool or result, must be in the resume
    // or intake. Sentences that still fail after the retry are removed.
    // With a base letter, its facts count too, and nothing may carry over from
    // the company it was written for (findCarryover).
    const facts = {
      profile: `${profileText}\n${resumeText}${baseLetter ? `\n${baseLetter.letter_text}` : ""}`,
      job: jobText,
      allowJobNumbers: true,
    }
    // The house rules, every letter (lib/coverletter/letterRules.ts): no gap
    // sentences, no company description or "aligns with", no generic close,
    // no "I'm excited to apply" anywhere in the first sentence, full
    // education in the opener, a dated why-this-job sentence, and the
    // candidate's experience in the resume's words, not the posting's.
    const checkLetter = (text: string) => [
      ...findLetterRuleViolations(text, { profile: facts.profile, job: jobText }),
      ...findUnsupportedClaims(text, facts),
      // A Skills-list item never becomes work done at a job.
      ...findSkillsInRoles(text, degreeSourceText),
      ...(baseLetter
        ? findCarryover(text, {
            base: baseLetter.letter_text,
            writtenFor: baseLetter.written_for,
            allowed: `${profileText}\n${resumeText}\n${jobText}`,
          })
        : []),
    ]
    const isRule = (v: ClaimViolation) => v.kind === "status" && Object.values(RULE).some((c) => v.claim.startsWith(c))
    // For the fallbacks: her resume roles, the old company's names, and what
    // makes one sentence fail on its own (letter-wide rules aside).
    const roles = parseResumeRoles(resumeText)
    const oldNames = baseLetter
      ? [...new Set(findCarryover(baseLetter.letter_text, { base: baseLetter.letter_text, writtenFor: baseLetter.written_for, allowed: `${profileText}\n${resumeText}\n${jobText}` }).map((v) => v.claim))]
      : []
    const SENTENCE_RULES: string[] = [RULE.gap, RULE.company, RULE.close, RULE.subject]
    const sentenceRule = (c: string) => SENTENCE_RULES.includes(c) || c.startsWith(RULE.vague) || c.startsWith(RULE.qualifier)
    const sentenceFails = (s: string) => checkLetter(s).some((v) => v.kind !== "status" || sentenceRule(v.claim))
    const fallbacks: Array<{ from: string; to: string; source: string }> = []
    // A completed degree is never underway (resume dates decide), fixed in
    // code on every draft before the checks, so the opener is rewritten, not cut.
    const degreeSource = degreeSourceText
    let letter = fixDegreeStatus(await writeLetter(promptUser), degreeSource)
    const firstLetter = letter
    const firstViolations = checkLetter(letter)
    // What code cannot repair: the dated why sentence, and school and degree
    // in the opener.
    const unfixable = (vs: ClaimViolation[]) =>
      vs.filter((v) => v.claim.startsWith(RULE.why) || (v.claim.startsWith(RULE.education) && v.claim.includes("school and degree"))).length
    if (firstViolations.length) {
      console.warn("[coverletter] unsupported claims, retrying once", { claims: firstViolations })
      const factVs = firstViolations.filter((v) => !isRule(v))
      const ruleVs = firstViolations.filter(isRule)
      letter = fixDegreeStatus(await writeLetter(
        `${promptUser}\n\nREJECTED: ${baseLetter ? "Return the edits JSON again, rewriting or dropping only the sentences named below." : "Rewrite the letter, fixing only what is named below."}` +
          (factVs.length
            ? `\nThese claims are not supported by the resume and intake${baseLetter ? " (or the base letter, about the candidate), or are names kept from the old company" : ""}. Remove them and do not invent replacements. A "relabel" word is the job's term put on the candidate's experience: describe that experience in the resume's own words.\n${describeViolations(factVs)}`
            : "") +
          (ruleVs.length ? `\nThese break the LETTER RULES. Fix each one as those rules say:\n${describeViolations(ruleVs)}` : ""),
      ), degreeSource)
      let left = checkLetter(letter)
      // The retry can lose what the first draft had: the letter without a
      // base fixed its opener and dropped its dated why sentence (dev
      // 2026-12-09). Then the first draft is the one code repairs.
      if (unfixable(left) > unfixable(firstViolations)) {
        console.warn("[coverletter] retry lost what code cannot repair; repairing the first draft")
        letter = firstLetter
        left = firstViolations
      }
      if (left.length) {
        console.warn("[coverletter] repairing after retry", { claims: left })
        const beforeRepair = letter
        // House rules first: a gap sentence keeps its strength clause, a
        // company, "aligns with" or generic-close sentence goes, a forbidden
        // first-sentence phrase is replaced, a missing grad plan is added in
        // the sources' words. School and degree, and the dated why sentence,
        // cannot be written in code; they stay as the retry left them.
        // Unsupported facts and carryover first, while every flagged sentence
        // still reads as it was checked: the sentence goes. (Run last, it
        // missed a carryover sentence a relabel cut had already changed, dev
        // 2026-12-09.)
        // A sentence about her experience falls back instead of going: her
        // base sentence, else the resume bullet's wording; it goes only when
        // the fallback fails too (experienceFallback).
        const origins = baseOrigins.get(letter)
        const originOf = (s: string) => {
          const k = squash(s)
          if (origins?.has(k)) return origins.get(k)
          for (const [t, from] of origins ?? []) if (t.includes(k) || k.includes(t)) return from
          return undefined
        }
        const fallBack = (sentence: string): string => {
          if (sentence === firstSentence(letter) || !isExperienceSentence(sentence, roles)) return ""
          const fb = experienceFallback(sentence, {
            origin: originOf(sentence),
            base: baseLetter?.letter_text,
            oldNames,
            roles,
            fails: (t) => sentenceFails(t) || letter.includes(t),
          })
          if (fb) fallbacks.push({ from: sentence, to: fb.text, source: fb.source })
          return fb?.text ?? ""
        }
        const factVs = left.filter((v) => v.kind !== "relabel" && v.kind !== "status")
        for (const s of new Set(factVs.map((v) => v.sentence))) {
          if (!s || !letter.includes(s)) continue
          const fb = fallBack(s)
          if (fb) letter = letter.replace(s, fb)
        }
        letter = removeSentences(letter, factVs.filter((v) => letter.includes(v.sentence)))
        letter = fixLetterRules(letter, left.filter(isRule), facts.profile, jobText)
        // A posting word on the candidate's experience: the sentence goes.
        // Cutting just the word kept breaking the grammar ("managing event,
        // attendee flow", "skills vital, coaches, volunteers", "in roles
        // operational coordination", dev 2026-12-09). The opener and the dated
        // why sentence carry rules, so there only the word is cut.
        // Checked again on the letter as the fixes above left it: a gap
        // repair had already rewritten the flagged sentence, so the old
        // sentence text was not found and "client needs" stayed (dev
        // 2026-12-09).
        const relabelSentences = new Map<string, string[]>()
        for (const v of checkLetter(letter)) if (v.kind === "relabel") relabelSentences.set(v.sentence, [...(relabelSentences.get(v.sentence) ?? []), v.claim])
        for (const [sentence, words] of relabelSentences) {
          if (!letter.includes(sentence)) continue
          const carriesRule = sentence === firstSentence(letter) || hasDatedWhy(sentence, facts.profile)
          letter = letter.replace(sentence, carriesRule ? removeClaimPhrases(sentence, words) : fallBack(sentence))
        }
        // Vague filler about the job ("this internship's operational tools")
        // the retry did not replace with the posting's actual need: the
        // sentence goes (an experience sentence falls back). The opener and
        // the dated why sentence stay as they are.
        for (const v of checkLetter(letter)) {
          if (!v.claim.startsWith(RULE.vague) || !letter.includes(v.sentence)) continue
          if (v.sentence === firstSentence(letter) || hasDatedWhy(v.sentence, facts.profile)) continue
          letter = letter.replace(v.sentence, fallBack(v.sentence))
        }
        letter = letter
          .split(/\n{2,}/)
          .map((p) => p.replace(/[ \t]{2,}/g, " ").trim())
          .filter(Boolean)
          .join("\n\n")
        // A "This experience..." sentence whose sentence before it was cut
        // goes too.
        letter = dropOrphanedReferences(beforeRepair, letter)
      }
      // A resume role the first draft mentioned stays in the letter: one
      // fallback sentence comes back for any role the retry or the repair
      // took out entirely.
      const kept = keepRoles(firstLetter, letter, { base: baseLetter?.letter_text, oldNames, roles, fails: sentenceFails })
      letter = kept.letter
      for (const a of kept.added) fallbacks.push({ from: `(role gone: ${a.role})`, to: a.text, source: a.source })
      if (fallbacks.length) console.warn("[coverletter] fallback sentences", { fallbacks })
    }

    // Every letter closes on interest in the role and the next step, a
    // conversation; code adds that sentence when the retry left it out.
    // Company and role: the tracked application, else JobFit's reading of
    // the posting.
    let jobCompany = String(jobfitResult?.job_signals?.companyName || "").trim()
    let jobRole = String(jobfitResult?.job_signals?.jobTitle || "").trim()
    if (typeof body?.application_id === "string" && body.application_id.trim()) {
      const { data: app } = await supabaseAdmin
        .from("signal_applications")
        .select("company_name, job_title")
        .eq("id", body.application_id.trim())
        .eq("profile_id", profileId)
        .maybeSingle()
      if (app?.company_name) jobCompany = String(app.company_name).trim()
      if (app?.job_title) jobRole = String(app.job_title).trim()
    }
    // The posting's spelling of the company wins over a typo in the tracker
    // ("Zora" tracked, "Zola" posted); the coach is told (company_mismatch).
    const companyMismatch = postingCompanyName(jobCompany, jobText)
    if (companyMismatch) {
      console.warn("[coverletter] tracker company name differs from the posting", companyMismatch)
      jobCompany = companyMismatch.posting
    }
    // Rule 5 is the one rule code cannot repair, and the retry can still
    // leave it out (Warren Wilson reruns, dev 2026-12-09: 2 of 3 letters had
    // no dated why sentence). One short call writes just that sentence; it
    // goes in after the opening paragraph only when it carries a resume date,
    // names this job, and passes every sentence rule and the fact check.
    if (!hasDatedWhy(letter, facts.profile)) {
      const dates = [...sourceDates(facts.profile)].join(", ")
      // Two tries; the second is told why the first was turned down.
      let rejected = ""
      for (let attempt = 1; attempt <= 2; attempt++) {
      const resp = await client.responses.create({
        model: "gpt-4.1-mini",
        input: [
          {
            role: "system",
            content:
              "You write one sentence for a cover letter. Return only the sentence, no quotes.\n" +
              "The sentence says why the candidate wants this job, tied to one real experience from the resume, and gives that experience's month and year as written in the resume (for example \"Since August 2025, ...\" or \"In March 2023, ...\"). It names the job as \"this role\", \"this position\" or the job title.\n" +
              `${FACT_RULE}\n` +
              "Use the resume's own words for the experience. Do not describe the company, do not say the candidate lacks or is new to anything, and do not use an em dash.",
          },
          {
            role: "user",
            content:
              `JOB: ${jobRole || "this role"} at ${jobCompany || "the employer"}\n\nRESUME DATES: ${dates}\n\nRESUME AND INTAKE:\n${facts.profile}\n\nLETTER SO FAR:\n${letter}` +
              (rejected ? `\n\nREJECTED, write it again without these:\n${rejected}` : ""),
          },
        ],
      })
      const sentence = String(extractOutputText(resp) || "").trim().replace(/^["“]|["”]$/g, "").replace(/\s+/g, " ")
      const fails = sentence ? checkLetter(sentence).filter((v) => v.kind !== "status" || sentenceRule(v.claim)) : []
      if (sentence && splitSentences(sentence).length === 1 && hasDatedWhy(sentence, facts.profile) && !fails.length) {
        letter = insertAfterOpener(letter, sentence)
        console.warn("[coverletter] dated why sentence added", { sentence, attempt })
        break
      }
      rejected = fails.length ? describeViolations(fails) : "- it must be one sentence that gives a resume month and year and names this job"
      console.warn("[coverletter] dated why sentence turned down", { sentence, attempt, rejected })
      }
    }

    letter = fixDegreeStatus(letter, degreeSource)
    const withNextStep = addNextStep(letter, jobCompany, jobRole)
    if (withNextStep !== letter) console.warn("[coverletter] next-step close added in code")
    letter = withNextStep

    // Every letter: "Dear Hiring Manager," and "Sincerely," with the name.
    const sanitizedLetter = frameLetter(enforceSignalStyle(useCompanySpelling(letter, companyMismatch)), contact.full_name)

    const finalResult = {
      letter: sanitizedLetter,
      // Shown to the coach: the tracker's company name is not the posting's.
      ...(companyMismatch ? { company_mismatch: companyMismatch } : {}),
      contact,
      context_used: {
        jobfit: Boolean(jobfitContext),
        positioning: Boolean(positioningContext),
        writing_sample: Boolean(writingSample),
        cover_letter_strategy: Boolean(coverLetterStrategyBlock),
        base_letter: Boolean(baseLetter),
      },
      // The base letter this one was adapted from, for the coach's "what
      // changed" view. Absent when there was no base letter.
      ...(baseLetter ? { based_on: { letter_text: baseLetter.letter_text, written_for: baseLetter.written_for } } : {}),
    }

    // Resolve the jobfit run this letter is for, most-reliable-source first:
    //   1) jobfit_result.jobfit_run_id — the EXACT run whose analysis and
    //      cover_letter_strategy drove THIS letter, and the same run the Job
    //      Tracker application is keyed to (both come from that one jobfit run).
    //      Authoritative when present.
    //   2) Fallback that does NOT depend on the caller: the client's own
    //      jobfit_runs row for this identical job posting (client_profile_id +
    //      exact job_description), newest first. Exact-text match => same job,
    //      so it can never attach a different job's run; on no match we leave it
    //      null rather than guess (a wrong id simply wouldn't link, never mis-links).
    let jobfitRunId: string | null =
      typeof jobfitResult?.jobfit_run_id === "string" && jobfitResult.jobfit_run_id.trim()
        ? jobfitResult.jobfit_run_id.trim()
        : null
    if (!jobfitRunId && jobText) {
      const { data: jfMatch } = await supabaseAdmin
        .from("jobfit_runs")
        .select("id")
        .eq("client_profile_id", profileId)
        .eq("job_description", jobText)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle()
      jobfitRunId = (jfMatch?.id as string) ?? null
    }

    const { error: upsertErr } = await supabaseAdmin
      .from("coverletter_runs")
      .upsert(
        {
          client_profile_id: profileId,
          job_url: null,
          // Link to the upstream JobFit run (resolved above; primary source is
          // jobfit_result.jobfit_run_id, fallback is an exact job_description
          // match). Lets the coach tracker + detail panel and GET /api/runs/[id]
          // find this-job cover letter by jobfit_run_id. Null only when neither
          // source resolved (e.g. a truly standalone cover letter).
          jobfit_run_id: jobfitRunId,
          fingerprint_hash,
          fingerprint_code,
          result_json: finalResult,
          // Who ran it. On a re-run that lands on an existing row this
          // rewrites the actor too, so it always names whoever made the
          // letter now stored.
          ...createdBy(scope),
        },
        { onConflict: "client_profile_id,fingerprint_hash" }
      )

    if (upsertErr) {
      // ARTIFACT_WRITE_FAILED is a greppable marker, and console.ERROR not warn.
      // Warn is filtered out of most log views by default, which is half of why
      // positioning_runs stopped persisting on prod for two weeks with zero signal.
      //
      // Response behaviour is deliberately UNCHANGED — still 200 with the content.
      // A reader with an unsaved result is better off than one with an error. This
      // is about signal, not behaviour.
      console.error(
        `ARTIFACT_WRITE_FAILED table=coverletter_runs profileId=${profileId} reason=${upsertErr.message}`,
      )
    }

    // Track successful run
    // TODO(analytics-phase-2): replace with analytics_events insert per docs/signal-analytics-spec.md
    // Previous behavior: INSERT into jobfit_page_views with the payload below
    console.log('[analytics:deferred]', {
      call_site: 'app/api/coverletter/route.ts:566',
      would_have_written: {
        session_id: String(profileId || crypto.randomUUID()),
        page_name: "coverletter_run",
        page_path: "/api/coverletter",
        referrer: null,
      },
    })

    return withCorsJson(
      req,
      {
        ...finalResult,
        fingerprint_code,
        fingerprint_hash,
        reused: false,
      },
      200
    )
  } catch (err: any) {
    const detail = err?.message || String(err)
    // Errors that know their status first (ForbiddenError 403, a foreign
    // persona 400, a missing application 404), then the shared mapping.
    const status =
      typeof err?.status === "number"
        ? err.status
        : String(detail).toLowerCase().includes("access disabled")
          ? 403
          : errorStatus(err)

    return withCorsJson(req, { error: "Coverletter failed", detail }, status)
  }
}