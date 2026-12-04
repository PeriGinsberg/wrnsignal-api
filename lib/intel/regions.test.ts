// Run: npx tsx lib/intel/regions.test.ts
//
// The region filter's reading of places (lib/intel/regions.ts), on the
// spellings found on prod (tests/intel/probe-regions.ts, 2026-12-04).

import { jobRegions, regionsOfPlace } from "./regions"

let failures = 0
function ok(label: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got), w = JSON.stringify(want)
  if (g !== w) { failures++; console.error(`  FAIL  ${label}: got ${g}, want ${w}`) }
  else console.log(`  ok    ${label}`)
}

console.log("\nClaude cities")
ok("City, ST", regionsOfPlace("New York, NY", true), ["Northeast"])
ok("each census region", ["Chicago, IL", "Austin, TX", "Denver, CO", "Washington, DC"].map((c) => regionsOfPlace(c, true)), [["Midwest"], ["South"], ["West"], ["South"]])
ok("City, Country is outside the US", regionsOfPlace("London, United Kingdom", true), ["Outside the US"])
ok("City, United States stays unread, not abroad", regionsOfPlace("Springfield, United States", true), [])

console.log("\nSaved locations, as typed")
for (const [s, want] of [
  ["NYC", ["Northeast"]], ["nyc", ["Northeast"]], ["New York City", ["Northeast"]], ["New York City, New York", ["Northeast"]],
  ["New York, NY (+1 other)", ["Northeast"]], ["NY, NY", ["Northeast"]], ["New York, New York, United States", ["Northeast"]],
  ["Miami", ["South"]], ["Miami?", ["South"]], ["Chicago", ["Midwest"]], ["Los Angeles", ["West"]], ["Boston", ["Northeast"]],
  ["Washington DC", ["South"]], ["Washington, D.C.", ["South"]], ["DC", ["South"]], ["philly", ["Northeast"]],
  ["San Francisco Bay Area", ["West"]], ["New Jersey", ["Northeast"]], ["Hoboken", ["Northeast"]],
  ["15701 SW 29th St, Miramar, FL, 33027, US", ["South"]], ["Boston/washington", ["Northeast", "South"]],
  ["Remote", ["Remote"]], ["Remore", ["Remote"]], ["remote", ["Remote"]], ["Bermuda?", ["Outside the US"]],
  ["United States", []], ["Springfield", []], ["", []],
] as [string, string[]][]) ok(`"${s}"`, regionsOfPlace(s), want)

console.log("\nA saved job")
ok("several cities, several regions", jobRegions({ ai_cities: ["Overland Park, KS", "Cary, NC", "Ann Arbor, MI"], location: null, work_mode: "hybrid" }), ["Midwest", "South"])
ok("saved location adds to Claude's cities", jobRegions({ ai_cities: ["Chicago, IL"], location: "NYC", work_mode: null }), ["Northeast", "Midwest"])
ok("remote work mode is Remote", jobRegions({ ai_cities: [], location: null, work_mode: "remote" }), ["Remote"])
ok("nothing known, no region", jobRegions({ ai_cities: null, location: null, work_mode: "not stated" }), [])

if (failures) { console.error(`\n${failures} failed`); process.exit(1) }
console.log("\nall passed")
