// lib/workbook/content.ts
//
// The workbook content file format (docs/workbooks-v1/workbooks-v1/). The app
// renders any file in this shape; there is no per-client code. Everything here
// is pure so the renderer, the routes, the operator script and the tests share
// one definition of what a field key is.

export type Tone = "peach" | "paleblue"

/** A choice, or a named group of choices that renders as an <optgroup>. */
export type SelectOption = string | { group: string; items: string[] }

export type Block =
  /**
   * `case_prompt` marks the case the client reads. The coach's Command Center
   * shows THIS block, with a Copy button, at the top of the section, so the
   * coach's prompt can never drift from the client's. The client ignores it.
   */
  | { type: "text"; body: string; label?: string; size?: "lead"; case_prompt?: boolean; suggested?: boolean }
  | { type: "heading"; text: string }
  /**
   * `suggested` marks suggested material (talking points, an example answer): the
   * client can hide or show it, and the workbook's practice mode hides it, so
   * they can try a question from memory.
   */
  | { type: "list"; style: "bullets" | "numbers" | "quotes"; items: string[]; title?: string; suggested?: boolean }
  | { type: "callout"; tone: Tone; body: string; title?: string; suggested?: boolean }
  /** `collapsible`: the client can fold it away. Practice mode hides every coach note. */
  | { type: "coach_note"; body: string; collapsible?: boolean }
  // Templates write `body`; the interview-prep files write `text`. Both render.
  | { type: "big_quote"; text?: string; body?: string }
  | {
      type: "field"
      key: string
      input: "short" | "long"
      label: string
      number?: number
      prefix?: string
      placeholder?: string
      style?: "hook"
      /**
       * Pre-seeded text the client edits into their own words. Shown in the box
       * until they save anything, and never stored as an answer on their behalf:
       * an untouched starter is not something they wrote, so it does not count
       * as progress and does not reach the summary.
       */
      starter?: string
      /**
       * Not required to finish the section. The spec marks Reflection, the
       * scratch notes and the out-loud timing as nice to have, and a client who
       * did everything asked should not see an incomplete bar.
       */
      optional?: boolean
      /** Show a live word count under the box. */
      word_count?: boolean
      /** Soft guidance beside the count, e.g. "Aim for 150-200 words (60-90 seconds out loud)". */
      word_guide?: string
    }
  | { type: "word_track"; body: string; label?: string }
  | { type: "pick"; key: string; label: string; options: string[]; help?: string; allow_other?: boolean; optional?: boolean }
  /**
   * A dropdown. Radios do not scale: Session 2 picks a trait from fifteen in
   * four groups, and fifteen radio buttons under every story slot is a wall.
   *
   * `options` are literal, and may be grouped: a group renders as an <optgroup>
   * whose header shows in the list and cannot be chosen.
   *
   * `options_from` builds the list from the CLIENT'S OWN ANSWERS instead, by
   * globbing a key pattern (one `*`). Section 8 matches twenty questions to the
   * stories they named in Section 7, and those names do not exist until they
   * type them. Literal `options` win if both are given.
   */
  | {
      type: "select"
      key: string
      label: string
      options?: SelectOption[]
      options_from?: string
      placeholder?: string
      help?: string
      multi?: boolean
      optional?: boolean
    }
  /**
   * One STAR + E story: the trait it proves, where in their life it came from,
   * and the six parts. Its own block rather than eight fields because a story
   * is one thing, and because `copy_from` has to move all of it at once.
   */
  | {
      type: "story"
      key: string
      title?: string
      question?: string
      number?: number
      /** Ask for a name the client will recognise in the Section 8 dropdown. */
      named?: boolean
      /** Also ask what other questions it answers. */
      other_questions?: boolean
      /** Seconds said out loud. Optional by the spec. */
      timed?: boolean
      traits: SelectOption[]
      life_areas: SelectOption[]
      /**
       * Another story block's key. When THIS slot is still untouched, that
       * story's answers show as starter text. Never stored on the client's
       * behalf, so an untouched copy is not progress, exactly as `starter`.
       */
      copy_from?: string
    }
  /**
   * Derived, never stored. Reads the answers already on screen and reports
   * what the client has not covered yet. Owns no field keys.
   */
  | {
      type: "coverage"
      title?: string
      /** Story slot keys to read, e.g. "s2.story*". */
      stories: string
      /** Match answer keys to read, e.g. "s2.match.*". */
      matches: string
      /** Question key -> the trait it tests. */
      question_traits: Record<string, string>
      /** Group name -> the traits in it. */
      trait_groups: SelectOption[]
      /** The full list of life areas, for the "where from" flag. */
      life_areas: SelectOption[]
      /** A story matched this many times or more is leaned on too hard. */
      overused_at?: number
    }
  | { type: "star"; key: string; title: string; question: string; number?: number; skill?: string }
  | { type: "scenario"; key: string; prompt: string; number?: number }
  /**
   * Coach eyes only. Removed whole before content reaches a client, in SQL
   * (wb_strip_coach_only) and in stripCoachOnly, whatever it carries. `body`
   * is free text; `guide` is the structured Coach Command Center. Either or both.
   */
  | { type: "coach_only"; body?: string; title?: string; guide?: CoachGuide }
  /**
   * A read-only table. Without `columns` it is a list of terms: no header row,
   * and the first cell of each row reads as the word being defined.
   */
  | { type: "table"; title?: string; columns?: string[]; rows: string[][] }
  /**
   * A table the client fills in, one short answer per cell, rows numbered from
   * 1. Each cell is its own answer, keyed `<key>.<row>.<column key>`. `guide`
   * is a read-only first row saying what goes in each column.
   *
   * Every cell is optional: sixty cells counted toward the progress bar would
   * outweigh every other question in the workbook.
   */
  | { type: "grid"; key: string; title?: string; columns: { key: string; label: string }[]; rows: number; guide?: string[] }
  /**
   * A video the client must watch. Embedded when the host allows it, always with
   * a plain link out. The key stores "1" once they tick that they watched it.
   */
  | { type: "video"; key: string; title: string; url: string; length?: string; source?: string; body?: string }
  /** An outside resource, read-only. `kind` says what clicking it opens. */
  /** `practice` is a SIGNAL practice round the workbook leads to: a /dashboard/ path, opened in place. */
  | { type: "link"; title: string; url: string; kind: "video" | "article" | "tool" | "practice"; body?: string; optional?: boolean }
  /**
   * A knowledge check. The client chooses, presses Check, and the answer is
   * saved and locked, so what the coach sees is their first attempt. Wrong
   * answers are explained, never repeated: they move on either way.
   */
  | {
      type: "quiz"; key: string; question: string; options: string[]; correct: string[]
      multi?: boolean; explanation: string; skill?: string; number?: number
    }
  /** A math question with one right number. Saved and locked on Check, as quiz. */
  | {
      type: "numeric"; key: string; question: string; answer: number; explanation: string
      /** Plus or minus. Default: 1% of the answer. */
      tolerance?: number
      /** Accept the answer with either sign ("fell 25%" typed as -25). */
      either_sign?: boolean
      prefix?: string; suffix?: string; hint?: string; skill?: string; number?: number
    }
  /**
   * Sort each item into a category. One answer per item, keyed `<key>.<n>`
   * from 1, plus `<key>.checked` once they press Check. The sample sorting is
   * a suggestion, not a verdict: several groupings can be reasonable.
   */
  | {
      type: "sort"; key: string; title?: string; prompt?: string; categories: string[]
      items: { text: string; category: string }[]; explanation?: string; skill?: string
    }
  /**
   * A checklist the client ticks. Each item is its own answer, keyed
   * `<key>.<n>` from 1, "1" when ticked. Never counted as progress: it is a
   * day-of list, not work owed.
   */
  | { type: "checklist"; key: string; title?: string; items: string[] }
  /** An example answer, locked until every key in `after` has an answer. */
  | { type: "reveal"; title: string; body: string; after: string[]; button?: string }
  /**
   * A timed speaking drill: think time, then say the answer out loud against a
   * clock, then write it down. Submitting locks what they wrote (the coach sees
   * the first attempt, not a version edited after reading the model), shows
   * the model answer, and asks the self-check.
   *
   * Keys: `<key>` the written answer, `<key>.secs` seconds spoken (recorded by
   * the timer, optional), and `<key>.check` the self-check choice when there is
   * one.
   */
  | {
      type: "drill"; key: string; question: string
      prep_seconds: number; speak_seconds: number
      /** What to write: "Your one-sentence headline". */
      write_label: string
      input?: "short" | "long"
      model: string
      model_title?: string
      check?: { question: string; options: string[] }
      title?: string; number?: number; skill?: string
    }

