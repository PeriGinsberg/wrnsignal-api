// app/api/positioning/route.ts
//
// ARCHITECTURAL PATTERN — read this before adding new LLM-judged fields.
//
// Several fields here (resume_bullet_edits, summary_statement) follow a
// three-layer pattern. Future contributors should mirror it:
//
//   1. Deterministic source-of-truth check
//      Run a regex / string search against the resume text BEFORE asking
//      the LLM anything. Capture a fact about presence, evidence, or
//      structure. Examples: detectExistingSummary() finds whether a
//      Summary section exists; normalizeBulletEdits() rejects any edit
//      whose BEFORE isn't a verbatim resume substring.
//
//   2. LLM judgment narrowed to what only the LLM can do
//      Pass the deterministic finding INTO the LLM prompt as a fact
//      ("summary_present: YES"). Constrain the LLM to judgments that
//      genuinely require LLM-level reasoning (alignment, tone, fit) —
//      never to facts a regex could verify.
//
//   3. Token-anchored renderer contract
//      LLM returns short tokens (e.g. "[aligned]", "[misaligned]",
//      "[missing]") in the why field. The server-side renderer maps
//      (deterministic_finding, llm_token) → user-facing message via a
//      lookup table. Free-text LLM output never reaches the user
//      directly. Any unknown LLM token defaults to the safest cell of
//      the table.
//
// History: this pattern was introduced after two production bugs where
// the LLM hallucinated answers to questions with deterministic answers
// (Ross Goldstein 2026-05-04: BEFORE bullets pulled from JD instead of
// resume; 2026-05-05: "no summary present" claim about a resume that
// had a clear SUMMARY header). In both cases a regex would have caught
// it for free.
//
// COLUMN SPLIT + PERSONAS READ ORDER — read this before adding any field
// that touches resume content.
//
// Storage layout:
//   - client_profiles.profile_text — the intake-form header ("Name: ...",
//     "Job type: ...", "Target roles: ...", "Target locations: ...",
//     "Timeline: ..."). Typically 200–400 chars. Does NOT contain bullets,
//     SUMMARY section, or any resume body content.
//   - client_profiles.resume_text — TRANSITIONAL fallback ONLY. Contains
//     the resume body for legacy zero-persona profiles. Wave 2 of the
//     personas refactor (2026-05-06) made resume reads go through personas
//     by default; this column is kept readable for the small remaining
//     legacy set but no new code should depend on it. WAVE 3 DEFERRED to
//     Phase 1.5 cleanup will retire writes to this column entirely and
//     eventually drop it.
//   - client_personas.resume_text — the canonical resume body, scoped to
//     a persona. A profile can have multiple personas (e.g., "Marketing"
//     and "Operations" personas of the same person); is_default=true
//     marks the persona used when the caller doesn't specify one.
//
// Read order (resolveResumeText in app/api/_lib/authProfile.ts):
//   1. Explicit persona_id passed in request body — that persona's
//      resume_text. source = "explicit_persona".
//   2. Default persona (is_default=true) for this profile — that
//      persona's resume_text. source = "default_persona".
//   3. client_profiles.resume_text — TRANSITIONAL FALLBACK. Logged
//      with [authProfile] using base_profile_fallback so we can track
//      legacy paths.
//
// History — three production bugs traced to this column ambiguity:
//   - Ross Goldstein 2026-05-04: BEFORE bullets pulled from JD instead
//     of resume; LLM had no resume to rewrite because the route used
//     the 200-char intake header as "RESUME" in the prompt.
//   - Ross Goldstein 2026-05-05: "no summary present" claim about a
//     resume that had a clear SUMMARY header — same root cause.
//   - Lily Stein 2026-05-06: Job Fit and positioning gave inconsistent
//     output because Job Fit was persona-aware but positioning was not;
//     positioning fell back to client_profiles.resume_text which was
//     stale relative to the active persona's resume.
//
// Wave 1 migration (2026-05-06): all 118 active profiles now have at
// least one default persona. 9 base/default drift cases resolved.
// Wave 2 (this commit): all resume reads go through personas; positioning,
// cover letter, and resume-rx routes accept persona_id.
// Wave 3 (deferred): stop writing to client_profiles.resume_text, drop
// the column. See Phase 1.5 cleanup list.
//
// The LLM prompt sends both intake header (CANDIDATE INTAKE block) and
// resume body (RESUME block), separately labeled.
import crypto from "crypto"
import OpenAI from "openai"
import { createClient } from "@supabase/supabase-js"
import { resolveRunSubject } from "../_lib/runSubject"
import { errorStatus } from "../_lib/routeError"
import { createdBy } from "@/lib/collab/scope"
import { corsOptionsResponse, withCorsJson } from "../_lib/cors"
import { computeKeywordCoverage } from "../_lib/keywordCoverage"
import { noEmDashesDeep } from "../../../lib/text/noEmDash"
import { findUnsupportedClaims, findSkillsInRoles, SKILL_RULE, findImportedJobTerms, removeClaimPhrases, describeViolations, droppedAdvisedContent, fixDegreeStatus, degreeStatusBlock, FACT_RULE, type ClaimViolation } from "../_lib/factCheck"
import { addedQualifiers } from "@/lib/coverletter/letterRules"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY })

const MISSING = "__MISSING__"
const POSITIONING_PROMPT_VERSION = "positioning_v3l_2026_12_09_skills_stay_skills"
const MODEL_ID = "current"

// Supabase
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

/**
 * Normalize values for deterministic fingerprinting
 */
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

function buildPositioningFingerprint(payload: any) {
  const normalized = normalize(payload)
  const canonical = JSON.stringify(normalized)

  const fingerprint_hash = crypto.createHash("sha256").update(canonical).digest("hex")
  const fingerprint_code =
    "PO-" + parseInt(fingerprint_hash.slice(0, 10), 16).toString(36).toUpperCase()

  return { fingerprint_hash, fingerprint_code }
}

