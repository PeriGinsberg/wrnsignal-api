// House style: no em dashes in anything SIGNAL shows. The model writes them
// anyway ("social media—the exact work", "followers—reporting", Why bullets,
// preview 2026-12-09), so every piece of model text is cleaned before it is
// returned: Why bullets, Risks, Positioning and the cover letter.
//
// Same steps as interview prep's prose() (lib/interviewPrep/validate.ts),
// minus the markdown pass, and line breaks are kept (a letter has paragraphs).
// Only the em dash and the dash-pair stand-in "--": an en dash in "20–40" or
// "2024–2025" is a range and stays.

export function noEmDashes(text: string): string {
  if (!text || !/—|--|[ \t]–[ \t]/.test(text)) return text
  return (
    text
      // A spaced en dash between words is an em dash in disguise ("work – the").
      .replace(/([^\d\s])[ \t]+–[ \t]+(?=[^\d\s])/g, "$1 — ")
      // A range written with an em dash: "20—40" reads "20-40".
      .replace(/(\d)[ \t]*(?:—|--)[ \t]*(\d)/g, "$1-$2")
      // A dash running into punctuation stands for nothing.
      .replace(/[ \t]*(?:—|--)+[ \t]*([.,!?;:])/g, "$1")
      // At the start of a line ("— Peri Ginsberg"): just goes.
      .replace(/(^|\n)[ \t]*(?:—|--)+[ \t]*/g, "$1")
      // At the end of a line: just goes.
      .replace(/[ \t]*(?:—|--)+[ \t]*(?=\n|$)/g, "")
      // Everything else is a clause break, spaced or not.
      .replace(/[ \t]*(?:—|--)+[ \t]*/g, ", ")
      .replace(/,[ \t]*,/g, ",")
      .replace(/[ \t]+,/g, ",")
  )
}

/**
 * Every string in a value, cleaned. Keys in `skip` keep their text as is:
 * the resume's own lines ("before" in a bullet edit) are the candidate's
 * words, not the model's.
 */
export function noEmDashesDeep<T>(value: T, skip: ReadonlySet<string> = new Set()): T {
  if (typeof value === "string") return noEmDashes(value) as unknown as T
  if (Array.isArray(value)) return value.map((v) => noEmDashesDeep(v, skip)) as unknown as T
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = skip.has(k) ? v : noEmDashesDeep(v, skip)
    return out as T
  }
  return value
}
