// Run: npx tsx app/api/coach/intel/add/readOnly.test.ts
//
// Intel "+ Add" is off in the read-only preview, the same rule as the Jobs tab
// (lib/readOnlyPreview.ts): POST /api/coach/intel/add answers 403 before it
// looks at who is asking, and never on a production deployment.

import { NextRequest } from "next/server"
import { POST } from "./route"

let failures = 0
function ok(label: string, cond: boolean, detail?: unknown) {
  if (!cond) { failures++; console.error(`  FAIL  ${label}`, detail ?? "") }
  else console.log(`  ok    ${label}`)
}

const post = () => POST(new NextRequest("http://localhost/api/coach/intel/add", {
  method: "POST", body: JSON.stringify({ kind: "company", name: "Acme" }),
}))

async function main() {
  process.env.INTEL_READ_ONLY_PREVIEW = "true"
  delete process.env.VERCEL_ENV
  let r = await post()
  let j = await r.json()
  ok("read-only preview: 403", r.status === 403, r.status)
  ok("read-only preview: says why", /read-only preview/i.test(j.error), j.error)

  // Read-only is never on in production: the route goes on to sign-in (no token here, so not a 403 from read-only).
  process.env.VERCEL_ENV = "production"
  r = await post()
  j = await r.json()
  ok("production: read-only rule not applied", !/read-only preview/i.test(j.error ?? ""), j.error)

  // Off when the flag is not set.
  delete process.env.VERCEL_ENV
  delete process.env.INTEL_READ_ONLY_PREVIEW
  r = await post()
  j = await r.json()
  ok("flag off: read-only rule not applied", !/read-only preview/i.test(j.error ?? ""), j.error)

  console.log(failures ? `\n${failures} failed` : "\nall passed")
  process.exit(failures ? 1 : 0)
}
main()