/**
 * The structured coach guide for a live case: how to open, answers to likely
 * clarifying questions, the Teams messages (what to send, kept apart from the
 * private working beneath it), a hint ladder, what to watch for, and an
 * evaluation rubric the coach's ratings are saved against. All optional.
 */
export type CoachGuide = {
  agenda?: string[]
  opening?: string[]
  clarify?: { ask?: string; answer: string }[]
  /** `send` is the only text the Copy button copies; `private` is never copied. */
  messages?: { label: string; title?: string; send?: string; private?: string }[]
  hints?: string[]
  hint_note?: string
  checklist?: string[]
  checklist_title?: string
  checklist_note?: string
  rubric?: CoachRubric
  notes?: string[]
  /**
   * The facilitation script: the primary coach experience when present. Each
   * step says what to ask, what a strong answer includes, which Teams message
   * to send and when, the worked calculations (essential first, stretch
   * optional), follow-ups, hints, and when to advance. A message a step sends
   * is shown inside that step and not repeated elsewhere.
   */
  steps?: CoachStep[]
}

/** One worked calculation: what it is, the setup, the answer, what it means. */
export type CoachCalc = { label: string; work: string; answer: string; meaning?: string }

export type CoachStep = {
  title: string
  minutes?: string
  /** The exact questions to ask, in order. */
  ask: string[]
  /** What a strong answer includes. */
  strong?: string[]
  /** How to answer the student's likely clarifying questions. */
  answers?: { ask?: string; answer: string }[]
  /** What to do if the student is off track. */
  teach?: string
  /** Must be true before moving on (a checkpoint). */
  checkpoint?: string
  /** The Teams message this step sends: its label in `messages`, what triggers it, and a rescue prompt if it never comes. */
  send?: { message: string; when: string; rescue?: string }
  essential?: CoachCalc[]
  stretch?: CoachCalc[]
  interpretation?: string
  errors?: string[]
  follow_ups?: { ask: string; answer?: string }[]
  hints?: string[]
  /** Neutral prompts for a stalled student in an independent case. */
  rescue?: string[]
  advance?: string
  /** Rubric item keys (or plain labels) this step evidences. */
  assess?: string[]
}

/** Item and scale keys are what is saved, so they must stay stable once used. */
export type CoachRubric = {
  items: { key: string; label: string }[]
  /** Default: Independent / Prompted / Not demonstrated. */
  scale?: { key: string; label: string }[]
  note?: string
}

export const DEFAULT_RUBRIC_SCALE: { key: string; label: string }[] = [
  { key: "independent", label: "Independent" },
  { key: "prompted", label: "Prompted" },
  { key: "not_demonstrated", label: "Not demonstrated" },
]

/** A saved evaluation: one rating (a scale key) and an optional note per rubric item, plus an overall note. */
export type Evaluation = {
  section_id: string
  ratings: Record<string, { rating: string | null; note?: string }>
  note: string | null
  updated_at?: string
}

/** in_session: worked through with the coach. homework: done alone afterwards. */
export type SectionMode = "in_session" | "homework"

export type Section = {
  id: string; number: number; title: string; mode?: SectionMode; blocks: Block[]
  /** A heading the nav groups sections under, e.g. "Friday". */
  day?: string
  /** How long it takes, as the client reads it: "About 20 minutes". */
  minutes?: string
}

export type SummaryBlock =
  | { type: "interview_details" }
  | { type: "hook"; field: string; prefix: string; note?: string }
  | { type: "tmay"; present: string; past: string; future: string; close?: string; note?: string }
  | { type: "story_map"; title: string; stars: string[]; note?: string }
  /**
   * Every story the client built, by name, trait and life area.
   *
   * Globbed rather than listed, because the slots are only worth showing when
   * they hold something: a client who built five stories should see five rows,
   * not five rows and three blanks.
   */
  | { type: "story_list"; title: string; stories: string; note?: string }
  /** The same panel as the in-workbook coverage block, on the summary page. */
  | ({ type: "coverage"; title?: string } & CoverageConfig)
  | { type: "quick_answers"; items: ({ label: string; field: string } | { label: string; static: string })[] }
  | { type: "questions"; first: string; fields: string[]; note?: string }
  | { type: "checklist"; items: string[] }
  /**
   * Each question with the client's answers under it, and nothing else: the
   * page to print or keep open on the day. A question with several fields
   * (situation / what I did / ...) labels each one.
   */
  | { type: "answers"; title?: string; items: { question: string; fields: { label?: string; field: string }[] }[] }
  | { type: "signoff"; text: string; from?: string }

export type Interview = {
  company: string | null
  role: string | null
  date: string | null
  time: string | null
  interviewer_name: string | null
  interviewer_title: string | null
  location: string | null
}

export type WorkbookContent = {
  schema_version: 1
  slug: string
  /** Session templates: the same content for every client, with placeholders. */
  template?: boolean
  template_id?: string
  /**
   * Which session this is, stated rather than parsed. The homework webhook
   * reports it to GoHighLevel, and it used to be read out of template_id with a
   * regex that fell back to 1, so a workbook with no template_id announced
   * itself as Session 1. A template says which session it is, in one place.
   */
  session?: number
  /**
   * "networking": made by the client from the Networking page, one per contact.
   * Not a session, so no session number, and sent to the lead coach at send time.
   */
  kind?: "networking"
  title?: string
  client: { first_name: string; full_name: string }
  /** null on a session workbook: it is not about one interview. */
  interview: Interview | null
  coach: { first_name: string }
  sections: Section[]
  /**
   * `link_label` replaces "Read This 1 Hour Before" on the header button.
   * `print` adds a "Print or save as PDF" button and a clean print layout.
   */
  summary: { title: string; eyebrow: string; blocks: SummaryBlock[]; link_label?: string; print?: boolean }
  /** Offer a practice mode that hides all suggested material and coach note. */
  practice_mode?: boolean
  /** What a section is called in its header: "Section" unless this says "Module". */
  section_word?: string
  /** Shown at the end of the last section once every section is done. */
  completion?: { title: string; body: string }
  /**
   * For the coach's Results view: which of the client's answers are their
   * confidence rating, what confuses them, and what they want to practice.
   */
  results?: { confidence?: string; confusing?: string[]; practice?: string[] }
}

/** A pick answer. Text fields store a plain string. */
export type PickValue = { choice: string | null; other: string }
/** string: text and single selects. string[]: a multi-select. */
export type AnswerValue = string | string[] | PickValue

export const STAR_PARTS = [
  { part: "story", label: "The story I'm using" },
  { part: "s", label: "Situation" },
  { part: "t", label: "Task" },
  { part: "a", label: "Action" },
  { part: "r", label: "Result" },
  { part: "reflection", label: "That experience taught me..." },
  { part: "time", label: "My time" },
] as const

