// lib/coverletter/experienceFallback.ts
//
// A sentence about the candidate's experience that still fails a check after
// the retry is not simply deleted (Peri, 2026-12-09). It falls back:
//   - with a base letter: to her own base sentence it came from, old-company
//     names stripped; failing that, her base sentence about the same role
//   - without one (or when the base has nothing): to the resume bullet's own
//     wording, "At Dogtown, I coordinated appointments across ...", only when
//     the sentence names that resume role
// It is deleted only when the fallback fails too. And a resume role the first
// draft mentioned never disappears from the letter: keepRoles adds a fallback
// sentence for it back.

import { splitSentences } from "./letterRules"
import { removeClaimPhrases } from "@/app/api/_lib/factCheck"

export type ResumeRole = { title: string; org: string; bullets: string[] }
export type Fallback = { text: string; source: "base sentence" | "resume bullet" }

const BULLET = /^\s*[•\-*▪●◦‣]\s*/
const YEAR = /\b(?:19|20)\d{2}\b|\bpresent\b/i

const MONTH = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?"
// "Sep 2023 – Present", "May 2025 - Aug 2025", "2021 – 2023", "May 2027" at the end of a field.
const TRAILING_DATES = new RegExp(
  `\\s*(?:${MONTH}\\s+)?(?:19|20)\\d{2}(?:\\s*[-–—]\\s*(?:(?:${MONTH}\\s+)?(?:19|20)\\d{2}|present|current|now))?\\s*$`,
  "i",
)
const DATE_WORD = new RegExp(`^(?:${MONTH}|present|current|now)\\b|\\b(?:19|20)\\d{2}\\b`, "i")
// "Columbus, OH", "Remote": where, not who.
const PLACE = /^(?:[A-Z][\w.'-]*(?:\s+[A-Z][\w.'-]*)*,\s*[A-Z]{2}|remote|hybrid|on-?site)$/i
// A second job title in the employer slot ("Member Class Events Coordinator").
const TITLE_END = /\b(?:coordinator|manager|director|assistant|associate|intern|specialist|analyst|officer|chair|lead|member|representative|committee)$/i

// "University of Florida - Business of Sport Symposium (BOSS)" -> "Business of Sport Symposium"
// "Scarlette Fashion Magazine – Columbus, OH Sep 2023 – Present" -> "Scarlette Fashion Magazine"
// "Member Class Events Coordinator Sep 2024 – Present" -> "" (no employer named)
// Never a date or a place: fallbacks read "At <employer>, I ...", and "At
// Present, I coordinated..." shipped (prod letter 2026-12-09).
export function orgName(seg: string): string {
  const parts = seg
    .replace(TRAILING_DATES, "")
    .split(/\s+[-–—]\s+/)
    .map((p) => p.replace(TRAILING_DATES, "").replace(/\([^)]*\)/g, "").replace(/\s+/g, " ").trim())
    .filter((p) => p && !DATE_WORD.test(p) && !PLACE.test(p) && !/^gpa\b/i.test(p))
  const org = parts[parts.length - 1] ?? ""
  return TITLE_END.test(org) ? "" : org
}

/** Roles with bullets: a "TITLE | Org | Place  Dates" line, then its bullets. */
export function parseResumeRoles(resume: string): ResumeRole[] {
  const roles: ResumeRole[] = []
  let cur: ResumeRole | null = null
  let lastWasBullet = false
  for (const raw of String(resume || "").split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    if (BULLET.test(line)) {
      if (cur) cur.bullets.push(line.replace(BULLET, "").trim())
      lastWasBullet = true
      continue
    }
    const parts = line.split(/\s*\|\s*/).map((p) => p.trim()).filter(Boolean)
    if (parts.length >= 2 && YEAR.test(line)) {
      cur = { title: parts[0], org: orgName(parts[1]), bullets: [] }
      roles.push(cur)
    } else if (cur && lastWasBullet && /^[a-z]/.test(line)) {
      // A bullet that wrapped onto the next line.
      cur.bullets[cur.bullets.length - 1] += ` ${line}`
      continue
    } else {
      cur = null
    }
    lastWasBullet = false
  }
  return roles.filter((r) => r.bullets.length)
}

