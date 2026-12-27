// Graduation window a posting screens for (DEF-051).
//
// Postings aimed at students state when applicants must graduate in many
// shapes: "between December 2026 and July 2027", "December 2026 or Spring
// 2027", "graduate by Summer 2027", "in 2026 or 2027", "classes of 2023-2026",
// "within 12 months of the program starting on 09/2026", and exclusions like
// "do not apply if you are graduating in 2026". This reads them into a
// month-level window so a candidate inside it is not penalized for a degree
// still in progress, and one outside it is.
//
// Deterministic, used by both the regex and the LLM job-signal paths.

export type GradWindow = {
  from: string | null // "YYYY-MM", inclusive
  to: string | null // "YYYY-MM", inclusive
  excludedYears: number[]
  line: string
}

export type GradFit =
  | { kind: "inside" }
  | { kind: "outside"; months: number }
  | { kind: "excluded"; year: number }
  | { kind: "unknown" }

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
}
// [first month, last month] a season covers, as graduation timing.
const SEASONS: Record<string, [number, number]> = {
  spring: [1, 5], summer: [6, 8], fall: [9, 12], autumn: [9, 12], winter: [12, 12],
}

const MONTH_RX = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?"
const DATE_RX = new RegExp(
  `\\b(?:(${MONTH_RX}|spring|summer|fall|autumn|winter)\\s+(?:of\\s+)?)?(20\\d{2})\\b|\\b(\\d{1,2})/(20\\d{2})\\b`,
  "gi",
)
const GRAD_CUE = /\b(graduat\w*|grads?|class(?:es)? of|degree (?:completion|conferral))\b/i
const EXCLUSION = /\b(do not apply|don't apply|not eligible|ineligible|excluding|exclude[sd]?|except)\b[^.;()]*/gi
const START_CUE = /\b(start(?:ing|s)?|begin(?:ning|s)?|commenc\w*)\b[^.;]{0,25}$/i

// Open-ended dates (DEF-075, C028): "December 2027 or later" is an earliest
// date with no end, "May 2028 or earlier" a latest one.
const OPEN_LATER_AFTER = /^\s*,?\s*\(?(?:(?:or|and)\s+(?:later|after|beyond|thereafter|onwards?)|onwards?)\b/i
const OPEN_LATER_BEFORE = /\b(?:no earlier than|not (?:before|earlier than)|(?:on or )?after)\s*$/i
const OPEN_EARLIER_AFTER = /^\s*,?\s*\(?(?:or|and)\s+(?:earlier|before|sooner|prior)\b/i

type Span = { from: number; to: number; at: number } // months since year 0

const ym = (y: number, m: number) => y * 12 + (m - 1)
export const fmtYm = (n: number) => `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, "0")}`
const parseYm = (s: string) => ym(Number(s.slice(0, 4)), Number(s.slice(5, 7)))

function datesIn(text: string, skipStartDates = true): Span[] {
  const out: Span[] = []
  for (const m of text.matchAll(DATE_RX)) {
    if (skipStartDates && START_CUE.test(text.slice(0, m.index))) continue // a start date, not a graduation date
    if (m[4]) {
      const mo = Number(m[3])
      if (mo >= 1 && mo <= 12) out.push({ from: ym(+m[4], mo), to: ym(+m[4], mo), at: m.index! })
      continue
    }
    const y = Number(m[2])
    const word = (m[1] || "").toLowerCase()
    if (SEASONS[word]) {
      const [a, b] = SEASONS[word]
      out.push({ from: ym(y, a), to: ym(y, b), at: m.index! })
    } else if (word) {
      const mo = MONTHS[word.slice(0, 4)] ?? MONTHS[word.slice(0, 3)]
      out.push({ from: ym(y, mo), to: ym(y, mo), at: m.index! })
    } else {
      out.push({ from: ym(y, 1), to: ym(y, 12), at: m.index! })
    }
  }
  return out
}

function lines(text: string): string[] {
  return text.split(/\n+|(?<=[.!?])\s+(?=[A-Z])/).map((l) => l.trim()).filter(Boolean)
}

export function parseGradWindow(jobText: string): GradWindow | null {
  for (const raw of lines(jobText || "")) {
    if (!GRAD_CUE.test(raw)) continue
    // "May 2026 Graduates are eligible to apply" widens who may apply; it is
    // not a window.
    if (/\bgraduates?\s+(?:are|is)\s+(?:also\s+)?(?:eligible|welcome)/i.test(raw)) continue

    const excludedYears: number[] = []
    let line = raw.replace(EXCLUSION, (clause) => {
      if (GRAD_CUE.test(clause)) {
        for (const d of datesIn(clause)) {
          for (let y = Math.floor(d.from / 12); y <= Math.floor(d.to / 12); y++) excludedYears.push(y)
        }
      }
      return " "
    })

    // Only dates after the first graduation cue count ("internship in summer
    // 2026 ... graduating in 2027" keeps only 2027).
    const cue = line.match(GRAD_CUE)
    if (!cue) {
      if (excludedYears.length) return { from: null, to: null, excludedYears, line: raw }
      continue
    }
    line = line.slice(cue.index)
    const relative = line.match(/\bwithin\s+(\d{1,2}|six|twelve)\s+months\b/i)
    if (relative) {
      // "within 12 months of the program starting on 09/2026": the start date is the anchor.
      const anchor = datesIn(line, false)
      if (anchor.length === 1) {
        const n = /^\d+$/.test(relative[1]) ? Number(relative[1]) : relative[1].toLowerCase() === "six" ? 6 : 12
        return { from: fmtYm(anchor[0].from - n), to: fmtYm(anchor[0].to), excludedYears, line: raw }
      }
    }

    const dates = datesIn(line)
    if (!dates.length) {
      if (excludedYears.length) return { from: null, to: null, excludedYears, line: raw }
      continue
    }

    // Dates listed before the open-ended one belong to it ("May 2027, December
    // 2027 or later"); dates after it are something else (the programme's own).
    const tail = (d: Span) => line.slice(d.at).replace(DATE_RX, (m, ...a) => (a[a.length - 2] === 0 ? "" : m))
    const later = dates.findIndex((d) => OPEN_LATER_AFTER.test(tail(d)) || OPEN_LATER_BEFORE.test(line.slice(0, d.at)))
    if (later >= 0) {
      return { from: fmtYm(Math.min(...dates.slice(0, later + 1).map((d) => d.from))), to: null, excludedYears, line: raw }
    }
    const earlier = dates.findIndex((d) => OPEN_EARLIER_AFTER.test(tail(d)))
    if (earlier >= 0) {
      return { from: null, to: fmtYm(Math.max(...dates.slice(0, earlier + 1).map((d) => d.to))), excludedYears, line: raw }
    }

    if (dates.length === 1) {
      const d = dates[0]
      // "graduate by Summer 2027" / "no later than" / "prior to": an upper bound only.
      const before = line.slice(0, d.at)
      if (/\b(by|no later than|prior to|before)\s*$/i.test(before)) {
        return { from: null, to: fmtYm(d.to), excludedYears, line: raw }
      }
      // One stated date ("anticipated graduation date of May 2027") means that
      // graduating class: read it as the whole year, not the exact month.
      const y = Math.floor(d.from / 12)
      return { from: fmtYm(ym(y, 1)), to: fmtYm(ym(y, 12)), excludedYears, line: raw }
    }

    // Two or more dates: a range or a list ("between X and Y", "X or Y",
    // "classes of 2023-2026"). The window spans them all.
    const from = Math.min(...dates.map((d) => d.from))
    const to = Math.max(...dates.map((d) => d.to))
    return { from: fmtYm(from), to: fmtYm(to), excludedYears, line: raw }
  }
  return null
}

// Wording that says the posting is for current students or new graduates, with
// or without a date. A candidate still finishing a degree is the audience here,
// not a risk.
const STUDENT_RX =
  /\b(rising (?:junior|senior|sophomore)s?|current(?:ly)? (?:enrolled|undergraduates?|students?|seniors?|juniors?)|currently pursuing|actively pursuing|pursuing (?:a|an|your) (?:bachelor|undergraduate|degree)|recent (?:college )?graduates?|new grads?|graduating seniors?|final[- ]year students?|expected graduation|anticipated graduation|on track to graduate|undergraduate students?)\b/i

export function postingTargetsStudents(jobText: string, window: GradWindow | null): boolean {
  if (window && (window.from || window.to)) return true
  return STUDENT_RX.test(jobText || "")
}

// Where the candidate's graduation date falls against the window. profileGrad
// is "YYYY-MM" when the month is known; else gradYear covers the whole year.
export function gradFit(window: GradWindow | null, profileGrad: string | null, gradYear: number | null): GradFit {
  if (!window) return { kind: "unknown" }
  let lo: number, hi: number
  if (profileGrad && /^\d{4}-\d{2}/.test(profileGrad)) lo = hi = parseYm(profileGrad)
  else if (gradYear) { lo = ym(gradYear, 1); hi = ym(gradYear, 12) }
  else return { kind: "unknown" }

  const y = Math.floor(lo / 12)
  if (lo === hi && window.excludedYears.includes(y)) return { kind: "excluded", year: y }
  if (lo !== hi && window.excludedYears.includes(y)) return { kind: "excluded", year: y }

  if (!window.from && !window.to) return { kind: "unknown" }
  const from = window.from ? parseYm(window.from) : -Infinity
  const to = window.to ? parseYm(window.to) : Infinity
  if (hi < from) return { kind: "outside", months: from - hi }
  if (lo > to) return { kind: "outside", months: lo - to }
  return { kind: "inside" }
}

// One read of the graduation screen for scoring and the gate. A parsed window
// wins. A bare gradYearHint (the LLM path's single year) keeps the old rule:
// two or more years apart is a mismatch, the same year is inside.
export const GRAD_GATE_MONTHS = 6

export function gradScreen(
  job: { gradWindow?: GradWindow | null; gradYearHint: number | null },
  profile: { gradDate?: string | null; gradYear: number | null },
): GradFit {
  if (job.gradWindow) return gradFit(job.gradWindow, profile.gradDate ?? null, profile.gradYear)
  if (job.gradYearHint !== null && profile.gradYear !== null) {
    const delta = Math.abs(profile.gradYear - job.gradYearHint)
    if (delta === 0) return { kind: "inside" }
    if (delta >= 2) return { kind: "outside", months: delta * 12 }
  }
  return { kind: "unknown" }
}

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
export const monthLabel = (s: string) => `${MONTH_NAMES[Number(s.slice(5, 7)) - 1]} ${s.slice(0, 4)}`

export function windowLabel(job: { gradWindow?: GradWindow | null; gradYearHint: number | null }): string {
  const w = job.gradWindow
  const fmt = monthLabel
  if (w?.from && w?.to) return `between ${fmt(w.from)} and ${fmt(w.to)}`
  if (w?.to) return `by ${fmt(w.to)}`
  if (w?.from) return `from ${fmt(w.from)}`
  if (w?.excludedYears.length) return `not in ${w.excludedYears.join(" or ")}`
  return `around ${job.gradYearHint}`
}