export const SCENARIO_PARTS = [
  { part: "calm", label: "Stay calm" },
  { part: "fix", label: "Fix it now" },
  { part: "communicate", label: "Communicate" },
  { part: "prevent", label: "Prevent it next time" },
  { part: "before", label: "Has this happened to me before?" },
] as const

/** Answers the summary checklist writes. Reserved: never counted as progress. */
export const CHECKLIST_PREFIX = "summary.check."
/** Placeholders a template carries, filled from the client and coach records. */
export const TEMPLATE_KEYS = ["first_name", "full_name", "coach_first_name"] as const
export type TemplateValues = Record<(typeof TEMPLATE_KEYS)[number], string>
/** A networking workbook also carries its contact. Empty string when unknown. */
export const CONTACT_TEMPLATE_KEYS = ["contact_full_name", "contact_first_name", "contact_title", "contact_company"] as const
export type ContactTemplateValues = Record<(typeof CONTACT_TEMPLATE_KEYS)[number], string>
export const GENERAL_SECTION_ID = "_general"

/**
 * STAR + E, which is Session 2's shape and deliberately not STAR_PARTS.
 *
 * E is the relatable moment and is the whole point of the session, so it is a
 * required part rather than a bolt-on. `reflection` is optional by the spec.
 */
export const STORY_PARTS = [
  { part: "s", label: "S: Situation", optional: false },
  { part: "t", label: "T: Task", optional: false },
  { part: "a", label: "A: Action", optional: false },
  { part: "r", label: "R: Result", optional: false },
  { part: "e", label: "E: The relatable moment", optional: false },
  { part: "reflection", label: "Reflection (optional)", optional: true },
] as const

/** Every key a story slot owns, in render order. */
export function storyKeys(b: Extract<Block, { type: "story" }>): string[] {
  const keys: string[] = []
  if (b.named) keys.push(`${b.key}.name`)
  keys.push(`${b.key}.trait`, `${b.key}.life_area`)
  for (const p of STORY_PARTS) keys.push(`${b.key}.${p.part}`)
  if (b.other_questions) keys.push(`${b.key}.other_questions`)
  if (b.timed) keys.push(`${b.key}.seconds`)
  return keys
}

/** The cell keys of a grid, row by row. */
export function gridKeys(b: Extract<Block, { type: "grid" }>): string[] {
  const out: string[] = []
  for (let r = 1; r <= b.rows; r++) for (const c of b.columns) out.push(`${b.key}.${r}.${c.key}`)
  return out
}

/** The item keys of a sort, then its checked key. */
export function sortKeys(b: Extract<Block, { type: "sort" }>): string[] {
  return [...b.items.map((_, i) => `${b.key}.${i + 1}`), `${b.key}.checked`]
}

/** A drill's keys: the written answer, the seconds spoken, the self-check. */
export function checklistKeys(b: Extract<Block, { type: "checklist" }>): string[] {
  return b.items.map((_, i) => `${b.key}.${i + 1}`)
}

/** Words in an answer, for the word count under a field. */
export function wordCount(v: unknown): number {
  const t = typeof v === "string" ? v.trim() : ""
  return t ? t.split(/\s+/).length : 0
}

export function drillKeys(b: Extract<Block, { type: "drill" }>): string[] {
  return [b.key, `${b.key}.secs`, ...(b.check ? [`${b.key}.check`] : [])]
}

/** The field keys one block owns, in render order. */
export function blockFieldKeys(b: Block): string[] {
  switch (b.type) {
    case "drill":
      return drillKeys(b)
    case "grid":
      return gridKeys(b)
    case "sort":
      return sortKeys(b)
    case "checklist":
      return checklistKeys(b)
    case "field":
    case "pick":
    case "select":
    case "video":
    case "quiz":
    case "numeric":
      return [b.key]
    case "star":
      return STAR_PARTS.map((p) => `${b.key}.${p.part}`)
    case "scenario":
      return SCENARIO_PARTS.map((p) => `${b.key}.${p.part}`)
    case "story":
      return storyKeys(b)
    default:
      return []
  }
}

/**
 * The keys that do NOT have to be filled for a section to read as done.
 *
 * Kept separate from blockFieldKeys so an optional answer is still a real
 * answer everywhere else: it saves, it reaches the summary, it is just not
 * counted against the client.
 */
export function blockOptionalKeys(b: Block): string[] {
  switch (b.type) {
    case "field":
    case "pick":
    case "select":
      return b.optional ? [b.key] : []
    case "grid":
      return gridKeys(b)
    case "checklist":
      return checklistKeys(b)
    // Pressing Check is not an answer; sorting every item is.
    case "sort":
      return [`${b.key}.checked`]
    // The timer is there to help; skipping it is allowed.
    case "drill":
      return [`${b.key}.secs`]
    case "story": {
      const out = STORY_PARTS.filter((p) => p.optional).map((p) => `${b.key}.${p.part}`)
      // Saying it out loud is homework the coach times in session, not a
      // written answer the client owes.
      if (b.timed) out.push(`${b.key}.seconds`)
      return out
    }
    default:
      return []
  }
}

export function sectionOptionalKeys(s: Section): string[] {
  return s.blocks.flatMap(blockOptionalKeys)
}

export function sectionFieldKeys(s: Section): string[] {
  return s.blocks.flatMap(blockFieldKeys)
}

export function allFieldKeys(c: Pick<WorkbookContent, "sections">): string[] {
  return c.sections.flatMap(sectionFieldKeys)
}

/** The section a field key lives in, or null for keys the content does not own. */
export function sectionOfField(c: Pick<WorkbookContent, "sections">, key: string): string | null {
  for (const s of c.sections) if (sectionFieldKeys(s).includes(key)) return s.id
  return null
}

/** The client's own case-prompt blocks in a section, for the Coach Command Center. */
export function casePromptBlocks(s: Pick<Section, "blocks">): Extract<Block, { type: "text" }>[] {
  return s.blocks.filter((b): b is Extract<Block, { type: "text" }> => b.type === "text" && b.case_prompt === true)
}

/** The rubric a section's coach guide defines, if any, with its scale filled in. */
export function sectionRubric(s: Pick<Section, "blocks">): (CoachRubric & { scale: { key: string; label: string }[] }) | null {
  for (const b of s.blocks) {
    if (b.type === "coach_only" && b.guide?.rubric) return { ...b.guide.rubric, scale: b.guide.rubric.scale ?? DEFAULT_RUBRIC_SCALE }
  }
  return null
}

/** Checks an evaluation the coach is saving against the rubric in the content. */
export function evaluationError(c: Pick<WorkbookContent, "sections">, raw: unknown): string | null {
  const e = raw as any
  if (!e || typeof e !== "object") return "Evaluation must be an object"
  const s = c.sections.find((x) => x.id === e.section_id)
  if (!s) return "Unknown section"
  const r = sectionRubric(s)
  if (!r) return "This section has no rubric"
  if (!e.ratings || typeof e.ratings !== "object" || Array.isArray(e.ratings)) return "ratings must be an object"
  const items = new Set(r.items.map((i) => i.key)), scale = new Set(r.scale.map((x) => x.key))
  for (const [k, v] of Object.entries(e.ratings as Record<string, any>)) {
    if (!items.has(k)) return `Unknown rubric item "${k}"`
    if (!v || typeof v !== "object") return `Rating for "${k}" must be an object`
    if (v.rating != null && !scale.has(v.rating)) return `"${v.rating}" is not on the scale`
    if (v.note != null && (typeof v.note !== "string" || v.note.length > 5000)) return `Note for "${k}" must be text under 5,000 characters`
  }
  if (e.note != null && (typeof e.note !== "string" || e.note.length > 20000)) return "note must be text under 20,000 characters"
  return null
}

