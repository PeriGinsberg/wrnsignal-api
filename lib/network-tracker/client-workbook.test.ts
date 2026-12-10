#!/usr/bin/env tsx
// The client networking workbook: Kind mapping, the message-library lookup
// chain, the workbook merge fields, relationship derivation, and tab parsing.
//
// The last block reads a REAL client workbook when CLIENT_WORKBOOK_FIXTURE
// points at one, and is skipped otherwise. Client files hold real contact data
// and stay out of the repo, so CI runs everything but that block.

import { mapWorkbookKind, mapChannel, detectClientWorkbook, parseSegments, parseMessages, validateWorkbook } from "./client-workbook"
import { resolveLibraryMessage, lookupChain, defaultKindFor, originalSubjectFrom, prefillFrom, type LibraryMessage } from "./message-library"
import { renderTemplate, classifyVariable } from "./templates"
import { relationshipFor, resolveImport, preferredChannelFor, type SourceRow } from "./import-resolve"
import { guessMapping } from "./import-fields"
import { ACTION_TYPES, isPipelineAction, IMPLIED_STAGE } from "./action-semantics"

let pass = 0, fail = 0
const ok = (l: string, c: boolean) => { c ? (pass++, console.log(`✓ ${l}`)) : (fail++, console.error(`✗ ${l}`)) }

console.log("client workbook: kinds")
ok("Touch 1/2/3 map to touch_1/2/3",
  mapWorkbookKind("Touch 1") === "touch_1" && mapWorkbookKind("touch 2") === "touch_2" && mapWorkbookKind(" Touch  3 ") === "touch_3")
ok("Recruiter maps to application_note", mapWorkbookKind("Recruiter") === "application_note")
ok("Thank-you and Thank you map to thank_you", mapWorkbookKind("Thank-you") === "thank_you" && mapWorkbookKind("Thank you") === "thank_you")
ok("SIGNAL's own key and label round-trip",
  mapWorkbookKind("touch_2") === "touch_2" && mapWorkbookKind("Recruiter note") === "application_note")
ok("an unknown kind is refused, not guessed", mapWorkbookKind("Intro") === null && mapWorkbookKind("") === null)
ok("channels: Email, LinkedIn, Linked In", mapChannel("Email") === "email" && mapChannel("LinkedIn") === "linkedin" && mapChannel("Linked In") === "linkedin" && mapChannel("SMS") === null)
ok("application_note is a known action type", ACTION_TYPES.has("application_note"))
ok("application_note is pipeline activity", isPipelineAction("application_note"))
ok("application_note implies no stage", !(("application_note") in IMPLIED_STAGE))

console.log("\nclient workbook: lookup chain")
const msg = (message_set: string, kind: LibraryMessage["kind"], channel: "email" | "linkedin" = "email", subject: string | null = null): LibraryMessage =>
  ({ message_set, channel, kind, when_label: null, subject, body: `${message_set} ${kind} ${channel}`, how_to_use: null })
const LIB: LibraryMessage[] = [
  msg("Beauty Leader", "touch_1", "email", "Duke senior, [Company]"),
  msg("Beauty Peer", "touch_1"),
  msg("All", "touch_1"),
  msg("All", "touch_2", "email", "Re: [original subject]"),
  msg("All", "application_note", "email", "Duke senior applying for [Role title] at [Company]"),
]
const SEGS = [{ name: "Beauty", default_message_set: "Beauty Leader" }]

const r1 = resolveLibraryMessage({ library: LIB, segments: SEGS, contact: { message_set: "Beauty Peer", segment: "Beauty" }, channel: "email", kind: "touch_1" })
ok("1. the contact's own set wins", r1?.set === "Beauty Peer" && r1?.matchedOn === "message_set")
const r2 = resolveLibraryMessage({ library: LIB, segments: SEGS, contact: { message_set: "", segment: "beauty" }, channel: "email", kind: "touch_1" })
ok("2. no set: the segment's default (segment matched case-insensitively)", r2?.set === "Beauty Leader" && r2?.matchedOn === "segment_default")
const r3 = resolveLibraryMessage({ library: LIB, segments: SEGS, contact: { message_set: "Nope", segment: "Nope" }, channel: "email", kind: "touch_1" })
ok("3. neither has it: All", r3?.set === "All" && r3?.matchedOn === "all")
const r4 = resolveLibraryMessage({ library: LIB, segments: SEGS, contact: { message_set: "Beauty Leader", segment: "Beauty" }, channel: "email", kind: "touch_2" })
ok("a set lacking the kind is passed over, not a dead end", r4?.set === "All")
ok("set names match case- and space-insensitively",
  resolveLibraryMessage({ library: LIB, segments: [], contact: { message_set: "  beauty   leader " }, channel: "email", kind: "touch_1" })?.set === "Beauty Leader")
