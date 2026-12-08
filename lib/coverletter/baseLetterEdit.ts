// lib/coverletter/baseLetterEdit.ts
//
// A cover letter adapted from the client's base letter is built sentence by
// sentence. The model sees the base letter numbered ([P2.3] = paragraph 2,
// sentence 3) and answers keep, rewrite or drop for each sentence, plus at
// most a few new sentences. The code copies every kept sentence exactly, so
// the client's own wording, paragraph order and close cannot be paraphrased
// away (the prompt alone did not hold this on gpt-4.1-mini: dev test,
// 2026-12-08, 32 to 38% of the base wording survived).

export type BaseUnit = { id: string; para: number; text: string; sep: string }

export type BaseEdit =
  | { id: string; action: "keep" }
  | { id: string; action: "drop" }
  | { id: string; action: "rewrite"; text: string }

export type BaseInsert = { after: string; text: string }

const MAX_INSERTS = 3

/**
 * Paragraphs split on blank lines; sentences on . ! ? followed by a space.
 * Lines inside a paragraph (a greeting, "Sincerely,\nName") stay separate
 * units joined by a line break.
 */
export function splitBaseLetter(text: string): BaseUnit[] {
  const units: BaseUnit[] = []
  const paras = String(text || "").replace(/\r\n/g, "\n").split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean)
  paras.forEach((p, pi) => {
    const pieces: Array<{ text: string; sep: string }> = []
    const lines = p.split("\n").map((l) => l.trim()).filter(Boolean)
    lines.forEach((line, li) => {
      const sentences = line.split(/(?<=[.!?]["”’)]?)\s+(?=["“‘(]?[A-Z0-9])/).map((s) => s.trim()).filter(Boolean)
      sentences.forEach((s, si) => pieces.push({ text: s, sep: si < sentences.length - 1 ? " " : li < lines.length - 1 ? "\n" : "" }))
    })
    pieces.forEach((x, si) => units.push({ id: `P${pi + 1}.${si + 1}`, para: pi + 1, text: x.text, sep: x.sep }))
  })
  return units
}

/** The base letter as the model sees it: one numbered sentence per line, a blank line between paragraphs. */
export function numberedBaseLetter(units: BaseUnit[]): string {
  const out: string[] = []
  let para = 0
  for (const u of units) {
    if (u.para !== para && para) out.push("")
    para = u.para
    out.push(`[${u.id}] ${u.text}`)
  }
  return out.join("\n")
}

/**
 * The new letter from the model's edits. A sentence the model left out is
 * kept (the base wins; the carryover and fact checks run on the result).
 * A paragraph with nothing left goes.
 */
export function applyBaseEdits(units: BaseUnit[], parsed: any): string {
  const edits = new Map<string, BaseEdit>()
  for (const e of Array.isArray(parsed?.edits) ? parsed.edits : []) {
    if (e && typeof e.id === "string" && ["keep", "drop", "rewrite"].includes(e.action)) edits.set(e.id.replace(/^\[|\]$/g, ""), e)
  }
  const inserts = new Map<string, string[]>()
  for (const ins of (Array.isArray(parsed?.inserts) ? parsed.inserts : []).slice(0, MAX_INSERTS)) {
    const after = typeof ins?.after === "string" ? ins.after.replace(/^\[|\]$/g, "") : ""
    const text = typeof ins?.text === "string" ? ins.text.trim() : ""
    if (after && text) inserts.set(after, [...(inserts.get(after) ?? []), text])
  }
  const paras = new Map<number, Array<{ text: string; sep: string }>>()
  for (const u of units) {
    const e = edits.get(u.id)
    const list = paras.get(u.para) ?? []
    if (!e || e.action === "keep") list.push({ text: u.text, sep: u.sep })
    else if (e.action === "rewrite" && typeof e.text === "string" && e.text.trim()) list.push({ text: e.text.trim(), sep: u.sep })
    // An added sentence sits in the same line as the one it follows.
    for (const t of inserts.get(u.id) ?? []) list.push({ text: t, sep: " " })
    paras.set(u.para, list)
  }
  return [...paras.values()]
    .map((list) =>
      list
        .map((x, i) => x.text + (i < list.length - 1 ? (x.sep === "\n" ? "\n" : " ") : ""))
        .join("")
        .trim(),
    )
    .filter(Boolean)
    .join("\n\n")
}

/**
 * Sentences that repeat another one: the same first eight words, or most of
 * the same content words. A rewrite can borrow a kept sentence (dev test
 * 2026-12-08: the new opener and the kept next paragraph both began "As a
 * senior at the University of Florida studying Sociology and earning ...";
 * another run rewrote "I support game-day operations, keep arena lighting..."
 * as a second sentence beside the kept one). Each pair's copy to fix is the
 * one that is not the client's own base wording, else the later one.
 */
type RepeatPair = { dup: string; twin: string }

const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean)
const contentWords = (x: string) => new Set(norm(x).filter((w) => w.length >= 4))
const splitSentences = (x: string) => String(x || "").split(/(?<=[.!?])\s+|\n+/).map((y) => y.trim()).filter(Boolean)