/** Mirrors wb_strip_coach_only() in the migration. */
export function stripCoachOnly<T extends Pick<WorkbookContent, "sections">>(c: T): T {
  return {
    ...c,
    sections: c.sections.map((s) => ({ ...s, blocks: s.blocks.filter((b) => b.type !== "coach_only") })),
  }
}

/** Grouped or flat options, flattened to the choosable values. */
export function selectValues(options: SelectOption[] | undefined): string[] {
  if (!options) return []
  return options.flatMap((o) => (typeof o === "string" ? [o] : o.items))
}

/**
 * Resolve `options_from` against the answers: one `*` globbed, in key order.
 *
 * Section 8's dropdowns are the client's own story names, so the list only
 * exists once they have typed some. Blank slots drop out rather than showing
 * as empty rows.
 */
export function optionsFromAnswers(pattern: string, answers: Record<string, unknown>): string[] {
  const i = pattern.indexOf("*")
  if (i < 0) return []
  const head = pattern.slice(0, i)
  const tail = pattern.slice(i + 1)
  const hits: { k: string; v: string }[] = []
  for (const [k, raw] of Object.entries(answers)) {
    if (!k.startsWith(head) || !k.endsWith(tail)) continue
    const v = answerText(raw)
    if (v) hits.push({ k, v })
  }
  hits.sort((a, b) => a.k.localeCompare(b.k, undefined, { numeric: true }))
  const seen = new Set<string>()
  return hits.map((h) => h.v).filter((v) => (seen.has(v) ? false : (seen.add(v), true)))
}

/** What a coverage panel needs, wherever it is rendered. */
export type CoverageConfig = {
  stories: string
  matches: string
  question_traits: Record<string, string>
  trait_groups: SelectOption[]
  life_areas: SelectOption[]
  overused_at?: number
}

/** The slot keys behind a glob like "s2.story*", in numeric order. */
export function globSlots(pattern: string, answers: Record<string, unknown>): string[] {
  const i = pattern.indexOf("*")
  if (i < 0) return []
  const head = pattern.slice(0, i)
  const out = new Set<string>()
  for (const k of Object.keys(answers)) {
    if (!k.startsWith(head)) continue
    const slot = k.slice(head.length).split(".")[0]
    if (slot) out.add(head + slot)
  }
  return [...out].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
}

/**
 * What the client has not covered yet.
 *
 * PURE, and shared by the in-workbook panel and the summary page, so the two
 * can never disagree about what is missing. Returns only the rows that have
 * something in them: a heading with nothing under it reads as a problem.
 */
export function computeCoverage(
  cfg: CoverageConfig,
  answers: Record<string, unknown>,
): { label: string; items: string[] }[] {
  const stories = globSlots(cfg.stories, answers)
    .map((k) => ({
      name: answerText(answers[`${k}.name`]),
      trait: answerText(answers[`${k}.trait`]),
      area: answerText(answers[`${k}.life_area`]),
      written: STORY_PARTS.some((p) => answerText(answers[`${k}.${p.part}`])),
    }))
    .filter((x) => x.name || x.trait || x.written)

  const mHead = cfg.matches.slice(0, cfg.matches.indexOf("*"))
  const qKeys = Object.keys(cfg.question_traits)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))

  const unanswered = qKeys
    .filter((q) => !answerText(answers[`${mHead}${q}.story`]))
    .map((q) => `${q} (${cfg.question_traits[q]})`)

  const used = new Map<string, number>()
  for (const q of qKeys) {
    const picked = answerText(answers[`${mHead}${q}.story`])
    if (picked) used.set(picked, (used.get(picked) ?? 0) + 1)
  }
  const cap = cfg.overused_at ?? 4
  const overused = [...used.entries()]
    .filter(([, n]) => n >= cap)
    .map(([name, n]) => `${name} (${n} questions)`)

  const chosen = new Set(stories.map((x) => x.trait).filter(Boolean))
  const missingTraits: string[] = []
  const missingGroups: string[] = []
  for (const g of cfg.trait_groups) {
    if (typeof g === "string") {
      if (!chosen.has(g)) missingTraits.push(g)
      continue
    }
    if (!g.items.some((t) => chosen.has(t))) missingGroups.push(g.group)
    for (const t of g.items) if (!chosen.has(t)) missingTraits.push(t)
  }

  // Only once ONE area is carrying more than half. Before that, a short list
  // is just a short list, and nagging about it this early is noise.
  const areaCount = new Map<string, number>()
  for (const x of stories) if (x.area) areaCount.set(x.area, (areaCount.get(x.area) ?? 0) + 1)
  const told = [...areaCount.values()].reduce((a, n) => a + n, 0)
  const lopsided = told > 0 && [...areaCount.values()].some((n) => n * 2 > told)
  const missingAreas = lopsided ? selectValues(cfg.life_areas).filter((a) => !areaCount.has(a)) : []

  return [
    { label: "Questions with no story yet", items: unanswered },
    { label: "Stories you are leaning on too hard", items: overused },
    { label: "Traits with no story", items: missingTraits },
    { label: "Groups with no story", items: missingGroups },
    { label: "Parts of your life with no story", items: missingAreas },
  ].filter((r) => r.items.length > 0)
}

/** The text of a big_quote, whichever field the file uses. */
export function quoteText(b: Extract<Block, { type: "big_quote" }>): string {
  return (b.text ?? b.body ?? "").trim()
}

/** The last section the client finishes alone: where "Mark homework complete" goes. */
export function lastHomeworkSectionId(c: Pick<WorkbookContent, "sections">): string | null {
  const homework = c.sections.filter((s) => s.mode === "homework")
  return homework.length ? homework[homework.length - 1].id : null
}

/**
 * Fill a template's placeholders from the records. Every string is substituted,
 * so labels, prefixes and the summary title are all covered.
 */
export function applyTemplate<T>(content: T, values: TemplateValues & Partial<ContactTemplateValues>): T {
  const vals: Record<string, string | undefined> = values
  // Only keys that were passed are swapped, so a session template filled
  // without contact values still reports a stray {contact_*} as unresolved.
  const swap = (text: string) =>
    text.replace(/\{([a-z_]+)\}/g, (m, k: string) => (Object.hasOwn(vals, k) ? vals[k] ?? m : m))
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return swap(v)
    if (Array.isArray(v)) return v.map(walk)
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]))
    return v
  }
  return walk(content) as T
}

/** Placeholders left behind after substitution, e.g. a typo like {frist_name}. */
export function unresolvedPlaceholders(content: unknown): string[] {
  const found = new Set<string>()
  const walk = (v: unknown) => {
    if (typeof v === "string") for (const m of v.matchAll(/\{[a-z_]+\}/g)) found.add(m[0])
    else if (Array.isArray(v)) v.forEach(walk)
    else if (v && typeof v === "object") Object.values(v).forEach(walk)
  }
  walk(content)
  return [...found]
}

/** What the box shows: their answer once saved, otherwise the starter text. */
export function displayValue(v: unknown, starter?: string): string {
  if (v === undefined && starter) return starter
  return typeof v === "string" ? v : ""
}

export function isFilled(v: unknown): boolean {
  if (typeof v === "string") return v.trim().length > 0
  // A multi-select stores an array. Empty is unanswered.
  if (Array.isArray(v)) return v.some((x) => typeof x === "string" && x.trim().length > 0)
  if (v && typeof v === "object") {
    const p = v as PickValue
    return !!(p.choice && p.choice.trim()) || !!(p.other && p.other.trim())
  }
  return false
}

/** The text a summary or coach view shows for an answer. */
export function answerText(v: unknown): string {
  if (typeof v === "string") return v.trim()
  if (Array.isArray(v)) return v.filter((x) => typeof x === "string" && x.trim()).join(", ")
  if (v && typeof v === "object") {
    const p = v as PickValue
    const other = (p.other ?? "").trim()
    const choice = (p.choice ?? "").trim()
    if (choice === "__other__") return other
    return other && choice ? `${choice} ${other}` : choice || other
  }
  return ""
}

