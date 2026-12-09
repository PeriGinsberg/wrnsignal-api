// Copies one client from PROD into DEV as a marked test copy, or removes it.
//
//   Copy:   node --use-system-ca --env-file=.env.local tests/dev-copy/copy-client-from-prod.mjs copy <prod_profile_id>
//   Remove: node --use-system-ca --env-file=.env.local tests/dev-copy/copy-client-from-prod.mjs remove
//   A second copy: add --email <name>@dev.local to either command (default jasyn.test@dev.local).
//
// PROD is read with GET only (PROD_SUPABASE_URL / PROD_SUPABASE_SERVICE_ROLE_KEY
// from the environment). DEV writes refuse to run unless SUPABASE_URL is the
// dev project. Copies: client_profiles, client_personas, signal_applications
// (up to 5, newest with a JobFit run first) and their jobfit_runs. Skips
// messages, networking, supporters, auth. The copy has no login user, a
// dev-only email and phone blanked, so nothing can reach the real person.

const DEV_REF = "zydrqckpwidipwbhrfgd"
const emailArg = process.argv.indexOf("--email")
const TEST_EMAIL = emailArg > 0 ? process.argv[emailArg + 1] : "jasyn.test@dev.local"
if (!/@dev\.local$/.test(TEST_EMAIL ?? "")) throw new Error("--email must end in @dev.local")
const TEST_TAG = "test-copy"
const COACH_EMAIL = "peri+democoach@workforcereadynow.com"

const PROD = { url: process.env.PROD_SUPABASE_URL, key: process.env.PROD_SUPABASE_SERVICE_ROLE_KEY }
const DEV = { url: process.env.SUPABASE_URL, key: process.env.SUPABASE_SERVICE_ROLE_KEY }
if (!DEV.url?.includes(DEV_REF)) throw new Error(`SUPABASE_URL is not dev (${DEV_REF}); refusing`)
const hdr = (k, extra = {}) => ({ apikey: k, Authorization: `Bearer ${k}`, "Content-Type": "application/json", ...extra })

async function prodGet(path) {
  if (!PROD.url || !PROD.key) throw new Error("PROD_SUPABASE_URL / PROD_SUPABASE_SERVICE_ROLE_KEY not set")
  if (PROD.url.includes(DEV_REF)) throw new Error("PROD_SUPABASE_URL points at dev")
  const r = await fetch(`${PROD.url}/rest/v1/${path}`, { method: "GET", headers: hdr(PROD.key) })
  if (!r.ok) throw new Error(`prod GET ${path}: ${r.status} ${await r.text()}`)
  return r.json()
}
async function dev(method, path, body) {
  const r = await fetch(`${DEV.url}/rest/v1/${path}`, {
    method,
    headers: hdr(DEV.key, { Prefer: "return=representation" }),
    body: body ? JSON.stringify(body) : undefined,
  })
  if (!r.ok) throw new Error(`dev ${method} ${path}: ${r.status} ${await r.text()}`)
  const t = await r.text()
  return t ? JSON.parse(t) : []
}
const omit = (o, keys) => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)))

// Prod can be ahead of dev (schema drift): keep only columns the dev table has.
const dropped = {}
async function fitDev(table, row) {
  const [sample] = await dev("GET", `${table}?select=*&limit=1`)
  if (!sample) return row
  const out = {}
  for (const [k, v] of Object.entries(row)) {
    if (k in sample) out[k] = v
    else (dropped[table] ??= new Set()).add(k)
  }
  return out
}

async function remove() {
  const [p] = await dev("GET", `client_profiles?select=id,name&email=eq.${encodeURIComponent(TEST_EMAIL)}`)
  if (!p) return console.log("No test copy found; nothing to remove.")
  if (!/\(TEST COPY\)$/.test(p.name)) throw new Error(`profile ${p.id} is not marked TEST COPY; refusing`)
  const counts = {}
  const del = async (table, filter) => (counts[table] = (await dev("DELETE", `${table}?${filter}`)).length)
  await dev("PATCH", `jobfit_runs?client_profile_id=eq.${p.id}`, { application_id: null })
  await del("signal_applications", `profile_id=eq.${p.id}`)
  // Cover letters generated on the test copy (tests/base-cover-letter).
  await del("coverletter_runs", `client_profile_id=eq.${p.id}`)
  await del("jobfit_runs", `client_profile_id=eq.${p.id}`)
  await del("client_personas", `profile_id=eq.${p.id}`)
  // Added by the base cover letter test (tests/base-cover-letter); the table
  // cascades from client_profiles too, this just counts it.
  await del("client_base_cover_letters", `client_profile_id=eq.${p.id}`).catch(() => (counts.client_base_cover_letters = "table not present"))
  await del("coach_clients", `client_profile_id=eq.${p.id}`)
  await del("client_profiles", `id=eq.${p.id}`)
  console.log("Removed:", counts)
}