// A run of four lowercase words, three of them four letters or longer, in
// both sentences. Names ("University of Florida Ice") do not count.
function sharesPhrase(a: string, b: string): boolean {
  const runs = (x: string) => {
    const w = x.replace(/[^A-Za-z0-9\s'-]/g, " ").split(/\s+/).filter(Boolean)
    const out = new Set<string>()
    for (let k = 0; k + 4 <= w.length; k++) {
      const run = w.slice(k, k + 4)
      if (run.some((t) => /^[A-Z]/.test(t))) continue
      if (run.filter((t) => t.length >= 4).length < 3) continue
      out.add(run.join(" "))
    }
    return out
  }
  const rb = runs(b)
  return [...runs(a)].some((r) => rb.has(r))
}

function repeatPairs(letter: string, base = ""): RepeatPair[] {
  const baseText = norm(base).join(" ")
  const isBase = (x: string) => !!baseText && baseText.includes(norm(x).join(" "))
  const sents = splitSentences(letter)
  const out: RepeatPair[] = []
  const used = new Set<string>()
  sents.forEach((s, i) => {
    for (let j = 0; j < i; j++) {
      const e = sents[j]
      if (used.has(e) || used.has(s)) continue
      const a = norm(s)
      const b = norm(e)
      const sameHead = a.length >= 8 && b.length >= 8 && a.slice(0, 8).join(" ") === b.slice(0, 8).join(" ")
      const ca = contentWords(s)
      const cb = contentWords(e)
      const small = Math.min(ca.size, cb.size)
      // A greeting or sign-off ("Dear Florida Panthers Internship Team,")
      // shares names with the opener; it is not a repeat.
      const salutation = (x: string) => /^dear\b/i.test(x) || /,$/.test(x)
      const overlap = small >= 6 && !salutation(s) && !salutation(e) ? [...ca].filter((w) => cb.has(w)).length / small : 0
      // Next to each other, one shared plain phrase is enough (dev test
      // 2026-12-08: "...strengthened my communication and teamwork skills.
      // These leadership experiences have sharpened my communication and
      // teamwork skills, ...").
      const samePhrase = j === i - 1 && sharesPhrase(s, e)
      if (!sameHead && overlap < 0.6 && !samePhrase) continue
      const dup = isBase(s) && !isBase(e) ? e : s
      out.push({ dup, twin: dup === s ? e : s })
      used.add(dup)
      break
    }
  })
  return out
}

export function repeatedSentences(letter: string, base = ""): string[] {
  return repeatPairs(letter, base).map((p) => p.dup)
}

/**
 * Repairs repeats: a copy that opens with its twin's words loses that opening,
 * up to the next comma ("As a senior at UF studying Sociology, I am applying
 * to the Panthers" keeps "I am applying to the Panthers"). Any other copy, or
 * one with too little left, goes.
 */
export function fixRepeats(letter: string, base = ""): string {
  let out = String(letter || "")
  for (const { dup, twin } of repeatPairs(letter, base)) {
    const a = norm(dup)
    const b = norm(twin)
    let shared = 0
    while (shared < a.length && shared < b.length && a[shared] === b[shared]) shared++
    let replacement = ""
    if (shared >= 4) {
      const words = [...dup.matchAll(/\S+/g)]
      const afterShared = words[shared]?.index ?? dup.length
      const comma = dup.indexOf(",", Math.max(0, afterShared - 1))
      const rest = comma >= 0 ? dup.slice(comma + 1).trim() : ""
      if (norm(rest).length >= 6) replacement = rest.charAt(0).toUpperCase() + rest.slice(1)
    }
    out = out.replace(dup, replacement)
  }
  return out
    .split(/\n{2,}/)
    .map((p) => p.replace(/[ \t]{2,}/g, " ").trim())
    .filter(Boolean)
    .join("\n\n")
}

/**
 * Drops a pasted letter's contact header and date: everything above the
 * greeting ("Dear Hiring Manager,"). The generated letter gets today's date
 * and the client's contact details from the profile, not the base letter's.
 * With no greeting, only leading contact and date lines go.
 */
export function stripLetterHeader(letter: string): string {
  const lines = String(letter || "").replace(/\r\n/g, "\n").split("\n")
  const greet = lines.findIndex((l) => /^\s*(dear|to whom|hello|hi|greetings)\b/i.test(l))
  if (greet > 0) return lines.slice(greet).join("\n").trim()
  const headerLine = (l: string) =>
    !l.trim() ||
    /@|\bwww\.|linkedin\.com|https?:\/\//i.test(l) ||
    /^\s*[+(]?\d[\d\s().-]{6,}\d\s*$/.test(l) ||
    /^\s*(january|february|march|april|may|june|july|august|september|october|november|december)\s+\d{1,2},?\s+\d{4}\s*$/i.test(l) ||
    /^\s*\d{1,2}\/\d{1,2}\/\d{2,4}\s*$/.test(l)
  let i = 0
  while (i < lines.length && headerLine(lines[i])) i++
  return lines.slice(i).join("\n").trim()
}
