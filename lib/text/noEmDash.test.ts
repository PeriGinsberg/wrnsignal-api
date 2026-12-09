#!/usr/bin/env tsx
// Run: npx tsx lib/text/noEmDash.test.ts
import { noEmDashes, noEmDashesDeep } from "./noEmDash"

let pass = 0
let fail = 0
function eq(label: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}`)
  if (!ok) console.log("      got ", JSON.stringify(got), "\n      want", JSON.stringify(want))
  ok ? pass++ : fail++
}

// The two Why bullets from the preview, 2026-12-09.
eq("unspaced, mid-sentence", noEmDashes("You built social media—the exact work this role needs."), "You built social media, the exact work this role needs.")
eq("unspaced, before a verb", noEmDashes("Grow the followers—reporting on clicks and views."), "Grow the followers, reporting on clicks and views.")
eq("spaced", noEmDashes("Your recaps — 20+ of them — show range."), "Your recaps, 20+ of them, show range.")
eq("into punctuation", noEmDashes("Lead with the stories —."), "Lead with the stories.")
eq("spaced en dash as a break", noEmDashes("Lead with the stories – they are your proof."), "Lead with the stories, they are your proof.")
eq("en dash range stays", noEmDashes("Takes 20–40 seconds, 2024–2025."), "Takes 20–40 seconds, 2024–2025.")
eq("em dash range becomes a hyphen", noEmDashes("Covered 20—40 games."), "Covered 20-40 games.")
eq("line breaks kept", noEmDashes("Dear Hiring Manager,\n\nI write—gladly.\n\nSincerely"), "Dear Hiring Manager,\n\nI write, gladly.\n\nSincerely")
eq("start of a line", noEmDashes("— Peri Ginsberg, Founder"), "Peri Ginsberg, Founder")
eq("nothing to do", noEmDashes("Plain text."), "Plain text.")
eq(
  "deep, with a skipped key",
  noEmDashesDeep({ after: "A—B", before: "Resume — line", list: ["x—y"], n: 3, sev: "high" }, new Set(["before"])),
  { after: "A, B", before: "Resume — line", list: ["x, y"], n: 3, sev: "high" },
)

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
