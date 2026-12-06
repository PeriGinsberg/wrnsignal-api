// Run: npx tsx lib/intel/export.test.ts
//
// "Export for Erin" rows (lib/intel/export.ts) on made-up companies and contacts.

import { CONTACT_HEADER, cell, exportDay, exportRows, website } from "./export"

let failures = 0
function ok(label: string, cond: boolean, detail?: unknown) {
  if (!cond) { failures++; console.error(`  FAIL  ${label}`, detail ?? "") }
  else console.log(`  ok    ${label}`)
}

const now = Date.parse("2026-12-06T12:00:00Z")
const ago = (days: number) => new Date(now - days * 86_400_000).toISOString()
const ct = (id: string, company_id: string, first: string, last: string, x: Record<string, string | null> = {}) =>
  ({ id, company_id, first_name: first, last_name: last, title: null, email: null, linkedin_url: null, ...x })

const r = exportRows({
  now,
  companies: [
    { id: "a", name: "Acme Corp, Inc.", industry_tags: ["Tech", "Media"], domain: "acme.com" },
    { id: "b", name: "Beta LLC", industry_tags: null, domain: null },
  ],
  metros: new Map([["a", ["New York", "Boston"]]]),
  contacts: [
    ct("k2", "a", "Zoe", "Young", { title: "VP", email: "zoe@acme.com", linkedin_url: "https://linkedin.com/in/zoe" }),
    ct("k1", "a", "Al", "Adams"),
    ct("k3", "b", "Bo", "Brown", { title: "N/A", email: "null", linkedin_url: "None" }),
    ct("k9", "zzz", "Not", "Exported"),
  ],
  gives: new Map([["k2", [ago(80), ago(10), ago(200)]], ["k1", [ago(5)]]]),
})

ok("one company row per company, in the order given, contacts or not", r.companies.length === 2 && r.companies[0][0] === "Acme" && r.companies[1][0] === "Beta", r.companies)
ok("industry and metro joined, website from the domain", r.companies[0][1] === "Tech, Media" && r.companies[0][2] === "New York, Boston" && r.companies[0][3] === "https://acme.com", r.companies[0])
ok("no tags, metros or domain: blank cells", r.companies[1][1] === "" && r.companies[1][2] === "" && r.companies[1][3] === "")
ok("only contacts at exported companies", r.contacts.length === 3 && !r.contacts.some((x) => x[1] === "Not"))
ok("contacts grouped by company, by last name", r.contacts.map((x) => x[2]).join() === "Adams,Young,Brown", r.contacts)
ok("row has every column", r.contacts.every((x) => x.length === CONTACT_HEADER.length))
const zoe = r.contacts[1]
ok("contact fields and company domain", zoe[3] === "VP" && zoe[4] === "zoe@acme.com" && zoe[5] === "https://linkedin.com/in/zoe" && zoe[6] === "acme.com", zoe)
ok("2 gives in 90 days: at the limit, free when the older one ages out", zoe[7] === "Yes" && zoe[8] === exportDay(new Date(now + 10 * 86_400_000).toISOString()), zoe)
ok("1 give: not at the limit, no date", r.contacts[0][7] === "No" && r.contacts[0][8] === "")
ok("no stored domain: blank", r.contacts[2][6] === "")
ok("junk values written blank", r.contacts[2].slice(3, 6).join("") === "", r.contacts[2])
ok("cell: placeholders blank, real values kept", ["None", " null ", "N/A", "n/a", "-", "undefined", ""].every((v) => cell(v) === "") && cell(null) === "" && ["Nina", "Nonestop", "Na", "Nan"].every((v) => cell(v) === v))
ok("website: https:// added unless already a web address", website("acme.com") === "https://acme.com" && website("http://x.com") === "http://x.com" && website("") === "")
ok("date reads like Dec 16, 2026", exportDay("2026-12-16T03:00:00Z") === "Dec 16, 2026")

console.log(failures ? `\n${failures} failed` : "\nall passed")
if (failures) process.exit(1)
