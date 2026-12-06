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
// Metros (the Metro filter) are at the end: 13 metro areas by city list.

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

// ── City, ST (cleanup step 4, Peri 2026-12-06) ────────────────────────────────
// Job boards write places many ways: "New York, New York, United States",
// "US-NY-New York", "USA - New Jersey - Rahway", "New York, NY (55th St)",
// "NYC - 1211 Ave of the Americas". cityST turns a US place it can read into
// "City, ST", a remote one into "Remote", and leaves anything else as written.
const CITY_NAME: Record<string, string> = {
  nyc: "New York", "new york city": "New York", manhattan: "New York", "washington dc": "Washington", "washington d c": "Washington",
  dc: "Washington", la: "Los Angeles", philly: "Philadelphia", "san francisco bay area": "San Francisco", "bay area": "San Francisco",
}
const stateCode = (s: string): string | null => {
  const t = s.trim().toUpperCase()
  if (/^[A-Z]{2}$/.test(t) && STATE_REGION.has(t)) return t
  return STATE_NAMES[squash(t)] ?? null
}
const titleCase = (s: string) => s.replace(/\S+/g, (w) => (w === w.toLowerCase() ? w[0].toUpperCase() + w.slice(1) : w))
const cityName = (c: string): string | null => {
  const t = c.replace(/\s+/g, " ").trim()
  if (!t || /\d/.test(t) || US_WORDS.has(squash(t))) return null
  return CITY_NAME[squash(t)] ?? titleCase(t)
}

export function cityST(place: string | null | undefined): string | null {
  const all = (place ?? "").replace(/\s+/g, " ").trim()
  if (!all) return null
  // A list of places keeps the first, as the tagger fills location from ai_cities[0].
  const raw = all.split(";")[0].trim()
  if (squash(raw) === "new york") return "New York, NY" // a job "in New York" is the city
  if (/^(remote|anywhere)\b/i.test(raw) || /^(us|usa|united states)\W+remote$/i.test(raw)) return "Remote"
  const s = raw.replace(/\s*\([^)]*\)\s*/g, " ").trim() // "(55th St)", "(+1 other)"
  // "US-NY-New York", "USA - New Jersey - Rahway": country, state, city
  const dashed = s.split(/\s*-+\s*/)
  if (dashed.length === 3 && US_WORDS.has(squash(dashed[0]))) {
    const st = stateCode(dashed[1]), city = cityName(dashed[2])
    if (st && city) return `${city}, ${st}`
  }
  // "City, State[, United States]"
  const parts = s.split(",").map((p) => p.trim()).filter(Boolean)
  if ((parts.length === 2 || (parts.length === 3 && US_WORDS.has(squash(parts[2]))))) {
    const st = stateCode(parts[1]), city = cityName(parts[0])
    if (st && city) return `${city}, ${st}`
  }
  // a known city alone, or before " - <address or office>" or ", <address>"
  const head = squash(s.split(/\s+-\s+|,/)[0]).replace(/^new york$/, "new york city")
  if (CITY_STATE[head] && !["washington", "washington state", "la"].includes(head)) return `${cityName(head)}, ${CITY_STATE[head]}`
  return raw
}

// ── metros (Peri, 2026-12-04) ─────────────────────────────────────────────────
// The 13 metro areas of the Metro filter. A place is in a metro when its city
// and state are on that metro's list (the core city and the suburbs and nearby
// cities saved jobs actually name), or, for the DC area, when the state is DC.
// A city on no list gives no metro: never guessed from the state alone. LA
// includes Orange County (Irvine, Newport Beach, Santa Ana).
export const METROS = [
  "NYC area", "Boston", "Philadelphia", "DC area", "Miami / South Florida", "Atlanta", "Chicago",
  "Dallas", "Houston", "LA", "SF Bay Area", "Seattle", "Denver",
] as const
export type Metro = (typeof METROS)[number]

