// lib/text/wordDiff.ts
//
// Word-level diff for showing what a generated cover letter changed against
// the client's base letter. Longest common subsequence over words; spacing
// and line breaks ride along with the word before them so paragraphs survive.
// Letters are a few hundred words, so the O(n*m) table is small.

export type DiffPart = { kind: "same" | "added" | "removed"; text: string }

function tokens(s: string): string[] {
  return String(s || "").match(/\S+\s*/g) ?? []
}

// Compare words without their trailing spacing or case-free punctuation noise.
const key = (t: string) => t.trim()

export function wordDiff(before: string, after: string): DiffPart[] {
  const a = tokens(before)
  const b = tokens(after)
  const n = a.length
  const m = b.length
  const lcs: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i][j] = key(a[i]) === key(b[j]) ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1])
    }
  }
  const out: DiffPart[] = []
  const push = (kind: DiffPart["kind"], text: string) => {
    const last = out[out.length - 1]
    if (last && last.kind === kind) last.text += text
    else out.push({ kind, text })
  }
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (key(a[i]) === key(b[j])) {
      push("same", b[j])
      i++
      j++
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) {
      push("removed", a[i++])
    } else {
      push("added", b[j++])
    }
  }
  while (i < n) push("removed", a[i++])
  while (j < m) push("added", b[j++])
  return out
}

/** Share of the new letter's words kept from the base, 0 to 1. */
export function keptShare(parts: DiffPart[]): number {
  const count = (k: DiffPart["kind"]) => parts.filter((p) => p.kind === k).reduce((s, p) => s + tokens(p.text).length, 0)
  const same = count("same")
  const total = same + count("added")
  return total ? same / total : 0
}

/**
 * Base-letter sentences the new letter dropped: under half of their words
 * survive. Word-level removals ("studying", "run") are noise to a coach; a
 * whole sentence that went is the useful signal.
 */
export function droppedSentences(parts: DiffPart[]): string[] {
  // The base side, in order: words kept ("same") or not ("removed").
  const baseWords: Array<{ t: string; kept: boolean }> = []
  for (const p of parts) {
    if (p.kind === "added") continue
    for (const t of tokens(p.text)) baseWords.push({ t, kept: p.kind === "same" })
  }
  const out: string[] = []
  let cur: typeof baseWords = []
  const flush = () => {
    if (!cur.length) return
    const kept = cur.filter((w) => w.kept).length
    const text = cur.map((w) => w.t).join("").trim()
    if (text && kept / cur.length < 0.5) out.push(text)
    cur = []
  }
  for (const w of baseWords) {
    cur.push(w)
    // A sentence ends at . ! ? or at a line break.
    if (/[.!?]["')\]]?\s*$/.test(w.t) || /\n/.test(w.t)) flush()
  }
  flush()
  return out
}