function safeJsonParse(raw: string) {
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

function isNonEmptyString(x: any): x is string {
  return typeof x === "string" && x.trim().length > 0
}

function asString(x: any, fallback = ""): string {
  return isNonEmptyString(x) ? x.trim() : fallback
}

function asStringArray(v: any): string[] {
  return Array.isArray(v) ? v.filter(isNonEmptyString).map((s: string) => s.trim()) : []
}

function extractResumeBullets(resumeText: string) {
  // v1: lines that look like bullets
  return resumeText
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => /^[-•*]\s+/.test(l) || /^\d+\.\s+/.test(l))
    .join("\n")
}

type ArrangePick = {
  role: string
  why: string
  evidence: string[]
  action: string
}

function normalizeArrangePickArray(arr: any): ArrangePick[] {
  if (!Array.isArray(arr)) return []
  return arr
    .map((x: any) => ({
      role: asString(x?.role, "Unknown"),
      why: asString(x?.why, ""),
      evidence: asStringArray(x?.evidence),
      action: asString(x?.action, ""),
    }))
    .filter((x: ArrangePick) => x.role && (x.why || x.action))
}

type BulletEdit = {
  job_title: string
  before: string
  after: string
  why: string
  evidence: string
}

// Minimum body length for a "Summary" section to count as actually present.
// A header with no body (e.g. "SUMMARY\n\nEXPERIENCE") or a tiny placeholder
// ("Summary: TBD") shouldn't qualify — the widget would falsely tell the
// user their summary is fine when it's effectively empty. 20 chars is just
// above one short sentence ("Recruiting leader.") and below any substantive
// summary we've observed in real client resumes.
const MIN_SUMMARY_BODY_LENGTH = 20

// Detect whether the resume has a Summary section near the top. Returns
// presence + the canonical header line + the body paragraph(s) immediately
// following. Used by the positioning route to gate the LLM's alignment
// judgment with a deterministic presence answer.
//
// Header regex matches the canonical section names (summary, professional
// summary, profile, about, about me, career summary, executive summary)
// optionally followed by a colon, on their own line. The `m` flag treats
// both \n and \r\n line endings correctly, so resumes pasted from Word
// (which tend to use \r\n) work the same as ones from plain text.
function detectExistingSummary(resumeText: string): {
  present: boolean
  headerLine: string | null
  body: string | null
} {
  const headerRe =
    /^(summary|professional\s+summary|profile|about\s+me|about|career\s+summary|executive\s+summary)\s*:?\s*$/im
  const m = resumeText.match(headerRe)
  if (!m || m.index == null) return { present: false, headerLine: null, body: null }

  // Body = paragraphs immediately after the header, up to the next
  // ALL-CAPS-section-header (e.g. "EXPERIENCE", "EDUCATION") or the end of
  // the resume. Normalize \r\n → \n so the line-walk is uniform.
  const after = resumeText.slice(m.index + m[0].length).replace(/\r\n/g, "\n")
  const lines = after.split("\n")
  const bodyLines: string[] = []
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed) continue
    // Heuristic: an ALL-CAPS line of 3-40 chars (letters, spaces, &, optional
    // colon) is likely the next section header. Stop body collection there.
    if (/^[A-Z][A-Z\s&]{2,40}:?$/.test(trimmed) && trimmed === trimmed.toUpperCase()) {
      break
    }
    bodyLines.push(trimmed)
  }
  const body = bodyLines.join(" ").trim()
  if (body.length < MIN_SUMMARY_BODY_LENGTH) {
    return { present: false, headerLine: m[0], body: null }
  }
  return { present: true, headerLine: m[0], body }
}

