// lib/intel/names.ts
//
// Words that are not part of a company's name: legal forms, and "careers" /
// "jobs" from careers-site names. Shared by the sync's name cleanup
// (lib/intel/plan.ts clean) and the Company Intel display name
// (lib/intel/view.ts displayName). Kept apart from plan.ts so the browser
// bundle does not pull the sync's rules in.
export const LEGAL_WORDS = new Set(["inc", "incorporated", "llc", "ltd", "limited", "corp", "corporation", "co", "company",
  "plc", "lp", "llp", "pllc", "pc", "sa", "ag", "gmbh", "nv", "bv", "na", "usa", "us", "careers", "career", "jobs"])

// ── names that are not a company ─────────────────────────────────────────────
// What clients type or paste into the company field when they have no company
// name: placeholders, a line of the job description, a job site, a job title.
// The sync treats these like a blank name (lib/intel/plan.ts step 5): the
// employer comes from the job link if the link names one, otherwise the saved
// job is left unlinked instead of creating a company. Kept narrow: a real
// company that is wrongly matched loses its saved jobs, so every rule here was
// checked against the existing company names (tests/intel/junk-names-check.ts).
const JUNK_EXACT = new Set([
  "unknown", "unknown company", "confidential", "confidential company", "undisclosed", "company", "company name",
  "employer", "client", "our client", "hiring company", "n a", "na", "none", "null", "tbd", "tba", "test", "stealth",
  "stealth startup", "available position", "see description", "various", "multiple",
  // job categories and places typed as the company
  "international", "commerce", "clerical", "brand marketing", "marketing", "sales", "finance", "remote", "hybrid",
  "new york", "nyc", "usa", "ggg",
])
const JUNK_PATTERNS = [
  /\bunknown (company|employer|client)\b/, /\bconfidential\b/, /\bundisclosed\b/, /\bwithheld\b/, /\bnot (explicitly )?(stated|disclosed|listed|named)\b/,
  /\bname tbd\b/, /^tbd\b/, /^well known\b/, /^(company|employer|client) [a-z0-9]$/, /^(abc|xyz) company$|^company (abc|xyz)$/,
  // a labelled line of the job description: "Job title: ...", "Client Location: ..."
  // (not a bare "Experience" or "Position": "Experience Columbus" is a company)
  /^(job title|client location|company name|salary|years? of|year of|general summary|about (the role|us|the company)|what you ll do|responsibilities|requirements|qualifications)\b/,
  /^req(uisition)?( id| no)? ?\d+/, /\b(be prepared to|you will|responsible for|the program)\b/,
  // a job title, singular ("Associate", not "& Associates")
  /\b(intern|internship|analyst program|associate|analyst|coordinator|specialist)$/,
  // a job site saved as the employer ("HiringCafe: Job Search Engine"); a bare
  // "LinkedIn" or "Indeed" stays, both also hire
  // a test entry ("Test Company", "Company Test")
  /^test (company|co|employer|inc|corp|llc)$|^(company|employer) test$/,
  /^hiring ?cafe\b/,/^(linkedin|indeed|glassdoor|handshake|ziprecruiter|simplyhired|monster|wellfound)( (jobs?|job search|search engine|job board|careers))+$/,
]
/** The raw name is a placeholder, a description line, a job site or a job title, not a company. */
export function isJunkName(raw: string | null | undefined): boolean {
  const t = (raw ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()
  if (!t) return false
  if (JUNK_EXACT.has(t)) return true
  if (/[a-z]{3,}\. [A-Z][a-z]+ [a-z]/.test(raw ?? "")) return true // a sentence break: "The Commercial Real Estate business. The program"
  if (isDescription(raw ?? "")) return true
  return JUNK_PATTERNS.some((r) => r.test(t))
}
// A description in sentence case, 4+ words, everything after the first word
// lower case, ending in a generic noun: "AI-native financial data platform".
// Company names are title case ("Bank of America"); a name typed all in lower
// case, or one like "Universal parks and resorts", is left alone.
const GENERIC_END = /^(platform|company|firm|organi[sz]ation|startup|start-up|brand|business|agency|provider|employer|client|space|group|team|leader)$/
function isDescription(raw: string): boolean {
  const w = raw.replace(/\([^)]*\)/g, " ").trim().split(/\s+/).filter(Boolean)
  return w.length >= 4 && /[A-Z]/.test(w[0]) && w.slice(1).every((x) => /^[a-z][a-z-]*,?$/.test(x)) && GENERIC_END.test(w[w.length - 1])
}
