// One sentence splitter for generated text (cover letter, fact check, Why
// bullets, Positioning). A period after a degree or other abbreviation does
// not end a sentence: "pursuing a B.S. in Communication, I am drawn to..."
// was split at "B.S.", and the clause cutter then capitalized the fragment and
// cut it to "In Communication, ..., I am drawn." (prod letters, 2026-12-09).
// "with a B.S. in Finance. At FHIA" lost "in Finance." as a too-short
// fragment the same way.
//
// Rules: split after . ! ? (optionally followed by a closing quote or
// bracket) and whitespace, and on newlines; never after an abbreviation;
// never before a word that starts lowercase (a real sentence does not).
// Every returned sentence is an exact substring of the input, trimmed, so
// callers can still find and replace it.

// B.S., B.A., M.A., M.S., M.B.A., Ph.D., J.D., M.Ed., U.S., and a single
// initial ("John F. Kennedy").
const DOTTED = /(?:^|[\s(“"'‘])(?:[A-Z][a-z]?\.){2,4}["”’)]?$/
const INITIAL = /(?:^|[\s(“"'‘])[A-Z]\.$/
const TITLES = /(?:^|\s)(?:Mr|Mrs|Ms|Dr|Prof|St|Jr|Sr|Mt|Ft|vs|No|Inc|Co|Corp|Ltd|Dept|Univ|approx)\.$/i

/** True when the text ends on an abbreviation, not a sentence end. */
export function endsOnAbbreviation(text: string): boolean {
  const t = text.trimEnd()
  return DOTTED.test(t) || INITIAL.test(t) || TITLES.test(t)
}

export function splitSentences(text: string): string[] {
  const out: string[] = []
  for (const block of String(text || "").split(/\n+/)) {
    // Pieces at every candidate boundary, separators kept (odd indexes).
    const parts = block.split(/(?<=[.!?]["”’)]?)(\s+)/)
    let cur = ""
    for (let i = 0; i < parts.length; i += 2) {
      cur += parts[i]
      const next = parts[i + 2]
      if (next !== undefined && (endsOnAbbreviation(cur) || !/^["“‘(]?[A-Z0-9]/.test(next))) {
        cur += parts[i + 1] ?? ""
        continue
      }
      if (cur.trim()) out.push(cur.trim())
      cur = ""
    }
    if (cur.trim()) out.push(cur.trim())
  }
  return out
}