ok("channel is part of the key: no LinkedIn message, no match",
  resolveLibraryMessage({ library: LIB, segments: SEGS, contact: { message_set: "Beauty Leader" }, channel: "linkedin", kind: "touch_1" }) === null)
ok("an empty library resolves nothing", resolveLibraryMessage({ library: [], segments: SEGS, contact: {}, channel: "email", kind: "touch_1" }) === null)
ok("the chain drops blanks and repeats",
  lookupChain({ message_set: "All", segment: "" }, SEGS).length === 1)

console.log("\nclient workbook: defaults")
ok("due touch_2 opens on Touch 2", defaultKindFor("touch_2") === "touch_2")
ok("due thank_you opens on Thank-you", defaultKindFor("thank_you") === "thank_you")
ok("anything else opens on Touch 1", defaultKindFor("reply") === "touch_1" && defaultKindFor(null) === "touch_1")

console.log("\nclient workbook: merge fields")
ok("[First Name] [Company] [Something in Common] are contact variables",
  ["First Name", "Company", "Something in Common", "original subject"].every((t) => classifyVariable(t) === "contact"))
ok("[Role title] stays fill-at-send", classifyVariable("Role title") === "fill")
const merged = renderTemplate("Hi [First Name], fellow [Something in Common] here. [Company] is great.", null,
  { first_name: "Priya", company_name: "Sephora", in_common: "Duke" })
ok("aliases resolve", merged.text === "Hi Priya, fellow Duke here. Sephora is great." && merged.unresolved.length === 0)
ok("aliases are case-insensitive", renderTemplate("[first  name]", null, { first_name: "Priya" }).text === "Priya")
const blank = renderTemplate("Fellow [Something in Common].", null, { first_name: "Priya" })
ok("a blank in_common is a real gap, shown as _____", blank.text === "Fellow _____." && blank.unresolved.includes("Something in Common"))
ok("the old [NAME]/[FIRM] tokens still work", renderTemplate("[NAME] at [FIRM]", null, { first_name: "A", company_name: "B" }).text === "A at B")

const ACTS = [
  { type: "touch_1", status: "draft", channel: "email", subject: "Draft subject", action_date: "2026-12-09" },
  { type: "touch_1", status: "sent", channel: "email", subject: "Duke senior, Sephora", action_date: "2026-12-01" },
  { type: "touch_1", status: "sent", channel: "linkedin", subject: null, action_date: "2026-12-05" },
]
ok("original subject: the sent email Touch 1, never a draft", originalSubjectFrom(ACTS) === "Duke senior, Sephora")
ok("original subject: Re: is stripped", originalSubjectFrom([{ type: "touch_1", status: "sent", channel: "email", subject: "Re: RE: Hello" }]) === "Hello")
ok("original subject: none sent, none", originalSubjectFrom([ACTS[0]]) === null)
const p2 = prefillFrom(LIB[3], { first_name: "Priya", company_name: "Sephora", in_common: null, original_subject: "Duke senior, Sephora" })
ok("Touch 2 subject: Re: [original subject] fills from Touch 1", p2.subject === "Re: Duke senior, Sephora")
const p3 = prefillFrom(LIB[4], { first_name: "Priya", company_name: "Sephora", in_common: null, original_subject: null })
ok("Recruiter subject keeps [Role title] for the writer",
  p3.subject === "Duke senior applying for [Role title] at Sephora" && p3.toFill.includes("Role title") && p3.unresolved.length === 0)
const p4 = prefillFrom(LIB[3], { first_name: "Priya", company_name: "Sephora", in_common: null, original_subject: null })
ok("no Touch 1 sent yet: [original subject] is a visible gap", p4.subject === "Re: _____" && p4.unresolved.includes("original subject"))

console.log("\nclient workbook: relationship and columns")
const R = (o: Partial<SourceRow>) => ({ relationship: "", alum: "", messageSet: "", ...o })
ok("Alum = Yes is affinity", relationshipFor(R({ alum: "Yes" })) === "affinity")
ok("message set Recruiter is recruiter", relationshipFor(R({ messageSet: "Recruiter" })) === "recruiter")
ok("Alum wins over Recruiter", relationshipFor(R({ alum: "yes", messageSet: "Recruiter" })) === "affinity")
ok("an explicit Relationship column wins over both", relationshipFor(R({ relationship: "Personal", alum: "Yes" })) === "personal")
ok("otherwise cold", relationshipFor(R({ alum: "No", messageSet: "Beauty Leader" })) === "cold")
ok("preferred channel normalises", preferredChannelFor("LinkedIn") === "linkedin" && preferredChannelFor("Email") === "email" && preferredChannelFor("fax") === null)

