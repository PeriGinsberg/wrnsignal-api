// lib/network-tracker/company-similarity.ts
// Does a company name in an import look like one already on the board? Used
// only to SUGGEST a match in the import preview: the coach decides, and a
// decision is saved as an alias (company-aliases in import-resolve.ts). Never
// used to match silently; matching on a guess is what filed Gillian Faski's
// NC State and UNC contacts under the wrong companies.
//
// Similar means: once case, punctuation, word order and filler words ("The",
// "Inc", "of") are set aside, every word of the shorter name is in the longer
// one, where a word may also be an abbreviation ("U" for University) or the
// initials of several words ("UNC" for University of North Carolina, "NC" for
// North Carolina). At least one of those words has to say something: "State"
// or "University" alone matches half the board.

// Words that do not tell one company from another and are dropped.
const FILLER = new Set(["the", "inc", "llc", "ltd", "co", "corp", "corporation", "company", "of", "at", "and", "a", "an", "for", "in", "on"])

// Common short forms, read as the full word.
const SHORT_FORMS: Record<string, string> = {
  u: "university", univ: "university", uni: "university",
  ctr: "center", cntr: "center", centre: "center",
  dept: "department", intl: "international", natl: "national",
  assoc: "association", assn: "association", inst: "institute",
  mgmt: "management", svcs: "services", tech: "technology",
}

// Real words, but on their own they are not evidence of the same company.
const GENERIC = new Set([
  "university", "college", "school", "state", "center", "department", "institute", "international",
  "national", "association", "foundation", "group", "partners", "services", "solutions", "health",
  "hospital", "agency", "media", "marketing", "consulting", "management", "technology", "global",
  "america", "american", "north", "south", "east", "west", "new", "city", "county", "office",
])

export function companyWords(name: string): string[] {
  return (name ?? "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['’]/g, "")
    .split(/[^a-z0-9]+/)
    .map((w) => SHORT_FORMS[w] ?? w)
    .filter((w) => w && !FILLER.has(w))
}

/** Is `word` the initials of two or more consecutive words of `words`? */
function initialsOfRun(word: string, words: string[]): boolean {
  if (word.length < 2) return false
  for (let i = 0; i + word.length <= words.length; i++) {
    let ok = true
    for (let k = 0; k < word.length; k++) {
      if (words[i + k][0] !== word[k]) { ok = false; break }
    }
    if (ok) return true
  }
  return false
}

/** Every word of `short` is found in `long`; at least one that says something. */
function covers(short: string[], long: string[]): boolean {
  if (!short.length) return false
  const longSet = new Set(long)
  let telling = false
  for (const w of short) {
    if (longSet.has(w)) {
      if (!GENERIC.has(w)) telling = true
    } else if (initialsOfRun(w, long)) {
      telling = true
    } else {
      return false
    }
  }
  return telling
}

/** Two company names that probably mean the same company. Exact-equal names
 *  are the caller's business (they match without asking). */
export function similarCompanyName(a: string, b: string): boolean {
  const x = companyWords(a)
  const y = companyWords(b)
  if (!x.length || !y.length) return false
  return x.length <= y.length ? covers(x, y) || covers(y, x) : covers(y, x) || covers(x, y)
}