export type Progress = { filled: number; total: number; sectionsDone: Set<string> }

export function progress(c: Pick<WorkbookContent, "sections">, answers: Record<string, unknown>): Progress {
  let filled = 0
  let total = 0
  const sectionsDone = new Set<string>()
  for (const s of c.sections) {
    // OPTIONAL KEYS ARE OUT OF THE DENOMINATOR, and out of the numerator with
    // them. Counting a filled optional answer while not requiring it would push
    // a section past 100%, and counting it in `total` means a client who did
    // everything the spec asks still sees an unfinished bar. Section 7 alone
    // carries eight optional Reflections and eight timings.
    const optional = new Set(sectionOptionalKeys(s))
    const keys = sectionFieldKeys(s).filter((k) => !optional.has(k))
    const done = keys.filter((k) => isFilled(answers[k])).length
    filled += done
    total += keys.length
    if (keys.length > 0 && done === keys.length) sectionsDone.add(s.id)
  }
  return { filled, total, sectionsDone }
}

/** Is this a key the client may write? Content-owned keys plus summary checks. */
export function isWritableKey(c: WorkbookContent, key: string): boolean {
  if (key.startsWith(CHECKLIST_PREFIX)) {
    const n = Number(key.slice(CHECKLIST_PREFIX.length))
    const list = c.summary.blocks.find((b) => b.type === "checklist") as { items: string[] } | undefined
    return Number.isInteger(n) && n >= 0 && !!list && n < list.items.length
  }
  return allFieldKeys(c).includes(key)
}

/** Answer values accepted from a client: a string, or a pick shape for pick fields. */
export function validateAnswerValue(c: WorkbookContent, key: string, value: unknown): string | null {
  if (key.startsWith(CHECKLIST_PREFIX)) return value === "1" || value === "" ? null : "Checklist value must be \"1\" or \"\""
  const practice = practiceValueError(c, key, value)
  if (practice !== undefined) return practice
  for (const b of c.sections.flatMap((s) => s.blocks)) {
    if (b.type === "checklist" && checklistKeys(b).includes(key)) return value === "1" || value === "" ? null : "Checklist value must be \"1\" or \"\""
  }
  const pick =c.sections.flatMap((s) => s.blocks).find((b) => b.type === "pick" && b.key === key) as
    | Extract<Block, { type: "pick" }>
    | undefined
  if (pick) {
    if (!value || typeof value !== "object") return "Pick value must be {choice, other}"
    const v = value as PickValue
    if (v.choice !== null && typeof v.choice !== "string") return "choice must be a string or null"
    if (typeof v.other !== "string") return "other must be a string"
    if (v.choice && v.choice !== "__other__" && !pick.options.includes(v.choice)) return "choice is not one of the options"
    if (v.choice === "__other__" && !pick.allow_other) return "this pick has no other option"
    return v.other.length > 20000 ? "Answer is too long" : null
  }
  const all = c.sections.flatMap((s) => s.blocks)
  const sel = all.find((b) => b.type === "select" && b.key === key) as
    | Extract<Block, { type: "select" }>
    | undefined

  // A story block SYNTHESISES its trait and life-area dropdowns, so they are
  // not `select` blocks and would otherwise accept any string from the API.
  // The client can only pick from the list; nothing else should be able to.
  if (!sel) {
    const story = all.find(
      (b) => b.type === "story" && (key === `${b.key}.trait` || key === `${b.key}.life_area`),
    ) as Extract<Block, { type: "story" }> | undefined
    if (story) {
      if (typeof value !== "string") return "Answer must be text"
      if (!value) return null
      const allowed = selectValues(key.endsWith(".trait") ? story.traits : story.life_areas)
      return allowed.includes(value) ? null : "Answer is not one of the options"
    }
  }

  if (sel?.multi) {
    if (!Array.isArray(value)) return "A multi-select answer must be a list"
    if (!value.every((v) => typeof v === "string")) return "Every choice must be text"
    if (value.join("").length > 20000) return "Answer is too long"
    // options_from is checked against the client's OWN answers, which change as
    // they type, so the closed list is only enforced for literal options.
    const allowed = selectValues(sel.options)
    if (allowed.length && !value.every((v) => allowed.includes(v))) return "A choice is not one of the options"
    return null
  }
  if (typeof value !== "string") return "Answer must be text"
  if (sel && !sel.multi && value) {
    const allowed = selectValues(sel.options)
    if (allowed.length && !allowed.includes(value)) return "Answer is not one of the options"
  }
  return value.length > 20000 ? "Answer is too long" : null
}

/**
 * Answer checks for the practice blocks (video, quiz, numeric, sort).
 * undefined: the key belongs to none of them, so the usual checks apply.
 */
function practiceValueError(c: WorkbookContent, key: string, value: unknown): string | null | undefined {
  for (const b of c.sections.flatMap((s) => s.blocks)) {
    if (b.type === "video" && b.key === key) return value === "1" || value === "" ? null : "Video value must be \"1\" or \"\""
    if (b.type === "quiz" && b.key === key) {
      const chosen = b.multi ? value : typeof value === "string" ? [value] : null
      if (!Array.isArray(chosen) || !chosen.every((v) => typeof v === "string")) {
        return b.multi ? "A select-all answer must be a list" : "Answer must be text"
      }
      return chosen.every((v) => b.options.includes(v)) ? null : "A choice is not one of the options"
    }
    if (b.type === "numeric" && b.key === key) {
      if (typeof value !== "string") return "Answer must be text"
      return value.length > 100 ? "Answer is too long" : null
    }
    if (b.type === "drill") {
      if (key === `${b.key}.secs`) return value === "" || (typeof value === "string" && /^\d{1,4}$/.test(value)) ? null : "Seconds must be a whole number"
      if (b.check && key === `${b.key}.check`) {
        if (typeof value !== "string") return "Answer must be text"
        return !value || b.check.options.includes(value) ? null : "Answer is not one of the options"
      }
    }
    if (b.type === "sort") {
      if (key === `${b.key}.checked`) return value === "1" || value === "" ? null : "Checked value must be \"1\" or \"\""
      if (sortKeys(b).includes(key)) {
        if (typeof value !== "string") return "Answer must be text"
        return !value || b.categories.includes(value) ? null : "Answer is not one of the categories"
      }
    }
  }
  return undefined
}

/**
 * A typed number, read the way people write money and percentages: "$2,000",
 * "33.3%", "12M", "1.5 million", "250k". null when it is not a number.
 */
export function parseNumber(raw: string): number | null {
  const s = raw.trim().toLowerCase().replace(/[$,\s%]/g, "").replace(/(dollars|percent|years?|yrs?)$/, "")
  const m = s.match(/^(-?\d*\.?\d+)(k|thousand|m|mm|mil|million|b|bn|billion)?$/)
  if (!m) return null
  const scale = { k: 1e3, thousand: 1e3, m: 1e6, mm: 1e6, mil: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9 } as Record<string, number>
  return Number(m[1]) * (m[2] ? scale[m[2]] : 1)
}

export type Grade = "correct" | "wrong" | null

/** Right or wrong for a quiz or numeric answer; null while unanswered. */
export function gradeAnswer(b: Block, v: unknown): Grade {
  if (b.type === "quiz") {
    const chosen = Array.isArray(v) ? v : typeof v === "string" && v ? [v] : []
    if (!chosen.length) return null
    const same = chosen.length === b.correct.length && b.correct.every((x) => chosen.includes(x))
    return same ? "correct" : "wrong"
  }
  if (b.type === "numeric") {
    if (typeof v !== "string" || !v.trim()) return null
    const n = parseNumber(v)
    if (n === null) return "wrong"
    const tol = b.tolerance ?? Math.abs(b.answer) * 0.01
    const hit = (x: number) => Math.abs(x - b.answer) <= tol + 1e-9
    return hit(n) || (!!b.either_sign && hit(-n)) ? "correct" : "wrong"
  }
  return null
}