async function copy(prodId) {
  const existing = await dev("GET", `client_profiles?select=id&email=eq.${encodeURIComponent(TEST_EMAIL)}`)
  if (existing.length) throw new Error(`${TEST_EMAIL} already exists in dev; run remove first`)
  const [coach] = await dev("GET", `client_profiles?select=id,is_coach&email=eq.${encodeURIComponent(COACH_EMAIL)}`)
  if (!coach?.is_coach) throw new Error(`dev coach ${COACH_EMAIL} not found`)

  const [src] = await prodGet(`client_profiles?select=*&id=eq.${prodId}`)
  if (!src || src.is_coach) throw new Error("prod client not found (or is a coach)")
  const personas = await prodGet(`client_personas?select=*&profile_id=eq.${prodId}&archived_at=is.null`)
  const apps = (await prodGet(`signal_applications?select=*&profile_id=eq.${prodId}&order=created_at.desc`))
    .sort((a, b) => Number(!!b.jobfit_run_id) - Number(!!a.jobfit_run_id))
    .slice(0, 5)
  const runIds = apps.map((a) => a.jobfit_run_id).filter(Boolean)
  const runs = runIds.length ? await prodGet(`jobfit_runs?select=*&id=in.(${runIds.join(",")})`) : []

  // Profile: new id, no login, dev-only email, no phone or payment ids.
  const [profile] = await dev("POST", "client_profiles", await fitDev("client_profiles", {
    ...omit(src, ["id", "user_id", "created_at", "updated_at"]),
    name: `${src.name} (TEST COPY)`,
    email: TEST_EMAIL,
    phone: null,
    stripe_customer_id: null,
    stripe_payment_intent_id: null,
    stripe_charge_id: null,
    apple_transaction_id: null,
    revenuecat_app_user_id: null,
  }))
  const pid = profile.id
  try {
    await dev("POST", "coach_clients", await fitDev("coach_clients", {
      coach_profile_id: coach.id,
      created_by: coach.id,
      client_profile_id: pid,
      invited_email: TEST_EMAIL,
      access_level: "full",
      status: "active",
      tags: [TEST_TAG],
    }))
    const personaMap = {}
    for (const ps of personas) {
      const [row] = await dev("POST", "client_personas", await fitDev("client_personas", { ...omit(ps, ["id", "created_at", "updated_at"]), profile_id: pid }))
      personaMap[ps.id] = row.id
    }
    const runMap = {}
    for (const r of runs) {
      const [row] = await dev("POST", "jobfit_runs", await fitDev("jobfit_runs", {
        ...omit(r, ["id", "created_at", "updated_at"]),
        client_profile_id: pid,
        persona_id: personaMap[r.persona_id] ?? null,
        application_id: null,
        sourced_by_coach_id: null,
      }))
      runMap[r.id] = row.id
    }
    for (const a of apps) {
      const [row] = await dev("POST", "signal_applications", await fitDev("signal_applications", {
        ...omit(a, ["id", "created_at", "updated_at"]),
        profile_id: pid,
        persona_id: personaMap[a.persona_id] ?? null,
        jobfit_run_id: runMap[a.jobfit_run_id] ?? null,
        positioning_run_id: null,
        coverletter_run_id: null,
        company_id: null,
        intel_company_id: null,
        added_by_profile_id: coach.id,
        added_by_supporter_id: null,
      }))
      if (runMap[a.jobfit_run_id]) await dev("PATCH", `jobfit_runs?id=eq.${runMap[a.jobfit_run_id]}`, { application_id: row.id })
    }
    console.log("Dev profile id:", pid)
    console.log("Copied:", {
      client_profiles: 1,
      coach_clients: 1,
      client_personas: personas.length,
      signal_applications: apps.length,
      jobfit_runs: runs.length,
    })
    for (const [t, cols] of Object.entries(dropped)) console.log(`Not in dev, skipped: ${t}.${[...cols].join(", ")}`)
  } catch (e) {
    console.error("Copy failed, rolling back:", e.message)
    await remove()
    process.exit(1)
  }
}

const [cmd, arg] = process.argv.slice(2)
if (cmd === "copy" && arg) await copy(arg)
else if (cmd === "remove") await remove()
else console.log("usage: copy <prod_profile_id> | remove")
