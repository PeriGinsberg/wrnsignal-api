// Run: npx tsx lib/intel/regions.test.ts
//
// The region filter's reading of places (lib/intel/regions.ts), on the
// spellings found on prod (tests/intel/probe-regions.ts, 2026-12-04).

import { cityST, jobMetros, jobRegions, metrosOfPlace, regionsOfPlace } from "./regions"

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

console.log("\nMetros")
for (const [s, want] of [
  ["New York, NY", ["NYC area"]], ["NYC", ["NYC area"]], ["NY, NY", ["NYC area"]], ["New York, NY (+1 other)", ["NYC area"]],
  ["Jersey City, NJ", ["NYC area"]], ["Hoboken", ["NYC area"]], ["Morris Twp, NJ", ["NYC area"]], ["Stamford, CT", ["NYC area"]],
  ["Cambridge, MA", ["Boston"]], ["Boston", ["Boston"]], ["philly", ["Philadelphia"]], ["Wilmington, DE", ["Philadelphia"]],
  ["Washington, DC", ["DC area"]], ["Washington DC", ["DC area"]], ["Arlington, VA", ["DC area"]], ["Arlington, TX", ["Dallas"]],
  ["Miami", ["Miami / South Florida"]], ["Hallandale Beach, FL", ["Miami / South Florida"]], ["15701 SW 29th St, Miramar, FL, 33027, US", ["Miami / South Florida"]],
  ["Atlanta", ["Atlanta"]], ["Buffalo Grove, IL", ["Chicago"]], ["Houston, TX", ["Houston"]], ["Pasadena, CA", ["LA"]], ["Pasadena, TX", ["Houston"]],
  ["Los Angeles", ["LA"]], ["San Francisco Bay Area", ["SF Bay Area"]], ["Palo Alto, CA", ["SF Bay Area"]], ["Bellevue, WA", ["Seattle"]],
  ["Broomfield, CO", ["Denver"]], ["Boston/washington", ["Boston", "DC area"]],
  ["Buffalo, NY", []], ["Orlando, FL", []], ["Remote", []], ["Pasadena", []], ["", []],
] as [string, string[]][]) ok(`metro "${s}"`, metrosOfPlace(s), want)
ok("a job's metros from Claude's cities and its saved location", jobMetros({ ai_cities: ["Chicago, IL", "Seattle, WA"], location: "NYC" }), ["NYC area", "Chicago", "Seattle"])

console.log("\nCity, ST")
for (const [s, want] of [
  ["New York, New York, United States", "New York, NY"], ["New York, NY (55th St)", "New York, NY"], ["Rockville, MD", "Rockville, MD"],
  ["NYC - 1211 Ave of the Americas", "New York, NY"], ["US-NY-New York", "New York, NY"], ["USA - New Jersey - Rahway", "Rahway, NJ"],
  ["Chicago", "Chicago, IL"], ["Boston, MA, US", "Boston, MA"], ["chicago, il", "Chicago, IL"], ["Remote - US", "Remote"], ["US - Remote", "Remote"],
  ["London, United Kingdom", "London, United Kingdom"], ["Boston-888 Boylston Corp", "Boston-888 Boylston Corp"], ["Washington", "Washington"],
  ["Washington, DC", "Washington, DC"], ["Pasadena", "Pasadena"], ["New York", "New York, NY"], ["New York, One Manhattan West, Corp", "New York, NY"],
  ["Atlanta, Georgia, United States; Boston, Massachusetts, United States", "Atlanta, GA"], ["New York, NEW YORK", "New York, NY"],
] as [string, string][]) ok(`cityST "${s}"`, cityST(s), want)

if (failures) { console.error(`\n${failures} failed`); process.exit(1) }
console.log("\nall passed")