const base: SourceRow = { rowNum: 2, company: "Sephora", first: "Priya", last: "Shah", title: "VP", email: "p@sephora.com", linkedin: "", domain: "sephora.com", segment: "Beauty", priority: "A", relationship: "", additionalInfo: "" }
const one = resolveImport({ rows: [{ ...base, messageSet: "Beauty Leader", inCommon: "Duke", preferredChannel: "Email", emailStatus: "Valid" }], contacts: [], companies: [] })
const ins = one.rows[0].insert as any
ok("workbook columns reach the insert",
  ins.message_set === "Beauty Leader" && ins.in_common === "Duke" && ins.preferred_channel === "email" && ins.email_status === "valid")
const plain = resolveImport({ rows: [base], contacts: [], companies: [] }).rows[0].insert as any
ok("a plain list writes none of them", !("message_set" in plain) && !("in_common" in plain) && !("preferred_channel" in plain) && !("email_status" in plain))

console.log("\nclient workbook: tabs")
ok("detects the workbook by its three tabs", JSON.stringify(detectClientWorkbook(["Read Me", "Contacts", "Segments", "Messages"])) ===
  JSON.stringify({ contacts: "Contacts", segments: "Segments", messages: "Messages" }))
ok("a plain contact list is not a workbook", detectClientWorkbook(["Sheet1"]) === null && detectClientWorkbook(["Contacts", "Messages"]) === null)
const segGrid = [
  ["Segments"],
  ["Segment", "Description", "Default Message Set", "Companies"],
  ["Beauty", "Prestige beauty", "Beauty Leader", "Sephora"],
  ["", "", "", ""],
  ["beauty", "", "Beauty Peer", ""],
  ["", "orphan", "X", ""],
]
const sg = parseSegments(segGrid)
ok("segments: header found below a title row; blank rows ignored", sg.rows.length === 1 && sg.rows[0].default_message_set === "Beauty Leader")
ok("segments: a case-only duplicate and a nameless row are reported", sg.issues.length === 2 && sg.issues.every((i) => i.level === "error"))
const msgGrid = [
  ["Message Set", "Channel", "Kind", "When", "Subject", "Body", "How to use"],
  ["Beauty Leader", "Email", "Touch 1", "Day 0", "Hi", "Hello [First Name]", "Send first"],
  ["All", "Email", "Recruiter", "", "Applying", "Body", ""],
  ["All", "Fax", "Touch 2", "", "", "Body", ""],
  ["All", "Email", "Intro", "", "", "Body", ""],
  ["All", "Email", "Touch 2", "", "", "", ""],
  ["beauty leader", "email", "touch 1", "", "", "dupe", ""],
]
const mg = parseMessages(msgGrid)
ok("messages: good rows load with kind mapped", mg.rows.length === 2 && mg.rows[1].kind === "application_note" && mg.rows[0].when_label === "Day 0")
ok("messages: bad channel, bad kind, no body, duplicate key each reported", mg.issues.length === 4)
ok("messages: body brackets are stored literally", mg.rows[0].body === "Hello [First Name]")
ok("a tab with no header is one error, nothing loaded", parseMessages([["a", "b"]]).rows.length === 0 && parseMessages([["a"]]).issues.length === 1)
const v = validateWorkbook({
  contacts: [
    { rowNum: 2, display: "A", segment: "Beauty", messageSet: "Beauty Leader", preferredChannel: "email" },
    { rowNum: 3, display: "B", segment: "Beauty", messageSet: "Typo Set", preferredChannel: "email" },
    { rowNum: 4, display: "C", segment: "Nowhere", messageSet: "", preferredChannel: "linkedin" },
  ],
  segments: SEGS, library: LIB,
})
ok("validate: unknown set and segment are warnings; the set still falls back", v.touch1Ready === 2 && v.touch1Missing === 1)
ok("validate: the LinkedIn contact with no LinkedIn Touch 1 is flagged", v.issues.some((i) => i.row === 4 && /no Touch 1/.test(i.message)))