/** How many items of a sort match the sample, once every item is sorted. */
export function sortMatches(b: Extract<Block, { type: "sort" }>, answers: Record<string, unknown>): { matched: number; total: number; done: boolean } {
  const picks = b.items.map((_, i) => answers[`${b.key}.${i + 1}`])
  return {
    matched: b.items.filter((it, i) => picks[i] === it.category).length,
    total: b.items.length,
    done: picks.every((p) => typeof p === "string" && p.length > 0),
  }
}

/** One graded question, for the coach's Results view. */
export type GradedItem = {
  sectionId: string; sectionTitle: string; kind: "quiz" | "numeric"
  question: string; skill: string | null; answer: string; expected: string; grade: Grade
}

export function gradedItems(c: Pick<WorkbookContent, "sections">, answers: Record<string, unknown>): GradedItem[] {
  const out: GradedItem[] = []
  for (const s of c.sections) {
    for (const b of s.blocks) {
      if (b.type !== "quiz" && b.type !== "numeric") continue
      out.push({
        sectionId: s.id, sectionTitle: s.title, kind: b.type, question: b.question, skill: b.skill ?? null,
        answer: answerText(answers[b.key]),
        expected: b.type === "quiz" ? b.correct.join(", ") : `${b.prefix ?? ""}${b.answer.toLocaleString("en-US")}${b.suffix ? ` ${b.suffix}` : ""}`,
        grade: gradeAnswer(b, answers[b.key]),
      })
    }
  }
  return out
}

/** Does this content have anything the Results view reports on? */
export function hasPracticeResults(c: Pick<WorkbookContent, "sections">): boolean {
  return c.sections.some((s) => s.blocks.some((b) => ["quiz", "numeric", "sort", "video"].includes(b.type) || (b.type === "coach_only" && !!b.guide?.rubric)))
}

/** Sections grouped by `day`, in order. Sections with no day group under "". */
export function sectionDays(c: Pick<WorkbookContent, "sections">): { day: string; sections: Section[] }[] {
  const out: { day: string; sections: Section[] }[] = []
  for (const s of c.sections) {
    const d = s.day ?? ""
    const last = out[out.length - 1]
    if (last && last.day === d) last.sections.push(s)
    else out.push({ day: d, sections: [s] })
  }
  return out
}

/** A comment or question anchor: a real section (or the general box) and, if given, a field in it. */
export function anchorError(c: Pick<WorkbookContent, "sections">, sectionId: unknown, fieldKey: unknown): string | null {
  if (typeof sectionId !== "string" || !sectionId) return "section_id is required"
  if (sectionId === GENERAL_SECTION_ID) return fieldKey == null ? null : "The general box has no field"
  const s = c.sections.find((x) => x.id === sectionId)
  if (!s) return "Unknown section"
  if (fieldKey == null) return null
  if (typeof fieldKey !== "string" || !sectionFieldKeys(s).includes(fieldKey)) return "Unknown field for this section"
  return null
}

// ---------------------------------------------------------------------------
// Validation, for the operator script: a content file with a wrong shape must
// fail at creation, not render half a workbook to a client.
// ---------------------------------------------------------------------------

/** Options are strings, or {group, items[]} for an <optgroup>. */
function okOptions(v: unknown): boolean {
  if (!Array.isArray(v)) return false
  return v.every((o) =>
    typeof o === "string"
      ? o.trim().length > 0
      : !!o && typeof o === "object" &&
        typeof (o as any).group === "string" && (o as any).group.trim().length > 0 &&
        Array.isArray((o as any).items) && (o as any).items.length > 0 &&
        (o as any).items.every((i: unknown) => typeof i === "string" && i.trim().length > 0),
  )
}

const BLOCK_TYPES = new Set([
  "text", "heading", "list", "callout", "coach_note", "big_quote", "field",
  "word_track", "pick", "star", "scenario", "coach_only",
  "select", "story", "coverage", "table", "grid",
  "video", "link", "quiz", "numeric", "sort", "reveal", "drill", "checklist",
])
const SUMMARY_TYPES = new Set([
  "interview_details", "hook", "tmay", "story_map", "quick_answers", "questions", "checklist", "signoff",
  "story_list", "coverage", "answers",
])

function guideErrors(g: any): string[] {
  const out: string[] = []
  const str = (v: unknown) => typeof v === "string" && v.trim().length > 0
  const strs = (v: unknown) => Array.isArray(v) && v.every(str)
  if (typeof g !== "object" || Array.isArray(g)) return ["must be an object"]
  for (const k of ["agenda", "opening", "hints", "checklist", "notes"]) if (g[k] != null && !strs(g[k])) out.push(`${k} must be a list of text`)
  for (const k of ["hint_note", "checklist_title", "checklist_note"]) if (g[k] != null && !str(g[k])) out.push(`${k} must be text`)
  if (g.clarify != null && !(Array.isArray(g.clarify) && g.clarify.every((x: any) => x && str(x.answer) && (x.ask == null || str(x.ask))))) out.push("clarify needs an answer on every item")
  if (g.messages != null) {
    if (!Array.isArray(g.messages)) out.push("messages must be a list")
    else g.messages.forEach((m: any, i: number) => {
      if (!m || !str(m.label)) out.push(`messages[${i}] needs a label`)
      else if (!str(m.send) && !str(m.private)) out.push(`messages[${i}] needs send or private text`)
      if (m && m.title != null && !str(m.title)) out.push(`messages[${i}].title must be text`)
    })
  }
  if (g.rubric != null) {
    const r = g.rubric
    const keyed = (v: unknown) => Array.isArray(v) && v.length > 0 && v.every((x: any) => x && str(x.label) && typeof x.key === "string" && /^[a-z0-9_]+$/.test(x.key))
    if (!keyed(r.items)) out.push("rubric items need a key (a-z, 0-9, _) and a label")
    else if (new Set(r.items.map((x: any) => x.key)).size !== r.items.length) out.push("rubric item keys must be unique")
    if (r.scale != null && !keyed(r.scale)) out.push("rubric scale needs a key and a label on every point")
    if (r.note != null && !str(r.note)) out.push("rubric note must be text")
  }
  if (g.steps != null) {
    if (!Array.isArray(g.steps) || !g.steps.length) out.push("steps must be a non-empty list")
    else {
      const labels = new Set((Array.isArray(g.messages) ? g.messages : []).map((m: any) => m?.label))
      const calc = (v: unknown) => Array.isArray(v) && v.every((x: any) => x && str(x.label) && str(x.work) && str(x.answer) && (x.meaning == null || str(x.meaning)))
      g.steps.forEach((st: any, i: number) => {
        const at = `steps[${i}]`
        if (!st || !str(st.title)) { out.push(`${at} needs a title`); return }
        if (!strs(st.ask) || !st.ask.length) out.push(`${at} needs at least one question to ask`)
        for (const k of ["strong", "errors", "hints", "rescue", "assess"]) if (st[k] != null && !strs(st[k])) out.push(`${at}.${k} must be a list of text`)
        for (const k of ["minutes", "teach", "checkpoint", "interpretation", "advance"]) if (st[k] != null && !str(st[k])) out.push(`${at}.${k} must be text`)
        for (const k of ["essential", "stretch"]) if (st[k] != null && !calc(st[k])) out.push(`${at}.${k} needs a label, work and answer on every calculation`)
        if (st.answers != null && !(Array.isArray(st.answers) && st.answers.every((x: any) => x && str(x.answer) && (x.ask == null || str(x.ask))))) out.push(`${at}.answers needs an answer on every item`)
        if (st.follow_ups != null && !(Array.isArray(st.follow_ups) && st.follow_ups.every((x: any) => x && str(x.ask) && (x.answer == null || str(x.answer))))) out.push(`${at}.follow_ups needs a question on every item`)
        if (st.send != null) {
          if (!str(st.send.message) || !str(st.send.when)) out.push(`${at}.send needs a message label and when to send it`)
          else if (!labels.has(st.send.message)) out.push(`${at}.send names message "${st.send.message}", which is not in messages`)
          if (st.send.rescue != null && !str(st.send.rescue)) out.push(`${at}.send.rescue must be text`)
        }
      })
    }
  }
  return out
}

