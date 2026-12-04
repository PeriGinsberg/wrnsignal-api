// lib/intel/regions.ts
//
// Region of a saved job, for the Company Intel region filter (Step 3 of
// docs/intel-tagging-plan.md). Read from two places:
//   - Claude's cities (intel_job_evidence.ai_cities), always "City, ST" or
//     "City, Country"
//   - the saved location (intel_job_evidence.location), free text a client or
//     JobFit wrote: "NYC", "Miami", "New York, NY (+1 other)", "Remote"
// US states go to the four US Census regions. A remote job is Remote, a city
// abroad is Outside the US. A place this cannot read gives no region: it is
// never guessed. A job listed in several cities is in every region they fall in.

export const REGIONS = ["Northeast", "Midwest", "South", "West", "Remote", "Outside the US"] as const
export type Region = (typeof REGIONS)[number]

const BY_REGION: Record<"Northeast" | "Midwest" | "South" | "West", string[]> = {
  Northeast: ["CT", "ME", "MA", "NH", "RI", "VT", "NJ", "NY", "PA"],
  Midwest: ["IL", "IN", "MI", "OH", "WI", "IA", "KS", "MN", "MO", "NE", "ND", "SD"],
  South: ["DE", "DC", "FL", "GA", "MD", "NC", "SC", "VA", "WV", "AL", "KY", "MS", "TN", "AR", "LA", "OK", "TX"],
  West: ["AZ", "CO", "ID", "MT", "NV", "NM", "UT", "WY", "AK", "CA", "HI", "OR", "WA"],
}
const STATE_REGION = new Map<string, Region>(Object.entries(BY_REGION).flatMap(([r, codes]) => codes.map((c) => [c, r as Region])))

const STATE_NAMES: Record<string, string> = {
  alabama: "AL", alaska: "AK", arizona: "AZ", arkansas: "AR", california: "CA", colorado: "CO", connecticut: "CT", delaware: "DE",
  florida: "FL", georgia: "GA", hawaii: "HI", idaho: "ID", illinois: "IL", indiana: "IN", iowa: "IA", kansas: "KS", kentucky: "KY",
  louisiana: "LA", maine: "ME", maryland: "MD", massachusetts: "MA", michigan: "MI", minnesota: "MN", mississippi: "MS",
  missouri: "MO", montana: "MT", nebraska: "NE", nevada: "NV", "new hampshire": "NH", "new jersey": "NJ", "new mexico": "NM",
  "new york": "NY", "north carolina": "NC", "north dakota": "ND", ohio: "OH", oklahoma: "OK", oregon: "OR", pennsylvania: "PA",
  "rhode island": "RI", "south carolina": "SC", "south dakota": "SD", tennessee: "TN", texas: "TX", utah: "UT", vermont: "VT",
  virginia: "VA", "west virginia": "WV", wisconsin: "WI", wyoming: "WY", "district of columbia": "DC",
}

// Cities clients type without a state, from the saved locations on prod
// (tests/intel/probe-regions.ts, 2026-12-04), plus the largest US metros.
const CITY_STATE: Record<string, string> = {
  nyc: "NY", "new york city": "NY", manhattan: "NY", brooklyn: "NY", bronx: "NY", queens: "NY",
  "washington dc": "DC", "washington d c": "DC", dc: "DC", washington: "DC", "washington state": "WA",
  miami: "FL", "miami beach": "FL", "boca raton": "FL", orlando: "FL", tampa: "FL",
  chicago: "IL", "los angeles": "CA", la: "CA", "san francisco": "CA", "san francisco bay area": "CA", "bay area": "CA", "san diego": "CA",
  boston: "MA", philadelphia: "PA", philly: "PA", pittsburgh: "PA", atlanta: "GA", charlotte: "NC", greensboro: "NC", durham: "NC", raleigh: "NC",
  hoboken: "NJ", "jersey city": "NJ", "new jersey city": "NJ", newark: "NJ", seattle: "WA", denver: "CO", austin: "TX", dallas: "TX",
  houston: "TX", nashville: "TN", minneapolis: "MN", detroit: "MI", phoenix: "AZ", baltimore: "MD", "salt lake city": "UT", portland: "OR",
}

const US_WORDS = new Set(["us", "usa", "united states", "united states of america"])
const ABROAD = ["united kingdom", "uk", "england", "london", "canada", "toronto", "india", "philippines", "colombia", "mexico", "bermuda",
  "ireland", "germany", "france", "spain", "singapore", "australia", "japan", "china", "hong kong", "brazil", "netherlands", "switzerland"]

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()
const isRemote = (s: string) => /\b(remote|remore|work from home|wfh)\b/.test(squash(s))

/** The US state one place names, or null. */
function stateOf(part: string): string | null {
  const whole = squash(part)
  if (CITY_STATE[whole]) return CITY_STATE[whole]
  const code = part.match(/,\s*([A-Z]{2})\b/)?.[1]
  if (code && STATE_REGION.has(code)) return code
  const first = squash(part.split(",")[0])
  if (CITY_STATE[first]) return CITY_STATE[first]
  for (const [name, c] of Object.entries(STATE_NAMES)) if (new RegExp(`\\b${name}\\b`).test(whole)) return c
  return null
}

/**
 * Regions of one written place. `claudeCity` is true for an ai_cities entry,
 * which is always "City, ST" or "City, Country": an ending that is not a
 * state is a country, so the job is Outside the US. Free text gets Outside the
 * US only when it names a place abroad.
 */
export function regionsOfPlace(place: string | null | undefined, claudeCity = false): Region[] {
  const s = (place ?? "").trim()
  if (!s) return []
  const out = new Set<Region>()
  if (isRemote(s)) out.add("Remote")
  for (const part of s.split(/\/|;|\bor\b|\+/)) {
    if (!part.trim() || isRemote(part)) continue
    const st = stateOf(part)
    if (st) { out.add(STATE_REGION.get(st)!); continue }
    const tail = squash(part.split(",").pop() ?? "")
    if (claudeCity && tail && !US_WORDS.has(tail)) { out.add("Outside the US"); continue }
    if (ABROAD.some((a) => new RegExp(`\\b${a}\\b`).test(squash(part)))) out.add("Outside the US")
  }
  return REGIONS.filter((r) => out.has(r))
}

/** Every region a saved job is in: its Claude cities, its saved location, and Remote when the posting says remote. */
export function jobRegions(j: { ai_cities: string[] | null; location: string | null; work_mode: string | null }): Region[] {
  const out = new Set<Region>()
  for (const c of j.ai_cities ?? []) for (const r of regionsOfPlace(c, true)) out.add(r)
  for (const r of regionsOfPlace(j.location)) out.add(r)
  if (j.work_mode === "remote") out.add("Remote")
  return REGIONS.filter((r) => out.has(r))
}