const STOP = new Set(
  "and the for with from into that this have has had was were are will can our your their about across while using including both such each other more most very also its".split(" "),
)
const TITLE_STOP = new Set("assistant associate intern volunteer member team and the of".split(" "))
const stem = (w: string) => w.toLowerCase().replace(/['’]s$/, "").replace(/s$/, "").slice(0, 5)
const stemSet = (t: string, stop = STOP) =>
  new Set((String(t || "").toLowerCase().match(/[a-z]{3,}/g) ?? []).filter((w) => !stop.has(w)).map(stem))

/** The roles a text mentions: by the employer's name, or by most of the title. */
export function rolesIn(text: string, roles: ResumeRole[]): ResumeRole[] {
  const low = String(text || "").toLowerCase()
  const words = stemSet(text)
  return roles.filter((r) => {
    const org = r.org.split(/\s+/)
    const tail = (org.length > 1 ? org.slice(-2) : org).join(" ").toLowerCase()
    if (tail && low.includes(tail)) return true
    const title = [...stemSet(r.title, TITLE_STOP)]
    const hits = title.filter((w) => words.has(w)).length
    return hits >= 2 && hits * 2 >= title.length
  })
}

function bestBullet(sentence: string, roles: ResumeRole[]): { role: ResumeRole; bullet: string } | null {
  const want = stemSet(sentence)
  let best: { role: ResumeRole; bullet: string; score: number } | null = null
  for (const role of roles) {
    for (const bullet of role.bullets) {
      const score = [...stemSet(bullet)].filter((w) => want.has(w)).length
      if (score >= 2 && (!best || score > best.score)) best = { role, bullet, score }
    }
  }
  return best
}

/** "At Dogtown, I coordinated appointments across ... using scheduling software." */
export function bulletSentence(role: ResumeRole, bullet: string): string {
  // No employer name, no sentence: never "At Present, I ...".
  if (!role.org || DATE_WORD.test(role.org) || PLACE.test(role.org)) return ""
  const the = / of /.test(role.org) && !/^the /i.test(role.org) ? "the " : ""
  // Lowercase the verb, not an acronym ("CRM ...").
  const b = /^[A-Z][a-z]/.test(bullet) ? bullet[0].toLowerCase() + bullet.slice(1) : bullet
  return `At ${the}${role.org}, I ${b.replace(/[.;\s]+$/, "")}.`
}

/** Old-company names out of a base sentence; "" when they cannot be cut cleanly. */
export function stripNames(text: string, names: string[]): string {
  const has = (t: string, n: string) => new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(t)
  const present = names.filter((n) => n && has(text, n))
  if (!present.length) return text
  const cut = removeClaimPhrases(text, present)
  // "like those used by the Panthers," cut to "like those used by,": not clean.
  const DANGLING = /\b(?:by|of|at|for|with|like|to|from|the|an?|in|on|as)\s*[,.;!?]/gi
  const dangles = (cut.match(DANGLING) ?? []).length > (text.match(DANGLING) ?? []).length
  return cut && !dangles && !present.some((n) => has(cut, n)) ? cut : ""
}

const norm = (t: string) => t.replace(/\s+/g, " ").trim()

// "These roles required...", "This experience taught me...", "My experience
// leading..." name her background; "Being part of this internship will help
// me..." is about the job and her goal, so it gets no fallback (dev
// 2026-12-09: it was swapped for an unrelated resume bullet).
const ON_BACKGROUND =
  /^(?:(?:Beyond|Through|In|With|During)\b[^,]*,\s*)?(?:This|That|These|Those|Such|Both|My)\s+(?:[\w-]+\s+){0,2}?(?:experiences?|roles?|background|work|responsibilit(?:y|ies)|training|time)\b/i

/** A sentence about her experience: it names a resume role or starts on her background. */
export function isExperienceSentence(s: string, roles: ResumeRole[]): boolean {
  return rolesIn(s, roles).length > 0 || ON_BACKGROUND.test(s)
}

export function experienceFallback(
  sentence: string,
  opts: {
    origin?: string // the base sentence this one was written from
    base?: string // the whole base letter (base mode)
    oldNames: string[]
    roles: ResumeRole[]
    fails: (s: string) => boolean
  },
): Fallback | null {
  const ok = (t: string) => !!t && norm(t) !== norm(sentence) && !opts.fails(t)
  if (opts.base) {
    const tries = opts.origin
      ? [opts.origin]
      : splitSentences(opts.base).filter((b) => isExperienceSentence(b, opts.roles) && rolesIn(b, rolesIn(sentence, opts.roles)).length)
    for (const t of tries) {
      const s = stripNames(t, opts.oldNames)
      if (ok(s)) return { text: s, source: "base sentence" }
    }
  }
  // A sentence that names no resume role gets no bullet: guessing one put
  // the Ice Hockey Club bullet where a Dogtown sentence was (Peri,
  // 2026-12-09). It is deleted instead.
  const mentioned = rolesIn(sentence, opts.roles)
  const hit = mentioned.length ? bestBullet(sentence, mentioned) : null
  if (hit) {
    const s = bulletSentence(hit.role, hit.bullet)
    if (ok(s)) return { text: s, source: "resume bullet" }
  }
  return null
}

/**
 * Every resume role the first draft mentioned is still in the letter. A role
 * that went gets one fallback sentence back, at the end of the paragraph
 * before the close.
 */
export function keepRoles(
  firstDraft: string,
  letter: string,
  opts: { base?: string; oldNames: string[]; roles: ResumeRole[]; fails: (s: string) => boolean },
): { letter: string; added: Array<Fallback & { role: string }> } {
  const added: Array<Fallback & { role: string }> = []
  let out = letter
  for (const role of rolesIn(firstDraft, opts.roles)) {
    if (rolesIn(out, [role]).length) continue
    const was = splitSentences(firstDraft).filter((s) => rolesIn(s, [role]).length)
    let fb: Fallback | null = null
    if (opts.base) {
      for (const b of splitSentences(opts.base).filter((s) => isExperienceSentence(s, opts.roles) && rolesIn(s, [role]).length)) {
        const s = stripNames(b, opts.oldNames)
        if (s && !out.includes(s) && !opts.fails(s)) {
          fb = { text: s, source: "base sentence" }
          break
        }
      }
    }
    if (!fb) {
      const hit = bestBullet(was.join(" "), [role]) ?? (role.bullets[0] ? { role, bullet: role.bullets[0] } : null)
      const s = hit ? bulletSentence(hit.role, hit.bullet) : ""
      if (s && !opts.fails(s)) fb = { text: s, source: "resume bullet" }
    }
    if (!fb) continue
    const paras = out.split(/\n{2,}/)
    const at = paras.length >= 2 ? paras.length - 2 : 0
    paras[at] = `${paras[at]} ${fb.text}`.trim()
    out = paras.join("\n\n")
    added.push({ ...fb, role: `${role.title} | ${role.org}` })
  }
  return { letter: out, added }
}
