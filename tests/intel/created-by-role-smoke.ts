#!/usr/bin/env tsx
// tests/intel/created-by-role-smoke.ts
//
// DEV ONLY. Proves 20261209_network_contacts_created_by_role_no_default.sql:
//   1. an insert into network_contacts WITHOUT created_by_role now fails
//      (the 'client' default is gone, NOT NULL stays)
//   2. both real writers still save contacts and record who added them:
//      POST /api/network/contacts and POST /api/network/import/commit
//   3. those new contacts are not linked to intel_contacts (sharing is only
//      ever the backfill's or a coach send's doing)
//
// Calls the ACTUAL route handlers as a throwaway client (real Bearer token),
// the same way tests/network-tracker/spine-smoke.ts did before the worklist
// route it also imports was retired (70dc536c). Cleans up everything at the
// end. The throwaway profile is named "Intel Smoke", which the backfill treats
// as a test profile if cleanup ever fails.
//
// Credentials from the shell only: SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL),
// SUPABASE_SERVICE_ROLE_KEY.
//   NODE_OPTIONS=--use-system-ca npx tsx tests/intel/created-by-role-smoke.ts

import { createClient } from "@supabase/supabase-js"

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || ""
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || ""
if (!SUPABASE_URL || !SERVICE_KEY) throw new Error("ABORT: set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the shell")
if (/ejhnokcnahauvrcbcmic/.test(SUPABASE_URL)) throw new Error("ABORT: that is the PROD project")
if (!/zydrqckpwidipwbhrfgd/.test(SUPABASE_URL)) throw new Error("ABORT: not the dev project")
// The handlers' getSupabaseAdmin() reads these exact names at call time.
process.env.SUPABASE_URL = SUPABASE_URL
process.env.SUPABASE_SERVICE_ROLE_KEY = SERVICE_KEY

const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } })
let pass = 0
const fails: string[] = []
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log("  PASS", name + (extra !== undefined ? `  (${extra})` : "")) }
  else { fails.push(name); console.log("  FAIL", name, extra !== undefined ? `:: ${JSON.stringify(extra)}` : "") }
}
async function handler(path: string, name: "POST") {
  const m: any = await import(path)
  const fn = m?.[name] ?? m?.default?.[name]
  if (typeof fn !== "function") throw new Error(`could not load ${name} from ${path}`)
  return fn as (req: any) => Promise<Response>
}

const stamp = Date.now()
const email = `intel-smoke-${stamp}@example.com`
const password = `Smoke!${stamp}aB`
let userId = ""
let ownerId = ""

async function main() {
  const cu = await admin.auth.admin.createUser({ email, password, email_confirm: true })
  if (cu.error) throw cu.error
  userId = cu.data.user!.id
  const cp = await admin.from("client_profiles").insert({ user_id: userId, email, profile_text: "", name: "Intel Smoke" }).select("id").single()
  if (cp.error) throw cp.error
  ownerId = cp.data.id
  const si = await admin.auth.signInWithPassword({ email, password })
  if (si.error) throw si.error
  const token = si.data.session!.access_token
  console.log(`provisioned throwaway client ${ownerId}\n`)

  // 1. The default is gone.
  const raw = await admin.from("network_contacts").insert({ client_profile_id: ownerId, first_name: "No", last_name: "Author" }).select("id").maybeSingle()
  check("insert without created_by_role is refused (not-null)", raw.error?.code === "23502", raw.error ? `${raw.error.code} ${raw.error.message}` : "it was accepted")
  const ok = await admin.from("network_contacts").insert({ client_profile_id: ownerId, created_by_role: "client", first_name: "With", last_name: "Author" }).select("created_by_role").single()
  check("insert with created_by_role is accepted", !ok.error && ok.data?.created_by_role === "client", ok.error?.message)

  // 2a. Add a contact through the real route.
  const createContact = await handler("@/app/api/network/contacts/route", "POST")
  const r1 = await createContact(new Request("http://localhost/api/network/contacts", {
    method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ first_name: "Dana", last_name: "Reed", title: "VP Ops", company_name: "Globex" }),
  }))
  const j1: any = await r1.json()
  check("POST /api/network/contacts -> 201", r1.status === 201 && j1.ok, `${r1.status} ${j1.error ?? ""}`)
  const dana = j1.contact?.id
    ? (await admin.from("network_contacts").select("created_by_role, created_by_id, intel_contact_id").eq("id", j1.contact.id).single()).data
    : null
  check("...recorded as client-added, by this client", dana?.created_by_role === "client" && dana?.created_by_id === ownerId, JSON.stringify(dana))
  check("...not shared to intel_contacts", dana?.intel_contact_id === null, dana?.intel_contact_id)

  // 2b. Import a file through the real route.
  const importCommit = await handler("@/app/api/network/import/commit/route", "POST")
  const fd = new FormData()
  fd.append("file", new File([["Name,Firm,Title,Email", "Zelda Quimby,ImpCo,Partner,zelda@impco.test", "Marvin Rutherford,ImpCo,Counsel,marvin@impco.test"].join("\n")], "list.csv", { type: "text/csv" }))
  fd.append("sheet", "CSV"); fd.append("headerRow", "0"); fd.append("mapping", JSON.stringify(["name", "company", "title", "email"]))
  const r2 = await importCommit(new Request("http://localhost/api/network/import/commit", { method: "POST", headers: { authorization: `Bearer ${token}` }, body: fd }))
  const j2: any = await r2.json()
  check("POST /api/network/import/commit -> 200, 2 imported", r2.status === 200 && j2.ok && j2.imported === 2, `${r2.status} imported=${j2.imported} ${j2.error ?? ""}`)
  const imported = (await admin.from("network_contacts").select("created_by_role, created_by_id, intel_contact_id")
    .eq("client_profile_id", ownerId).in("last_name", ["Quimby", "Rutherford"])).data ?? []
  check("...both recorded as client-added, by this client", imported.length === 2 && imported.every((c) => c.created_by_role === "client" && c.created_by_id === ownerId), JSON.stringify(imported))
  check("...neither shared to intel_contacts", imported.every((c) => c.intel_contact_id === null))
}

main()
  .then(() => {
    if (fails.length) { console.error(`\nFAILED: ${pass} passed, ${fails.length} failed`); process.exitCode = 1 }
    else console.log(`\nALL PASSED (${pass} checks)`)
  })
  .catch((e) => { console.error("\n" + (e?.stack || e?.message || e)); process.exitCode = 1 })
  .finally(async () => {
    if (ownerId) {
      await admin.from("network_contacts").delete().eq("client_profile_id", ownerId)
      await admin.from("network_companies").delete().eq("client_profile_id", ownerId)
      await admin.from("client_profiles").delete().eq("id", ownerId)
    }
    if (userId) await admin.auth.admin.deleteUser(userId)
    console.log("cleaned up")
  })