// Canonicalize a string for "is this present in the resume?" comparison.
// Strips leading bullet markers (•, -, *, ·, –, —), trailing punctuation
// (.,;:), collapses internal whitespace, lowercases. The LLM frequently
// trims a leading bullet character or trailing period when copying a
// resume bullet, so naive substring match would drop legitimate edits.
// This canonicalization is symmetric — applied to both the resume haystack
// and each candidate BEFORE before comparison.
function canonicalizeForMatch(s: string): string {
  return String(s || "")
    .replace(/^[\s•·–—\-\*]+/, "")
    .replace(/[\s.,;:]+$/, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
}

function normalizeBulletEdits(
  arr: any,
  resumeText: string,
  ctx: { profileId: string; fingerprintCode: string }
): BulletEdit[] {
  if (!Array.isArray(arr)) return []
  // Pre-canonicalize the entire resume once for repeated substring checks.
  const haystack = canonicalizeForMatch(resumeText)
  const allEdits = arr
    .map((b: any) => ({
      job_title: asString(b?.job_title, "Unknown role"),
      before: asString(b?.before, ""),
      after: asString(b?.after, ""),
      why: asString(b?.why, ""),
      evidence: asString(b?.evidence, ""),
    }))
    .filter((b: BulletEdit) => b.before && b.after)

  const accepted: BulletEdit[] = []
  for (const edit of allEdits) {
    const canon = canonicalizeForMatch(edit.before)
    if (canon && haystack.includes(canon)) {
      accepted.push(edit)
      continue
    }
    // Drop and log. The BEFORE field on this edit is not present in the
    // resume — most often this means the LLM pulled the BEFORE from the
    // job description (Ross Goldstein bug, 2026-05-04). Logging the run
    // identifier + rejected before + short resume excerpt gives ongoing
    // visibility into how often the LLM still misbehaves after the
    // prompt tightening.
    console.log(
      "[positioning] dropped bullet edit — BEFORE not in resume:",
      JSON.stringify({
        profileId: ctx.profileId,
        fingerprintCode: ctx.fingerprintCode,
        droppedBefore: edit.before.slice(0, 200),
        resumeExcerpt: resumeText.slice(0, 240).replace(/\s+/g, " "),
      })
    )
  }
  return accepted
}

/**
 * The last-resort summary draft, from the resume's own degree line, when the
 * model gave no draft that survives the fact check. Plain, but never empty.
 */
function fallbackSummary(resumeText: string, candidateStatus: string): string {
  const degree = /\b((?:Bachelor|Master|Associate)(?:'s)? of [A-Za-z ]+?)(?=\s*[,|;\n]|$)/m.exec(resumeText)?.[1]?.trim()
  if (candidateStatus === "student") {
    return degree ? `Student pursuing a ${degree}.` : "Student ready to contribute to this role."
  }
  const noun = candidateStatus === "graduated" ? "Recent graduate" : "Early-career candidate"
  return degree ? `${noun} with a ${degree}.` : `${noun} ready to contribute to this role.`
}

/** A summary that calls a graduate a student ("Economics student with..."). */
function calledStudent(summary: string, candidateStatus: string): boolean {
  return candidateStatus === "graduated" && /\bstudents?\b/i.test(summary)
}

/**
 * CORS preflight
 */
export async function OPTIONS(req: Request) {
  return corsOptionsResponse(req.headers.get("origin"))
}

/**
 * Positioning with caching by fingerprint.
 */
export async function POST(req: Request) {
  try {
    const body = await req.json()

    // Whose profile this runs on, and the inputs. The caller themselves, or a
    // client the caller coaches with full access (?client_profile_id=), in
    // which case the job, JobFit result and persona come from the client's own
    // JobFit run for body.application_id. See app/api/_lib/runSubject.ts.
    const subject = await resolveRunSubject(req, supabaseAdmin, body, { withPositioning: false })
    const { scope, jobText } = subject

    // JobFit signal (Flavor 2 bullet eval). Optional in the request body.
    // When present we switch bullet eval to substantive JobFit-informed
    // reframes; when absent we fall back to keyword injection (today's
    // behavior). Defensive: jobfit_result may be null, a V4 result without
    // these fields, or partial — extract what's there, decide on presence.
    const jobfitResult = subject.jobfitResult
    const riskStructured: any[] = Array.isArray(jobfitResult?.risk_structured)
      ? jobfitResult.risk_structured
      : []
    const positioningReframe =
      typeof jobfitResult?.positioning_strategy?.reframe === "string"
        ? jobfitResult.positioning_strategy.reframe.trim()
        : ""
    // The Why bullets' advice ("reframe your Northfield bullet around X") and
    // JobFit's lead section. Positioning makes the resume edits the advice
    // calls for, so the result page, the resume and the letter agree.
    const whyAdvice: Array<{ keyword: string; action: string }> = (
      Array.isArray(jobfitResult?.why_structured) ? jobfitResult.why_structured : []
    )
      .map((w: any) => ({
        keyword: typeof w?.keyword === "string" ? w.keyword.trim() : "",
        action: typeof w?.action === "string" ? w.action.trim() : "",
      }))
      .filter((w: { action: string }) => w.action)
    const positioningLeadSection =
      typeof jobfitResult?.positioning_strategy?.lead_section === "string"
        ? jobfitResult.positioning_strategy.lead_section.trim()
        : ""
    const jobfitSignalPresent =
      riskStructured.length > 0 ||
      positioningReframe.length > 0 ||
      whyAdvice.length > 0 ||
      positioningLeadSection.length > 0

    // Degree status from the JobFit engine, so the summary never calls a
    // graduate a "student". "unknown" when there is no JobFit run.
    const degreeStatus: string =
      typeof jobfitResult?.profile_signals?.degreeStatus === "string"
        ? jobfitResult.profile_signals.degreeStatus
        : "unknown"
    const candidateStatus =
      degreeStatus === "has_degree" ? "graduated" : degreeStatus === "in_progress" ? "student" : "unknown"

    // IMPORTANT — column split. profileText is the intake-form header
    // ("Name: ...\nJob type: ...\nTarget roles: ..." — typically <300 chars).
    // resumeText is the actual resume body, resolved from a persona via
    // getAuthedProfileText's read order (explicit persona → default persona →
    // base profile). See top-of-file architectural pattern note for history.
    // profileId is the SUBJECT's: the client's, when a coach is acting.
    const {
      profileId,
      profileText,
      resumeText,
      activePersonaId,
    } = subject.profile
    // personaSource is logged inside resolveResumeText when it falls back
    // to base_profile_fallback — no need to log again at the route level.

    // Deterministic keyword coverage. Bullets live in the resume body, not
    // the intake header, so this reads resumeText.
    const resumeBulletsRaw = extractResumeBullets(resumeText)
    const keywordCoverage = computeKeywordCoverage(jobText, resumeBulletsRaw, {
      max_keywords: 30,
      missing_top_n: 8,
    })

    // Missing keywords (single source of truth, no duplicates)
    const missingHighPriorityKeywords = (keywordCoverage?.missing_top ?? [])
      .map((x: any) => String(x?.phrase || "").trim())
      .filter(Boolean)
      .filter((k) => k.length >= 3)
      .filter(
        (k) =>
          !["execution", "support", "communication", "stakeholder", "initiative", "process"].includes(
            k.toLowerCase()
          )
      )
      .slice(0, 8)

    const missingHighPriorityKeywordsText = missingHighPriorityKeywords.length
      ? missingHighPriorityKeywords.map((k) => `- ${k}`).join("\n")
      : "- None"

    // Fingerprint pins. Includes resumeText so editing the resume busts the
    // cache — previously fingerprint hashed only the 200-char intake header,
    // so resume edits produced no fingerprint change and the cache served
    // stale results.
    const fingerprintPayload = {
      job: { text: jobText || MISSING },
      profile: {
        id: profileId || MISSING,
        text: profileText || MISSING,
        resume: resumeText || MISSING,
        // Including activePersonaId in the fingerprint key means switching
        // persona busts the cache automatically — previously the cache was
        // persona-blind and a Job Fit run against persona A would hit the
        // cache for a positioning run against persona B (Lily Stein bug).
        persona_id: activePersonaId || MISSING,
      },
      system: {
        positioning_prompt_version: POSITIONING_PROMPT_VERSION,
        model_id: MODEL_ID,
        // Distinguishes the JobFit-informed prompt path from the keyword-
        // injection fallback so the two never serve each other's cache.
        bullet_eval_mode: jobfitSignalPresent
          ? "jobfit_reframe"
          : "keyword_injection",
      },
      keyword_logic: {
        max_keywords: 30,
        missing_top_n: 8,
      },
      // The exact JobFit signal consumed drives the bullet output, so it must
      // drive the cache key — otherwise a positioning re-run after JobFit could
      // serve a stale pre-JobFit cached result. MISSING when no signal.
      jobfit_signal: jobfitSignalPresent
        ? {
            risk_structured: riskStructured,
            positioning_reframe: positioningReframe,
            positioning_lead_section: positioningLeadSection || MISSING,
            why_advice: whyAdvice.length ? whyAdvice : MISSING,
          }
        : MISSING,
      candidate_status: candidateStatus,
    }

    const { fingerprint_hash, fingerprint_code } = buildPositioningFingerprint(fingerprintPayload)

    // 1) Lookup existing run
    const { data: existingRun, error: findErr } = await supabaseAdmin
      .from("positioning_runs")
      .select("result_json, fingerprint_code, fingerprint_hash, created_at")
      .eq("client_profile_id", profileId)
      .eq("fingerprint_hash", fingerprint_hash)
      .maybeSingle()

    if (findErr) {
      console.warn("positioning_runs lookup failed:", findErr.message)
    }

    if (existingRun?.result_json) {
      return withCorsJson(
        req,
        {
          ...(existingRun.result_json as any),
          fingerprint_code,
          fingerprint_hash,
          reused: true,
        },
        200
      )
    }

    // ── Flavor 2 (jobfit-reframe): conditional bullet-eval prompt assembly ──
    // JobFit signal present → substantive reframe rules + a JobFit-analysis
    // block + a reframe task. Absent → today's keyword-injection prompt
    // verbatim (fallback). Shared sections (role angle, arrange, summary, the
    // JSON output shape, WHY-THIS-MATTERS, WORDING CONSTRAINT) are identical
    // in both paths. normalizeBulletEdits' verbatim-before invariant grounds
    // both paths and is unchanged.
    if (!jobfitSignalPresent) {
      console.log(
        "[positioning] no JobFit signal in request — keyword-injection fallback path",
        { profileId: profileId || "", fingerprintCode: fingerprint_code }
      )
    }

    const bulletEditRules = jobfitSignalPresent
      ? `BULLET EDIT RULE — SUBSTANTIVE REFRAME (JobFit signal provided):
Rewrite each chosen bullet as a TRANSFORMATION of the original — the same bullet restructured. Same facts, same scope, different framing and emphasis. You are editing the sentence, not appending keywords to it.

GROUNDING (ABSOLUTE):
- "before" MUST be a verbatim copy of a bullet from the RESUME.
- "after" may use ONLY facts already present in that "before" bullet — its own actions, tools, metrics, scope, and outcomes. Do NOT introduce a metric, technology, employer, responsibility, or result the original bullet does not state. Reframing is re-emphasis, never addition.
- If a bullet cannot be improved without inventing something, return no edit for it.

USE THE JOBFIT SIGNAL TO DECIDE WHAT TO REFRAME:
- GAPS TO PROBE: each gap is a JD requirement the resume under-signals. For each bullet, ask: do this bullet's OWN facts (actions, tools, metrics, outcomes already present) genuinely speak to any gap? If yes, reframe the bullet to surface that relevance explicitly and lead with it. If no, the gap does NOT apply to this bullet — leave it alone. Never imply a gap is covered if the bullet's own content does not support it.
- POSITIONING DIRECTION: when provided and it fits a bullet, reframe toward that angle.
- JOBFIT ADVICE: the candidate's JobFit result already told them how to change their resume. For EACH advice item that asks for a resume change (reframe, retitle, reword, lead with, emphasize), make that edit on the bullet it names. Skip the item only when the edit would need a fact that bullet does not contain, or when it is about the cover letter, interviews, or networking. Never do the opposite of an advice item. Advice is followed only inside the GROUNDING rules above: a job phrase may replace the bullet's wording only when it names the same activity the bullet describes. If advice asks you to relabel an activity as a different one (reconciling records as "daily cashiering", subscription processing as "client onboarding"), or to add a quantifier the bullet does not state, skip that item.
- If no gap, positioning direction, or advice item applies to a bullet, do NOT rewrite it — leave it out of the edits. Do not force reframes without signal.

GOOD vs BAD:
- GOOD: re-leads with the most role-relevant action/outcome already in the bullet; promotes a concrete result that was buried; reads as the same accomplishment told for THIS role.
- BAD: appending a JD keyword to an unchanged sentence; adding vague language ("stakeholders," "cross-functional," "effective"); inflating scope; inventing specifics.`
      : `BULLET EDIT RULE (NON-NEGOTIABLE):
Only rewrite bullets to clearly highlight missing high-priority job keywords that your resume already supports.
Do not add new facts. Do not invent tools, metrics, or outcomes.

KEYWORD STRICTNESS RULE:
- Bullet edits must introduce or emphasize a SPECIFIC noun or tool (e.g., research, reports, analysis, dashboards, Excel, client deliverables).
- Do NOT rewrite bullets to add vague business language such as:
  “effective,” “support,” “requirements,” “customers,” “stakeholders,” or similar.
- If only vague wording can be added, return no edit.

REDUNDANCY RULE (CONDITIONAL):
- Do NOT rewrite a bullet if the change only restates what the bullet already clearly communicates.
- An exception is allowed ONLY when the rewrite introduces an exact, job-relevant keyword or phrase that appears in the job description.
- If the added wording does not improve keyword visibility or introduce a concrete noun, return no edit.
- When in doubt, return no edit.`

    // Per-risk lines for the JobFit-analysis block (severity shown as context,
    // no prioritization rules — model infers). Defensive against malformed
    // risk items; drops fully-empty ones.
    const riskLines = riskStructured
      .map((r: any) => {
        const kw = typeof r?.keyword === "string" ? r.keyword.trim() : ""
        const sev = typeof r?.severity === "string" ? r.severity.trim() : ""
        const gap = typeof r?.gap === "string" ? r.gap.trim() : ""
        const adj =
          typeof r?.adjacent_evidence === "string"
            ? r.adjacent_evidence.trim()
            : ""
        const head = `- ${kw}${sev ? ` (${sev})` : ""}: ${gap}`
        return adj ? `${head}\n  (adjacent evidence: ${adj})` : head
      })
      .filter((line: string) => line.trim() !== "- :")
      .join("\n")

    const jobfitAnalysisBlock = jobfitSignalPresent
      ? `JOBFIT ANALYSIS (from the SIGNAL JobFit run — use this to choose which bullets to reframe and how):

Gaps to address (JD requirements your resume under-signals — reframe a bullet only when its own facts genuinely speak to the gap):
${riskLines || "- (none surfaced)"}

Positioning direction (lead with this angle where a bullet fits it):
${positioningReframe || "None provided."}

Lead section (JobFit's advice on what goes first; use it as Lead With):
${positioningLeadSection || "None provided."}

JobFit advice (from the Why bullets the candidate sees; make each resume edit it calls for, or skip it per the BULLET EDIT RULE). A rewrite never drops content this advice says to add or keep: if the advice says to add or quantify social media work, a rewrite of a bullet that mentions social media content keeps it:
${whyAdvice.length ? whyAdvice.map((w, i) => `${i + 1}. [${w.keyword}] ${w.action}`).join("\n") : "- (none)"}

`
      : ""

    const bulletEditTask = jobfitSignalPresent
      ? `5) Resume Bullet Edits (SUBSTANTIVE REFRAME — follow the BULLET EDIT RULE):
   - "before" = a verbatim bullet from the RESUME above. "after" = that SAME bullet restructured, using ONLY facts already in it.
   - Reframe a bullet ONLY when its own facts are genuinely relevant to a listed gap, the positioning direction, or a JobFit advice item. Make every resume edit the JobFit advice calls for unless the bullet's own facts cannot support it. Skip bullets where no signal applies.
   - Do NOT add metrics, tools, employers, or outcomes not in the original bullet.
   - Return 0–6 edits. Do not pad. If no bullet has grounded, reframe-worthy relevance, return an empty array.`
      : `5) Resume Bullet Edits:
   - BEFORE field rule: BEFORE must be a verbatim copy of an existing bullet from the RESUME text above. Do NOT paraphrase or copy from the JOB DESCRIPTION. If no resume bullet is a strong candidate for a missing keyword, omit that edit entirely.
   - Each edit MUST include at least ONE exact phrase from the HIGH-PRIORITY JOB KEYWORDS list above (copy it verbatim) in the AFTER field.
   - Only do this if the resume facts already support it. Do not add new facts.
   - Do not use generic substitutes like “execution,” “support,” “cross-team,” or “stakeholder” unless they appear verbatim in the job keywords list.
   - Return 0–6 edits. Do not pad.
   - If you cannot truthfully include any of the listed keywords in a bullet, return an empty array.`

    const system = `
You are WRNSignal by Workforce Ready Now (Positioning module).

IMPORTANT PRODUCT RULE:
Job Fit is the ONLY module allowed to recommend Apply / Apply with caution / Do not apply.
You MUST NOT output any apply recommendation.

STUDENT UX GOAL:
Make this so clear that a college student can take action immediately.
Short sentences. No buzzwords. No cringe. Not nit picky.

ANTI-FABRICATION (ABSOLUTE):
- Use ONLY facts present in the resume text.
- Mirror job keywords ONLY if the resume already supports them factually.
- Never invent tools, metrics, stakeholders, industries, responsibilities, or outcomes.
- Never change the function or industry of a role.
- If something is too vague to safely align, skip it.

${FACT_RULE}

${SKILL_RULE}

EVIDENCE REQUIREMENT (STRICT):
For every recommendation (role angle, ordering, summary, bullet edits),
include evidence as exact quotes copied verbatim from the resume text.
If you cannot quote evidence, do not include the recommendation.

SUMMARY STATEMENT LOGIC:
- A deterministic detector has already decided whether a Summary section is
  present in the resume. Its result will be stated explicitly in the user
  message under "SUMMARY DETECTION (deterministic)". DO NOT re-judge presence.
  If the detector says summary_present: YES, treat that as fact even if you
  think the section is weak or hard to find.
- Your job is to judge ONLY whether the existing summary (if present) is
  aligned to the candidate's target role(s) and the job description.
- The why field MUST start with one of these exact tokens, including brackets:
    [missing]    — used only when summary_present: NO. Set need_summary: YES.
                   recommended_summary: a one-sentence factual draft.
    [misaligned] — used only when summary_present: YES but the existing
                   summary doesn't anchor on the target role's keywords or
                   responsibilities. Set need_summary: YES.
                   recommended_summary: a one-sentence factual rewrite.
    [aligned]    — used only when summary_present: YES and the summary
                   reasonably anchors on the target role. Set need_summary: NO.
                   recommended_summary: null.
- After the bracketed token, write one short sentence explaining the choice.
  This sentence should NOT use the words "missing", "lacks", "no summary"
  unless the token is [missing]. The bracketed token is the source of truth
  for renderer logic; the sentence after is for human readers.
- recommended_summary must be factual (use only resume facts), one sentence,
  null only when the token is [aligned].
- recommended_summary must match CANDIDATE STATUS in the user message. If
  "graduated", never call the candidate a student: use "graduate" or the
  degree ("Economics graduate"). If "student", student framing is fine. If
  "unknown", infer from resume dates; a graduation date before today means
  graduated.

${bulletEditRules}

WHY THIS MATTERS RULE:
- Write exactly ONE short sentence.
- Explain what becomes clearer to a recruiter.
- Use plain language.
- Do NOT mention keywords, alignment, matching, ATS, or the job description.

WORDING CONSTRAINT:
Do not introduce abstract tool phrases like “data analytics tools,” “analytical tools,” or “research tools.”
If a specific tool is not named in the resume, describe the activity plainly (e.g., “analyzing data in Excel”).




OUTPUT RULES FOR BULLET EDITS:
- Return 0 bullet edits if none are needed.
- If edits are needed, return 1–6 high-impact edits.
- Do not pad the list to reach a minimum.



Return VALID JSON ONLY with this exact shape:
{
  "student_intro": string,

  "role_angle": {
    "label": string,
    "why": string,
    "evidence": string[]
  },

  "arrange_resume": {
    "intro": string,
    "lead_with": [{ "role": string, "why": string, "evidence": string[], "action": string }],
    "support_with": [{ "role": string, "why": string, "evidence": string[], "action": string }],
    "then_include": [{ "role": string, "why": string, "evidence": string[], "action": string }],
    "de_emphasize": [{ "role": string, "why": string, "evidence": string[], "action": string }]
  },

  "summary_statement": {
    "need_summary": "YES" | "NO",
    "why": string,
    "recommended_summary": string | null,
    "evidence": string[]
  },
// The "why" field must follow the WHY THIS MATTERS RULE above.

  "resume_bullet_edits": [
    {
      "job_title": string,
      "before": string,
      "after": string,
      "why": string,
      "evidence": string
    }
  ]
}
    `.trim()

    // Detector reads the resume body, not the intake header.
    const summaryDetection = detectExistingSummary(resumeText)
    const summaryDetectionBlock = summaryDetection.present
      ? `SUMMARY DETECTION (deterministic):
  summary_present: YES
  (the resume contains a Summary section near the top — see RESUME above)`
      : `SUMMARY DETECTION (deterministic):
  summary_present: NO
  (the resume does not contain a Summary section, or the section is empty)`
    // Degree dates for the prompt (a past end date means completed).
    const degreeText = `${profileText}\n${resumeText}`

    const user = `
CANDIDATE INTAKE (verbatim — target roles, locations, timeline, etc.):
${profileText}

RESUME (verbatim):
${resumeText}

${degreeStatusBlock(degreeText)}

JOB DESCRIPTION (verbatim):
${jobText}

HIGH-PRIORITY JOB KEYWORDS (SYSTEM-DETERMINED):
These are important keywords/phrases from the job description that are currently missing or underrepresented in your resume bullets:
${missingHighPriorityKeywordsText}

${jobfitAnalysisBlock}${summaryDetectionBlock}

CANDIDATE STATUS (from the JobFit degree check, authoritative): ${candidateStatus}

TASK (do in order):
1) ROLE ANGLE (DETERMINISTIC):
   Select exactly ONE role angle label from the list below.
   The label must match one of these values exactly. Do not invent new labels.

   Role Angle Labels:
   - Client-Facing / Communication
   - Analytical / Quantitative
   - Creative / Storytelling
   - Technical / Builder
   - Operations / Execution
   - Leadership / Program Ownership
   - Research / Knowledge Creation
   - Business / Commercial
   - Early-Career Generalist
   - Other

   Rules:
   - Choose the closest fit based only on resume evidence and job context.
   - Use "Early-Career Generalist" when experience is broad or mixed.
   - Use "Other" only if none apply, and explain why.

2) Explain why in 1–2 sentences and include supporting resume evidence quotes in the evidence array. Each evidence item MUST be a verbatim quote from the resume that proves this role angle. Do NOT include metadata like "Job type: Full Time" or "Target Roles: ..." — only actual resume text.
3) Provide How to Arrange Your Resume:
   - Include the sentence: "You have about 7 seconds to make an impact with a hiring manager. Lead with your most relevant experience."
   - Make clear this is reordering existing facts, not rewriting them.
   - Output Lead With (1), Support With (1–2), Then Include (0–2), De-emphasize (0–1) if applicable.
   - If the JOBFIT ANALYSIS gives a Lead section, Lead With must be that section.
4) Summary Statement: follow SUMMARY STATEMENT LOGIC in the system prompt.
   Use the deterministic summary_present value from above; do not re-judge
   presence. The why field MUST start with one of [missing], [misaligned],
   or [aligned] — exact tokens, including brackets. need_summary,
   recommended_summary, and evidence must be consistent with the chosen token.
${bulletEditTask}

Return JSON only. No markdown. No extra text.
    `.trim()

    const callModel = async (userText: string) => {
      const resp = await client.responses.create({
        model: "gpt-4.1-mini",
        input: [
          { role: "system", content: system },
          { role: "user", content: userText },
        ],
      })
      // @ts-ignore
      const raw = (resp as any).output_text || ""
      return { raw, parsed: safeJsonParse(raw) }
    }

    // Fact check, one retry: a bullet rewrite or summary that states a
    // number, license, tool or result not in the resume or intake, or a
    // summary calling a graduate a student, is sent back once with the
    // rejected claims named. What still fails is dropped below.
    const factProfile = { profile: `${profileText}\n${resumeText}` }
    // A rewrite may re-emphasize, never relabel: no posting word for an
    // activity the resume and intake never describe ("daily cashiering").
    const rewriteClaims = (text: string): ClaimViolation[] => [
      ...findUnsupportedClaims(text, factProfile),
      ...findImportedJobTerms(text, { profile: factProfile.profile, job: jobText }),
    ]
    // The summary may name the job it targets ("seeking a wealth management
    // associate role"): the posting's title words are not a relabel there.
    const jobTitleWords = String(jobfitResult?.job_signals?.jobTitle ?? "")
    const summaryClaims = (text: string): ClaimViolation[] => [
      ...findUnsupportedClaims(text, factProfile),
      ...findImportedJobTerms(text, { profile: `${factProfile.profile} ${jobTitleWords}`, job: jobText }),
    ]
    // A rewrite may not drop what a Why bullet says to add or keep ("social
    // media content" while Why #2 says to add a social media bullet).
    const whyTexts: string[] = (Array.isArray(jobfitResult?.why_structured) ? jobfitResult.why_structured : [])
      .map((w: any) => [w?.keyword, w?.lead, w?.action].filter((x) => typeof x === "string").join(" "))
    const droppedWhyContent = (before: string, after: string): ClaimViolation[] => {
      const words = droppedAdvisedContent(before, after, whyTexts)
      return [
        ...(words.length ? [{ kind: "relabel" as const, claim: `drops "${words.join(" ")}", which the Why advice says to add or keep`, sentence: after }] : []),
        // "primary", "lead", "sole"... the original bullet never had.
        ...addedQualifiers(before, after).map((q) => ({ kind: "relabel" as const, claim: q, sentence: after })),
      ]
    }
    // A bullet rewrite belongs to its role: a Skills-list item the role's
    // bullets do not state cannot be added to it.
    const skillsInRole = (after: string, jobTitle: string): ClaimViolation[] =>
      findSkillsInRoles(after, factProfile.profile, jobTitle ? { role: jobTitle } : {})
    const positioningViolations = (p: any): ClaimViolation[] => {
      const vs: ClaimViolation[] = []
      for (const e of Array.isArray(p?.resume_bullet_edits) ? p.resume_bullet_edits : []) {
        vs.push(...rewriteClaims(asString(e?.after, "")))
        vs.push(...skillsInRole(asString(e?.after, ""), asString(e?.job_title, "")))
        vs.push(...droppedWhyContent(asString(e?.before, ""), asString(e?.after, "")))
      }
      const summary = asString(p?.summary_statement?.recommended_summary, "")
      vs.push(...summaryClaims(summary))
      if (calledStudent(summary, candidateStatus)) {
        vs.push({ kind: "status", claim: "student (candidate has graduated)", sentence: summary })
      }
      return vs
    }

    let { raw, parsed } = await callModel(user)
    // Kept for the summary fallback: if the retry's summary cannot be
    // cleaned, the first answer's may be.
    const firstParsed = parsed
    const firstViolations = parsed ? positioningViolations(parsed) : []
    if (firstViolations.length) {
      console.warn("[positioning] unsupported claims, retrying once", { claims: firstViolations })
      const retry = await callModel(
        `${user}\n\nREJECTED: your previous answer made these claims, which the resume and CANDIDATE STATUS do not support. Rewrite without them and do not invent replacements:\n${describeViolations(firstViolations)}`,
      )
      if (retry.parsed) ({ raw, parsed } = retry)
    }

    if (!parsed) {
      return withCorsJson(
        req,
        {
          student_intro:
            "I could not generate your positioning plan because the model did not return valid JSON. Paste the full job description again and retry.",

          role_angle: { label: "Unclear", why: raw || "Non-JSON response.", evidence: [] },

          arrange_resume: {
            intro:
              "You have about 7 seconds to make an impact with a hiring manager. Lead with your most relevant experience. This is about reordering your resume facts, not rewriting them.",
            lead_with: [],
            support_with: [],
            then_include: [],
            de_emphasize: [],
          },

          summary_statement: {
            need_summary: "YES",
            why: "No summary recommendation due to invalid model output.",
            recommended_summary: null,
            evidence: [],
          },

          resume_bullet_edits: [],

          fingerprint_code,
          fingerprint_hash,
          reused: false,
        },
        200
      )
    }

    const baseIntro = asString(
      parsed?.student_intro,
      "Here is the clearest way to position your resume for this job, with only factual, high-impact changes."
    )

    const bulletPolicy =
      "We only recommend bullet changes when they clearly highlight the most important keywords for this job that your resume already supports."

    const student_intro = baseIntro.endsWith(".") ? `${baseIntro} ${bulletPolicy}` : `${baseIntro}. ${bulletPolicy}`

    const roleRaw = parsed?.role_angle && typeof parsed.role_angle === "object" ? parsed.role_angle : {}
    const role_angle = {
      label: asString(roleRaw?.label, "Unclear"),
      why: asString(roleRaw?.why, ""),
      evidence: asStringArray(roleRaw?.evidence),
    }

    const arrangeRaw =
      parsed?.arrange_resume && typeof parsed.arrange_resume === "object" ? parsed.arrange_resume : {}

    const arrange_resume = {
      intro: asString(
        arrangeRaw?.intro,
        "You have about 7 seconds to make an impact with a hiring manager. Lead with your most relevant experience. This is about reordering your resume facts, not rewriting them."
      ),
      lead_with: normalizeArrangePickArray(arrangeRaw?.lead_with),
      support_with: normalizeArrangePickArray(arrangeRaw?.support_with),
      then_include: normalizeArrangePickArray(arrangeRaw?.then_include),
      de_emphasize: normalizeArrangePickArray(arrangeRaw?.de_emphasize),
    }

    const summaryRaw =
      parsed?.summary_statement && typeof parsed.summary_statement === "object" ? parsed.summary_statement : {}

    // Token-anchored renderer: parse the LLM's why field for a leading
    // [missing] / [misaligned] / [aligned] token and combine with the
    // deterministic summaryDetection.present to drive the user-facing
    // message. Free-text LLM output never reaches the user — every
    // outcome maps through the table below.
    const llmWhy = asString(summaryRaw?.why, "")
    const llmTokenMatch = llmWhy.match(/^\s*\[(missing|misaligned|aligned)\]/i)
    let llmToken: "missing" | "misaligned" | "aligned" | null = llmTokenMatch
      ? (llmTokenMatch[1].toLowerCase() as "missing" | "misaligned" | "aligned")
      : null

    // Defensive defaulting: when present=NO, anything that isn't [missing]
    // gets coerced to [missing] (the only sensible cell). When present=YES
    // and the LLM returned nothing usable, default to [misaligned] (rewrite
    // suggested) — safer than [aligned] which would suppress the widget on
    // a likely-imperfect summary.
    if (!summaryDetection.present) {
      llmToken = "missing"
    } else if (llmToken === null || llmToken === "missing") {
      // LLM said "missing" but regex found a summary section — disagreement.
      // Log for ongoing visibility, then coerce to [misaligned] so the user
      // sees a "could be stronger" prompt rather than "lacks a summary".
      if (llmToken === "missing") {
        console.log(
          "[positioning] summary detection mismatch — LLM says missing, regex found one:",
          JSON.stringify({
            profileId: profileId || "",
            fingerprintCode: fingerprint_code,
            headerLine: summaryDetection.headerLine,
            bodyLength: (summaryDetection.body || "").length,
            llmWhy: llmWhy.slice(0, 200),
          })
        )
      }
      llmToken = "misaligned"
    }

    // Renderer table: (present, token) → user-facing message + need_summary +
    // whether to keep the LLM's recommended_summary draft.
    const RENDERER_TABLE: Record<
      string,
      { message: string; need: "YES" | "NO"; keepRecommended: boolean }
    > = {
      "true|aligned": {
        message: "Your existing summary is strong. Keep as-is.",
        need: "NO",
        keepRecommended: false,
      },
      "true|misaligned": {
        message:
          "Your summary is present but doesn't anchor on the target role. Rewrite suggested.",
        need: "YES",
        keepRecommended: true,
      },
      "false|missing": {
        message:
          "Add a summary at the top of the resume. Recruiters scan this in 7 seconds.",
        need: "YES",
        keepRecommended: true,
      },
    }
    const tableKey = `${summaryDetection.present}|${llmToken}`
    const tableRow =
      RENDERER_TABLE[tableKey] || RENDERER_TABLE["false|missing"] // defensive

    // Whenever a summary is recommended, a draft is shown. A draft that fails
    // the check loses only the phrases carrying the rejected claims; if
    // nothing usable is left, the first answer's draft is tried, then a plain
    // one built from the resume's degree line.
    const cleanSummary = (draft: unknown): string => {
      if (!isNonEmptyString(draft)) return ""
      // A completed degree is never underway: fixed, not dropped.
      let s = fixDegreeStatus(String(draft).trim(), factProfile.profile)
      if (calledStudent(s, candidateStatus)) s = s.replace(/\bstudent\b/gi, "graduate")
      const issues = summaryClaims(s)
      if (!issues.length) return s
      const cleaned = removeClaimPhrases(s, issues.map((v) => v.claim))
      console.warn("[positioning] summary: removed rejected phrases", {
        claims: issues.map((v) => v.claim),
        before: s,
        after: cleaned,
      })
      return cleaned && !summaryClaims(cleaned).length ? cleaned : ""
    }
    let recommendedSummary: string | null = null
    if (tableRow.keepRecommended) {
      recommendedSummary =
        cleanSummary(summaryRaw?.recommended_summary) ||
        cleanSummary(firstParsed?.summary_statement?.recommended_summary) ||
        fallbackSummary(resumeText, candidateStatus)
    }
    const summary_statement = {
      need_summary: tableRow.need,
      why: tableRow.message,
      recommended_summary: recommendedSummary,
      evidence: asStringArray(summaryRaw?.evidence),
    }

    const resume_bullet_edits = normalizeBulletEdits(parsed?.resume_bullet_edits, resumeText, {
      profileId: profileId || "",
      fingerprintCode: fingerprint_code,
    }).map((e) => ({ ...e, after: fixDegreeStatus(e.after, factProfile.profile) })).filter((e) => {
      const vs = [
        ...rewriteClaims(e.after),
        ...droppedWhyContent(e.before, e.after),
        ...skillsInRole(e.after, e.job_title === "Unknown role" ? "" : e.job_title),
      ]
      if (vs.length) console.warn("[positioning] dropped bullet edit with unsupported claims", { claims: vs, after: e.after })
      return vs.length === 0
    })

    const keyword_analysis = {
      coverage_pct: Math.round(keywordCoverage.coverage * 100),
      missing_high_priority: missingHighPriorityKeywords,
    }

    // No em dashes in anything shown. "before" is the resume's own line.
    const finalResult = noEmDashesDeep({
      student_intro,
      role_angle,
      arrange_resume,
      summary_statement,
      resume_bullet_edits,
      keyword_analysis,
    }, new Set(["before"]))

    const { error: insertErr } = await supabaseAdmin.from("positioning_runs").insert({
      client_profile_id: profileId,
      job_url: null,
      // Direct link to the upstream JobFit run, from the client-supplied
      // jobfit_result. Null-safe: standalone positioning (no jobfit_result)
      // stamps null. Lets GET /api/runs/[id] resolve this-job positioning by
      // jobfit_run_id instead of the dead cross-function fingerprint join.
      jobfit_run_id: jobfitResult?.jobfit_run_id ?? null,
      fingerprint_hash,
      fingerprint_code,
      result_json: finalResult,
      // Who ran it: the client, or the coach acting for them.
      ...createdBy(scope),
    })

    if (insertErr) {
      // ARTIFACT_WRITE_FAILED is a greppable marker, and console.ERROR not warn.
      // Warn is filtered out of most log views by default, which is half of why
      // positioning_runs stopped persisting on prod for two weeks with zero signal.
      //
      // Response behaviour is deliberately UNCHANGED — still 200 with the content.
      // A reader with an unsaved result is better off than one with an error. This
      // is about signal, not behaviour.
      console.error(
        `ARTIFACT_WRITE_FAILED table=positioning_runs profileId=${profileId} reason=${insertErr.message}`,
      )
    }

    // Track successful run — use profileId as session_id for dedup
    // TODO(analytics-phase-2): replace with analytics_events insert per docs/signal-analytics-spec.md
    // Previous behavior: INSERT into jobfit_page_views with the payload below
    console.log('[analytics:deferred]', {
      call_site: 'app/api/positioning/route.ts:500',
      would_have_written: {
        session_id: String(profileId || crypto.randomUUID()),
        page_name: "positioning_run",
        page_path: "/api/positioning",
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

    return withCorsJson(req, { error: "Positioning failed", detail }, status)
  }
}