// ── a real workbook, when one is supplied ──
async function realWorkbook(path: string) {
  console.log(`\nclient workbook: ${path.split(/[\\/]/).pop()}`)
  const { readFileSync } = await import("node:fs")
  const { parseFile, detectHeaderRow, dataRows } = await import("./import-parse")
  const { readClientWorkbook } = await import("./client-workbook-load")
  const { buildSourceRows } = await import("./import-load")
  const buf = readFileSync(path)
  const name = path.split(/[\\/]/).pop()!
  const first = await parseFile(buf, name)
  const lib = await readClientWorkbook(buf, name, first.sheets)
  ok("recognised as a client workbook", !!lib)
  if (!lib) return
  const c = await parseFile(buf, name, lib.sheets.contacts)
  const hr = detectHeaderRow(c.grid)
  const headers = c.grid[hr].map(String)
  const mapping = guessMapping(headers)
  const at = (h: string) => mapping[headers.findIndex((x) => x.trim().toLowerCase() === h.toLowerCase())]
  console.log("  mapping:", headers.map((h, i) => `${h}→${mapping[i] ?? "-"}`).join(", "))
  ok("headers map to the workbook fields",
    at("Message Set") === "message_set" && at("Something in Common") === "in_common" && at("Alum") === "alum" &&
    at("Preferred Channel") === "preferred_channel" && at("Email Status") === "email_status" &&
    at("Email") === "email" && at("Segment") === "segment" && at("Priority") === "priority" && at("Company") === "company")
  const rows = buildSourceRows(dataRows(c.grid, hr), mapping, hr)
  const resolved = resolveImport({ rows, contacts: [], companies: [] })
  const creates = resolved.rows.filter((r) => r.disposition === "create")
  const rel = (k: string) => creates.filter((r) => (r.insert as any).relationship === k).length
  console.log(`  contacts ${rows.length}, create ${creates.length}, segments ${lib.segments.length}, messages ${lib.messages.length}, issues ${lib.issues.length}`)
  console.log(`  relationship: recruiter ${rel("recruiter")}, affinity ${rel("affinity")}, cold ${rel("cold")}`)
  const sets = new Map<string, number>()
  for (const r of rows) sets.set(r.messageSet || "(blank)", (sets.get(r.messageSet || "(blank)") ?? 0) + 1)
  console.log("  message sets:", [...sets].map(([k, n]) => `${k} ${n}`).join(", "))
  const v = validateWorkbook({
    contacts: rows.map((r) => ({ rowNum: r.rowNum, display: `${r.first} ${r.last}`, segment: r.segment, messageSet: r.messageSet ?? "", preferredChannel: preferredChannelFor(r.preferredChannel) })),
    segments: lib.segments, library: lib.messages,
  })
  console.log(`  Touch 1 ready ${v.touch1Ready}, missing ${v.touch1Missing}, warnings ${v.issues.length}`)
  for (const i of [...lib.issues, ...v.issues].slice(0, 10)) console.log(`   ${i.level} ${i.tab}${i.row ? ` row ${i.row}` : ""}: ${i.message}`)
  ok("every contact has a Touch 1", v.touch1Missing === 0 && v.touch1Ready === rows.length)
  ok("no tab rows rejected", lib.issues.length === 0)
  // Each kind, for every contact: where it comes from.
  const from = new Map<string, number>()
  for (const r of rows) for (const kind of ["touch_1", "touch_2", "touch_3", "application_note", "thank_you"]) {
    const hit = resolveLibraryMessage({ library: lib.messages, segments: lib.segments, contact: { message_set: r.messageSet, segment: r.segment }, channel: "email", kind })
    const k = `${kind} ← ${hit ? hit.matchedOn : "NONE"}`
    from.set(k, (from.get(k) ?? 0) + 1)
  }
  console.log("  resolution:", [...from].map(([k, n]) => `${k} ${n}`).join("; "))
  ok("Touch 2, Touch 3, Recruiter, Thank-you all resolve for everyone",
    ["touch_2", "touch_3", "application_note", "thank_you"].every((k) => !from.has(`${k} ← NONE`)))
  // A sample prefill, so the merge can be eyeballed.
  const s = rows[0]
  const hit = resolveLibraryMessage({ library: lib.messages, segments: lib.segments, contact: { message_set: s.messageSet, segment: s.segment }, channel: "email", kind: "touch_1" })!
  const p = prefillFrom(hit.message, { first_name: s.first, company_name: s.company, in_common: s.inCommon || null, original_subject: null })
  ok("sample Touch 1 has no raw [First Name] or [Company]", !/\[(First Name|Company)\]/i.test(p.subject + p.body))
  console.log(`  sample (${hit.set}): unresolved [${p.unresolved.join(", ")}], to fill [${p.toFill.join(", ")}]`)
}

const fixture = process.env.CLIENT_WORKBOOK_FIXTURE
;(fixture ? realWorkbook(fixture) : Promise.resolve(console.log("\n(CLIENT_WORKBOOK_FIXTURE not set; real-workbook block skipped)")))
  .catch((e) => { fail++; console.error("✗ real workbook threw:", e?.stack || e) })
  .finally(() => {
    console.log(`\n${pass}/${pass + fail} assertions passed`)
    if (fail > 0) process.exit(1)
  })
