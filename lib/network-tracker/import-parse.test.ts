#!/usr/bin/env tsx
// Header-row detection for the contacts import. Pure, so no file and no database.
// Run: npx tsx lib/network-tracker/import-parse.test.ts

import { detectHeaderRow, parseFile } from "./import-parse"
import { readFileSync } from "fs"
import { join } from "path"
import { guessMapping } from "./import-fields"

let pass = 0
let fail = 0
function check(label: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (ok) pass++
  else fail++
  console.log(`${ok ? "✓" : "✗"} ${label}${ok ? "" : `\n    got  ${JSON.stringify(got)}\n    want ${JSON.stringify(want)}`}`)
}

// The client networking workbook's Contacts tab, laid out exactly as Jasyn
// Altchek's was on 2026-12-11: 15 headers, most rows leaving "Something in
// Common", "Alum" and "Touch 1 ready?" blank, an alum row with every cell but
// the last filled, and one LinkedIn URL over 40 characters. People are made up.
const HEADERS = [
  "Company", "First Name", "Last Name", "Title", "Email", "LinkedIn", "Domain", "Segment",
  "Message Set", "Priority", "Something in Common", "Alum", "Preferred Channel", "Email Status", "Touch 1 ready?",
]
const plain = (first: string, last: string, linkedin: string) => [
  "Coral Sharks", first, last, "Manager", `${last.toLowerCase()}@coralsharks.com`, linkedin,
  "coralsharks.com", "Florida Teams", "Florida Teams Leader", "A", "", "", "Email", "Valid", "",
]
const alum = (first: string, last: string) => [
  "Coral Sharks", first, last, "VP, Strategy", `${last.toLowerCase()}@coralsharks.com`, `https://www.linkedin.com/in/${last}/`,
  "coralsharks.com", "Florida Teams", "Alum", "A", "UF", "Yes", "Email", "Valid", "",
]
const workbook = [
  HEADERS,
  plain("Dana", "Ruiz", "https://www.linkedin.com/in/dana-ruiz-0423b4a1234567"), // > 40 chars
  plain("Sam", "Okafor", "https://www.linkedin.com/in/samokafor-x"),
  plain("Lee", "Park", "https://www.linkedin.com/in/leepark"),
  alum("Rae", "Moreno"),
  alum("Kit", "Vance"),
  plain("Ana", "Holt", "https://www.linkedin.com/in/ana-holt-651693b7aa1234"),
  plain("Jo", "Bram", "https://www.linkedin.com/in/jobram"),
]

check("workbook: header is row 1, not the fully-filled alum row", detectHeaderRow(workbook), 0)
const mapping = guessMapping(workbook[detectHeaderRow(workbook)])
check("workbook: first and last name map", [mapping[1], mapping[2]], ["first_name", "last_name"])

// The same tab with a title line and a blank row above the headers.
check("title line above: still finds the headers", detectHeaderRow([["Jasyn's networking list"], [], ...workbook]), 2)

// Headers nobody's synonym table knows: the shape rules still decide.
check(
  "unknown headers: shape still picks the header",
  detectHeaderRow([["Who", "Where", "Role"], ["Dana Ruiz", "Coral Sharks", "Manager"], ["Sam Okafor", "Coral Sharks", "Director"]]),
  0,
)

// A workbook saved by openpyxl 3.1.5, the way build_signal_workbook.py saves
// one: every text cell an inline string, and Dana's blank LinkedIn saved as
// <c r="E2" t="inlineStr" /> with no text. read-excel-file threw on that cell
// ("Couldn't read inline string cell value"), which was the "unusual
// spreadsheet format" error on 2026-12-15..18. People are made up.
const FIXTURE = join(__dirname, "__fixtures__", "openpyxl-empty-inline.xlsx")

async function fileTests() {
  try {
    const { sheets, grid } = await parseFile(readFileSync(FIXTURE), "contacts.xlsx", "Contacts")
    check("openpyxl empty inline cell: sheets read", sheets, ["Read Me", "Contacts"])
    check("openpyxl empty inline cell: rows read, the blank stays blank", grid.slice(1), [
      ["Coral Sharks", "Dana", "Ruiz", "dana@coralsharks.com", ""],
      ["Coral Sharks", "Sam", "Okafor", "sam@coralsharks.com", "https://www.linkedin.com/in/sam-okafor/"],
    ])
  } catch (e) {
    check("openpyxl empty inline cells: parses", String(e), "no error")
  }
}

fileTests().then(() => {
  console.log(`\n${pass} passed, ${fail} failed`)
  if (fail) process.exit(1)
})
