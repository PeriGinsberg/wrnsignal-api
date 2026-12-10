// The company the letter names is the posting's, not a typo in the tracker.
// Prod 2026-12-09: the tracker had "Zora", the posting said "Zola" six times.
// The model wrote "Zola" (from the posting) and the code-added close wrote
// "Zora" (from the tracker), so one letter used both.
//
// Only near-identical spellings are corrected (a typo), never a different
// name: a posting that never names the tracker's company, or names an
// affiliate, leaves the tracker's name alone.

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

function editDistance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)])
  for (let j = 1; j <= b.length; j++) d[0][j] = j
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
  }
  return d[a.length][b.length]
}

export type CompanyMismatch = { tracker: string; posting: string }

/**
 * The posting's spelling of the tracker's company, when the tracker's name is
 * not in the posting but a near-identical capitalized name is, at least twice.
 * Null when the names agree or nothing close enough is found.
 */
export function postingCompanyName(tracker: string, job: string): CompanyMismatch | null {
  const name = String(tracker || "").trim()
  const text = String(job || "")
  if (name.length < 3 || !text) return null
  if (new RegExp(`(?<![\\w])${esc(name)}(?![\\w])`, "i").test(text)) return null
  const n = name.split(/\s+/).length
  const counts = new Map<string, number>()
  const word = "[A-Z][\\w&'’.-]*"
  for (const m of text.matchAll(new RegExp(`(?<![\\w])${word}(?:\\s+${word}){${n - 1}}(?![\\w])`, "g"))) {
    counts.set(m[0], (counts.get(m[0]) ?? 0) + 1)
  }
  const low = name.toLowerCase()
  // A typo: one edit for a short name, two for a longer one, never a third of it.
  const limit = Math.min(low.length >= 8 ? 2 : 1, Math.floor(low.length / 3))
  let best: { cand: string; dist: number; count: number } | null = null
  for (const [cand, count] of counts) {
    if (count < 2) continue
    const dist = editDistance(low, cand.toLowerCase())
    if (dist === 0 || dist > limit) continue
    if (!best || dist < best.dist || (dist === best.dist && count > best.count)) best = { cand, dist, count }
  }
  return best ? { tracker: name, posting: best.cand } : null
}

/** The tracker's spelling replaced by the posting's, everywhere in the text. */
export function useCompanySpelling(text: string, m: CompanyMismatch | null): string {
  if (!m) return text
  return String(text || "").replace(new RegExp(`(?<![\\w])${esc(m.tracker)}(?![\\w])`, "g"), m.posting)
}