const METRO_CITIES: Record<Metro, Record<string, string[]>> = {
  "NYC area": {
    NY: ["new york", "new york city", "nyc", "ny", "manhattan", "brooklyn", "bronx", "queens", "staten island", "long island city",
      "white plains", "yonkers", "harrison", "rye", "purchase", "tarrytown", "mineola", "floral park", "garden city", "melville",
      "hauppauge", "valhalla", "armonk", "new rochelle", "great neck", "jericho", "uniondale", "elmsford", "port washington", "farmingdale",
      "long island"],
    NJ: ["jersey city", "new jersey city", "hoboken", "newark", "morristown", "morris twp", "morris township", "parsippany", "montvale",
      "edison", "new brunswick", "piscataway", "iselin", "florham park", "short hills", "summit", "paramus", "secaucus", "weehawken",
      "fort lee", "east rutherford", "whippany", "basking ridge", "bridgewater", "berkeley heights", "clark", "woodbridge", "red bank",
      "holmdel", "hackensack", "livingston", "roseland", "rahway", "kenilworth", "harrison", "princeton", "branchburg", "mahwah", "avenel",
      "raritan", "madison"],
    CT: ["stamford", "greenwich", "norwalk"],
  },
  Boston: { MA: ["boston", "cambridge", "somerville", "waltham", "burlington", "quincy", "newton", "needham", "lexington", "woburn",
    "framingham", "brookline", "medford", "bedford", "wellesley", "braintree", "canton", "watertown", "marlborough", "chelsea", "east boston",
    "andover", "raynham", "mansfield"] },
  Philadelphia: {
    PA: ["philadelphia", "philly", "king of prussia", "conshohocken", "west conshohocken", "wayne", "malvern", "radnor", "bala cynwyd",
      "plymouth meeting", "horsham", "blue bell", "fort washington", "exton", "media", "newtown square", "west chester"],
    NJ: ["camden", "cherry hill", "mount laurel", "moorestown"],
    DE: ["wilmington"],
  },
  "DC area": {
    VA: ["arlington", "alexandria", "mclean", "reston", "tysons", "tysons corner", "herndon", "fairfax", "falls church", "chantilly", "vienna", "sterling"],
    MD: ["bethesda", "rockville", "silver spring", "gaithersburg", "college park", "chevy chase", "north bethesda", "hyattsville", "clarksburg"],
  },
  "Miami / South Florida": { FL: ["miami", "miami beach", "miami gardens", "miramar", "fort lauderdale", "hollywood", "hallandale beach",
    "boca raton", "west palm beach", "palm beach", "delray beach", "coral gables", "doral", "aventura", "plantation", "sunrise",
    "pembroke pines", "weston", "jupiter", "pompano beach", "deerfield beach", "coral springs", "davie", "palm beach gardens", "boynton beach",
    "dania beach", "parkland", "north miami", "sunny isles beach"] },
  Atlanta: { GA: ["atlanta", "alpharetta", "marietta", "sandy springs", "decatur", "duluth", "kennesaw", "roswell", "norcross", "smyrna", "peachtree corners"] },
  Chicago: { IL: ["chicago", "evanston", "oak brook", "oakbrook", "oakbrook terrace", "schaumburg", "naperville", "deerfield", "downers grove",
    "northbrook", "lake forest", "buffalo grove", "itasca", "rosemont", "des plaines", "skokie", "lombard", "glenview", "arlington heights",
    "hoffman estates", "elk grove village", "oak park", "lincolnshire", "northfield", "bannockburn", "elmhurst", "bellwood", "lake county",
    "batavia", "romeoville", "winnetka", "riverwoods"] },
  Dallas: { TX: ["dallas", "fort worth", "plano", "irving", "frisco", "richardson", "arlington", "addison", "mckinney", "grapevine", "las colinas", "southlake"] },
  Houston: { TX: ["houston", "the woodlands", "sugar land", "katy", "spring", "pasadena", "pearland"] },
  LA: { CA: ["los angeles", "la", "santa monica", "burbank", "glendale", "pasadena", "culver city", "el segundo", "long beach", "beverly hills",
    "west hollywood", "hollywood", "torrance", "playa vista", "marina del rey", "studio city", "universal city", "venice", "manhattan beach",
    "hawthorne", "irvine", "newport beach", "santa ana", "costa mesa", "anaheim"] },
  "SF Bay Area": { CA: ["san francisco", "sf", "san francisco bay area", "bay area", "oakland", "berkeley", "san jose", "palo alto", "mountain view",
    "menlo park", "sunnyvale", "redwood city", "santa clara", "cupertino", "south san francisco", "san mateo", "emeryville", "fremont",
    "foster city", "burlingame", "san bruno", "milpitas", "silicon valley"] },
  Seattle: { WA: ["seattle", "bellevue", "redmond", "kirkland", "tacoma", "everett", "bothell", "renton", "auburn"] },
  Denver: { CO: ["denver", "boulder", "aurora", "englewood", "broomfield", "lakewood", "littleton", "golden", "greenwood village", "centennial", "louisville"] },
}
const METRO_OF = new Map<string, Metro>()
for (const m of METROS) for (const [st, cities] of Object.entries(METRO_CITIES[m])) for (const c of cities) METRO_OF.set(`${c}|${st}`, m)

/** Metros of one written place: one of its comma parts (normally the first) and its state must be on a metro's list. */
export function metrosOfPlace(place: string | null | undefined): Metro[] {
  const s = (place ?? "").trim()
  if (!s) return []
  const out = new Set<Metro>()
  for (const part of s.split(/\/|;|\bor\b|\+/)) {
    if (!part.trim() || isRemote(part)) continue
    const st = stateOf(part)
    if (!st) continue
    if (st === "DC") { out.add("DC area"); continue }
    // the city is usually first; a street address puts it later ("15701 SW 29th St, Miramar, FL")
    // after the first part, a bare state code is the state, not a city ("Buffalo, NY" is not "NY, NY")
    const segs = part.split(",").filter((seg, i) => i === 0 || !/^\s*[A-Za-z]{2}\s*$/.test(seg))
    const m = segs.map((seg) => METRO_OF.get(`${squash(seg)}|${st}`)).find(Boolean)
    if (m) out.add(m)
  }
  return METROS.filter((m) => out.has(m))
}

/** Every metro a saved job is in, from its Claude cities and its saved location. */
export function jobMetros(j: { ai_cities: string[] | null; location: string | null }): Metro[] {
  const out = new Set<Metro>()
  for (const c of [...(j.ai_cities ?? []), j.location ?? ""]) for (const m of metrosOfPlace(c)) out.add(m)
  return METROS.filter((m) => out.has(m))
}