export function validateContent(raw: unknown): { ok: true; content: WorkbookContent } | { ok: false; errors: string[] } {
  const errors: string[] = []
  const c = raw as any
  const str = (v: unknown) => typeof v === "string" && v.trim().length > 0

  if (!c || typeof c !== "object") return { ok: false, errors: ["content is not an object"] }
  if (c.schema_version !== 1) errors.push("schema_version must be 1")
  if (!str(c.slug) || !/^[a-z0-9-]+$/.test(c.slug)) errors.push("slug must be lowercase letters, digits and hyphens")
  if (!str(c.client?.first_name)) errors.push("client.first_name is required")
  if (!str(c.coach?.first_name)) errors.push("coach.first_name is required")
  if (c.interview != null && typeof c.interview !== "object") errors.push("interview must be an object or null")
  if (c.interview?.date != null && !/^\d{4}-\d{2}-\d{2}$/.test(c.interview.date)) errors.push("interview.date must be YYYY-MM-DD or null")
  if (c.template != null && typeof c.template !== "boolean") errors.push("template must be true or absent")
  if (c.template && !str(c.template_id)) errors.push("a template needs template_id")
  if (c.session != null && (!Number.isInteger(c.session) || c.session < 1)) {
    errors.push("session must be a whole number of 1 or more")
  }
  if (c.kind != null && c.kind !== "networking") errors.push('kind must be "networking" or absent')
  // A session template drives the homework webhook, so it must say WHICH session.
  if (c.template && c.session == null && c.kind !== "networking") errors.push("a session template needs a session number")
  if (!Array.isArray(c.sections) || c.sections.length === 0) errors.push("sections must be a non-empty array")

  const keys = new Set<string>()
  const sectionIds = new Set<string>()
  for (const [i, s] of (Array.isArray(c.sections) ? c.sections : []).entries()) {
    const at = `sections[${i}]`
    if (!str(s?.id)) errors.push(`${at}.id is required`)
    else if (s.id === GENERAL_SECTION_ID || sectionIds.has(s.id)) errors.push(`${at}.id "${s.id}" is reserved or duplicated`)
    else sectionIds.add(s.id)
    if (!str(s?.title)) errors.push(`${at}.title is required`)
    if (s?.mode != null && !["in_session", "homework"].includes(s.mode)) errors.push(`${at}.mode must be in_session or homework`)
    if (!Array.isArray(s?.blocks)) { errors.push(`${at}.blocks must be an array`); continue }
    for (const [j, b] of s.blocks.entries()) {
      const bt = `${at}.blocks[${j}]`
      if (!BLOCK_TYPES.has(b?.type)) { errors.push(`${bt}: unknown block type "${b?.type}"`); continue }
      if (b.type === "field" && (!["short", "long"].includes(b.input) || !str(b.label))) errors.push(`${bt}: field needs input short|long and a label`)
      if (b.starter != null && (b.type !== "field" || typeof b.starter !== "string")) errors.push(`${bt}: starter text belongs on a field`)
      if (b.type === "pick" && (!Array.isArray(b.options) || b.options.length === 0)) errors.push(`${bt}: pick needs options`)
      if (b.type === "select") {
        const hasLiteral = Array.isArray(b.options) && b.options.length > 0
        const hasSource = str(b.options_from) && b.options_from.includes("*")
        if (!hasLiteral && !hasSource) {
          errors.push(`${bt}: select needs options, or options_from with a * to glob`)
        }
        if (hasLiteral && !okOptions(b.options)) {
          errors.push(`${bt}: select options must be strings, or {group, items[]}`)
        }
        if (!str(b.label)) errors.push(`${bt}: select needs a label`)
      }
      if (b.type === "story") {
        if (!okOptions(b.traits) || selectValues(b.traits).length === 0) errors.push(`${bt}: story needs traits`)
        if (!okOptions(b.life_areas) || selectValues(b.life_areas).length === 0) errors.push(`${bt}: story needs life_areas`)
        if (b.copy_from != null && !str(b.copy_from)) errors.push(`${bt}: copy_from must be a story key`)
      }
      if (b.type === "coverage") {
        if (!str(b.stories) || !b.stories.includes("*")) errors.push(`${bt}: coverage.stories needs a * to glob`)
        if (!str(b.matches) || !b.matches.includes("*")) errors.push(`${bt}: coverage.matches needs a * to glob`)
        if (!b.question_traits || typeof b.question_traits !== "object") errors.push(`${bt}: coverage needs question_traits`)
        if (!okOptions(b.trait_groups)) errors.push(`${bt}: coverage needs trait_groups`)
        if (!okOptions(b.life_areas)) errors.push(`${bt}: coverage needs life_areas`)
      }
      if (b.type === "list" && (!["bullets", "numbers", "quotes"].includes(b.style) || !Array.isArray(b.items))) errors.push(`${bt}: list needs style and items`)
      if (b.type === "callout" && !["peach", "paleblue"].includes(b.tone)) errors.push(`${bt}: callout tone must be peach or paleblue`)
      if (b.type === "big_quote" && !str(b.text) && !str(b.body)) errors.push(`${bt}: big_quote needs text or body`)
      if (b.type === "table") {
        const width = Array.isArray(b.columns) ? b.columns.length : Array.isArray(b.rows?.[0]) ? b.rows[0].length : 0
        if (b.columns != null && (!Array.isArray(b.columns) || !b.columns.every(str))) errors.push(`${bt}: table columns must be text`)
        if (!Array.isArray(b.rows) || b.rows.length === 0 || width === 0) errors.push(`${bt}: table needs rows`)
        else if (!b.rows.every((r: unknown) => Array.isArray(r) && r.length === width && r.every((x) => typeof x === "string"))) {
          errors.push(`${bt}: every table row needs ${width} text cells`)
        }
      }
      if (b.type === "grid") {
        const cols = Array.isArray(b.columns) ? b.columns : []
        const colKeys = cols.map((x: any) => x?.key)
        if (!cols.length || !cols.every((x: any) => str(x?.label) && typeof x?.key === "string" && /^[a-z0-9_-]+$/.test(x.key))) {
          errors.push(`${bt}: grid columns need a key (lowercase letters, digits, - or _) and a label`)
        } else if (new Set(colKeys).size !== colKeys.length) errors.push(`${bt}: grid column keys must be unique`)
        if (!Number.isInteger(b.rows) || b.rows < 1 || b.rows > 50) errors.push(`${bt}: grid rows must be a whole number from 1 to 50`)
        if (b.guide != null && (!Array.isArray(b.guide) || b.guide.length !== cols.length || !b.guide.every((x: unknown) => typeof x === "string"))) {
          errors.push(`${bt}: grid guide needs one text cell per column`)
        }
      }
      const okUrl = (u: unknown) => typeof u === "string" && /^https:\/\/\S+$/.test(u)
      if (b.type === "video" && (!str(b.title) || !okUrl(b.url))) errors.push(`${bt}: video needs a title and an https url`)
      if (b.type === "link") {
        // An https link out, or a path inside SIGNAL (a practice round the workbook leads to).
        if (!str(b.title) || !(okUrl(b.url) || /^\/dashboard\/\S+$/.test(b.url))) errors.push(`${bt}: link needs a title and an https url or a /dashboard/ path`)
        if (!["video", "article", "tool", "practice"].includes(b.kind)) errors.push(`${bt}: link kind must be video, article, tool or practice`)
      }
      if (b.type === "quiz") {
        const opts = Array.isArray(b.options) ? b.options : []
        if (!str(b.question) || opts.length < 2 || !opts.every(str)) errors.push(`${bt}: quiz needs a question and two or more options`)
        else if (new Set(opts).size !== opts.length) errors.push(`${bt}: quiz options must be unique`)
        if (!Array.isArray(b.correct) || !b.correct.length || !b.correct.every((x: unknown) => opts.includes(x))) {
          errors.push(`${bt}: quiz correct answers must be among its options`)
        } else if (!b.multi && b.correct.length !== 1) errors.push(`${bt}: a single-answer quiz has exactly one correct answer`)
        if (!str(b.explanation)) errors.push(`${bt}: quiz needs an explanation`)
      }
      if (b.type === "numeric") {
        if (!str(b.question) || typeof b.answer !== "number" || !Number.isFinite(b.answer)) errors.push(`${bt}: numeric needs a question and a number answer`)
        if (b.tolerance != null && (typeof b.tolerance !== "number" || b.tolerance < 0)) errors.push(`${bt}: numeric tolerance must be a number of 0 or more`)
        if (!str(b.explanation)) errors.push(`${bt}: numeric needs an explanation`)
      }
      if (b.type === "sort") {
        const cats = Array.isArray(b.categories) ? b.categories : []
        if (cats.length < 2 || !cats.every(str)) errors.push(`${bt}: sort needs two or more categories`)
        if (!Array.isArray(b.items) || !b.items.length || !b.items.every((it: any) => str(it?.text) && cats.includes(it?.category))) {
          errors.push(`${bt}: every sort item needs text and one of the categories`)
        }
      }
      if (b.type === "drill") {
        if (!str(b.question) || !str(b.write_label) || !str(b.model)) errors.push(`${bt}: drill needs a question, a write_label and a model answer`)
        if (!Number.isInteger(b.prep_seconds) || b.prep_seconds < 0 || b.prep_seconds > 600) errors.push(`${bt}: drill prep_seconds must be a whole number from 0 to 600`)
        if (!Number.isInteger(b.speak_seconds) || b.speak_seconds < 5 || b.speak_seconds > 900) errors.push(`${bt}: drill speak_seconds must be a whole number from 5 to 900`)
        if (b.input != null && !["short", "long"].includes(b.input)) errors.push(`${bt}: drill input must be short or long`)
        if (b.check != null && (!str(b.check.question) || !Array.isArray(b.check.options) || b.check.options.length < 2 || !b.check.options.every(str))) {
          errors.push(`${bt}: drill check needs a question and two or more options`)
        }
      }
      if (b.type === "coach_only") {
        if (!str(b.body) && (b.guide == null || typeof b.guide !== "object")) errors.push(`${bt}: coach_only needs a body or a guide`)
        if (b.guide != null) for (const e of guideErrors(b.guide)) errors.push(`${bt}: guide ${e}`)
      }
      if (b.suggested != null && (typeof b.suggested !== "boolean" || !["text", "list", "callout"].includes(b.type))) errors.push(`${bt}: suggested is true or absent, on text, list or callout`)
      if (b.collapsible != null && (b.type !== "coach_note" || typeof b.collapsible !== "boolean")) errors.push(`${bt}: collapsible is true or absent, on a coach_note`)
      if ((b.word_count != null || b.word_guide != null) && b.type !== "field") errors.push(`${bt}: word_count and word_guide belong on a field`)
      if (b.word_guide != null && !str(b.word_guide)) errors.push(`${bt}: word_guide must be text`)
      if (b.type === "checklist" && (!Array.isArray(b.items) || !b.items.length || !b.items.every(str))) errors.push(`${bt}: checklist needs items`)
      if (b.type === "text" && b.case_prompt != null && typeof b.case_prompt !== "boolean") errors.push(`${bt}: case_prompt must be true or absent`)
      if (b.type === "reveal") {
        if (!str(b.title) || !str(b.body)) errors.push(`${bt}: reveal needs a title and a body`)
        if (!Array.isArray(b.after) || !b.after.length || !b.after.every(str)) errors.push(`${bt}: reveal needs the keys it waits for`)
      }
      if (["field", "pick", "star", "scenario", "select", "story", "grid", "video", "quiz", "numeric", "sort", "drill", "checklist"].includes(b.type)) {
        if (!str(b.key) || b.key.startsWith(CHECKLIST_PREFIX)) { errors.push(`${bt}: key is required and must not be reserved`); continue }
        for (const k of blockFieldKeys(b)) {
          if (keys.has(k)) errors.push(`${bt}: duplicate field key "${k}"`)
          keys.add(k)
        }
      }
    }
  }

  // A reveal waiting on a key that does not exist would never unlock.
  for (const [i, s] of (Array.isArray(c.sections) ? c.sections : []).entries()) {
    for (const [j, b] of (Array.isArray(s?.blocks) ? s.blocks : []).entries()) {
      if (b?.type !== "reveal" || !Array.isArray(b.after)) continue
      for (const k of b.after) if (!keys.has(k)) errors.push(`sections[${i}].blocks[${j}]: reveal waits for "${k}", which is not in the content`)
    }
  }
  if (c.results != null) {
    const r = c.results
    const refs = [...(r.confidence ? [r.confidence] : []), ...(r.confusing ?? []), ...(r.practice ?? [])]
    for (const k of refs) if (!keys.has(k)) errors.push(`results: field "${k}" is not in the content`)
  }
  if (c.practice_mode != null && typeof c.practice_mode !== "boolean") errors.push("practice_mode must be true or absent")
  if (c.summary?.print != null && typeof c.summary.print !== "boolean") errors.push("summary.print must be true or absent")
  if (c.completion != null && (!str(c.completion.title) || !str(c.completion.body))) errors.push("completion needs a title and a body")

  const sb = c.summary?.blocks
  if (!Array.isArray(sb)) errors.push("summary.blocks must be an array")
  for (const [i, b] of (Array.isArray(sb) ? sb : []).entries()) {
    if (!SUMMARY_TYPES.has(b?.type)) { errors.push(`summary.blocks[${i}]: unknown type "${b?.type}"`); continue }
    const refs: string[] =
      b.type === "hook" ? [b.field]
      : b.type === "tmay" ? [b.present, b.past, b.future]
      : b.type === "story_map" ? (b.stars ?? []).map((s: string) => `${s}.story`)
      : b.type === "quick_answers" ? (b.items ?? []).filter((x: any) => x.field).map((x: any) => x.field)
      : b.type === "questions" ? (b.fields ?? [])
      : b.type === "answers" ? (Array.isArray(b.items) ? b.items : []).flatMap((it: any) => (Array.isArray(it?.fields) ? it.fields : []).map((f: any) => f?.field))
      : []
    if (b.type === "answers" && (!Array.isArray(b.items) || !b.items.length || !b.items.every((it: any) => str(it?.question) && Array.isArray(it.fields) && it.fields.length && it.fields.every((f: any) => str(f?.field) && (f.label == null || str(f.label)))))) {
      errors.push(`summary.blocks[${i}]: answers needs items, each with a question and one or more fields`)
    }
    for (const r of refs) if (!keys.has(r)) errors.push(`summary.blocks[${i}]: field "${r}" is not in the content`)
  }

  return errors.length ? { ok: false, errors } : { ok: true, content: c as WorkbookContent }
}
