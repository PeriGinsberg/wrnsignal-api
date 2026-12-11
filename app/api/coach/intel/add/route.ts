// app/api/coach/intel/add/route.ts
//
// POST, Intel "Add without a client" (lib/intel/add.ts). Any Intel viewer.
//   { kind: "lookup", name }                      -> { matches }: existing companies the name stands for
//   { kind: "company", name, domain?, metro?, force? }
//       -> { status: "matches", matches } when the name matches an existing company and force is not true
//       -> { status: "added", company }
//   { kind: "contact", companyId, first_name, last_name, title?, email?, linkedin_url? }
//       -> { status: "added", id } | { status: "exists", contact }
//   { kind: "job", companyId, title, url, location?, description? } -> { status: "added", id }
// A bad entry (junk company name, not a domain, no title...) is a 400 with the reason.
// Off in the read-only preview (lib/readOnlyPreview.ts): 403, before sign-in is checked,
// the same rule the Jobs tab uses to grey out its buttons (proxy.ts also refuses it).
import { type NextRequest } from "next/server"
import { corsOptionsResponse, withCorsJson } from "../../../_lib/cors"
import { HttpError } from "@/lib/match/jobQueue"
import { AddError, addContact, addJob, createCompany, findCompanies } from "@/lib/intel/add"
import { fail, intelCaller } from "../_shared"
import { readOnlyPreview } from "@/lib/readOnlyPreview"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 60

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const str = (v: unknown) => (typeof v === "string" ? v : "")
const opt = (v: unknown) => (typeof v === "string" ? v : null)

export async function OPTIONS(req: NextRequest) {
  return corsOptionsResponse(req.headers.get("origin"))
}

export async function POST(req: NextRequest) {
  try {
    if (readOnlyPreview()) throw new HttpError(403, "Read-only preview: adding is turned off here.")
    const { sb, profileId } = await intelCaller(req)
    const b = await req.json().catch(() => null)
    const companyId = () => { const id = str(b?.companyId); if (!UUID.test(id)) throw new AddError("Pick a company"); return id }
    try {
      switch (b?.kind) {
        case "lookup":
          return withCorsJson(req, { ok: true, matches: await findCompanies(sb, str(b.name)) })
        case "company": {
          if (b.force !== true) {
            const matches = await findCompanies(sb, str(b.name))
            if (matches.length) return withCorsJson(req, { ok: true, status: "matches", matches })
          }
          const company = await createCompany(sb, { name: str(b.name), domain: opt(b.domain), metro: opt(b.metro), by: profileId })
          return withCorsJson(req, { ok: true, status: "added", company })
        }
        case "contact": {
          const r = await addContact(sb, { companyId: companyId(), first_name: str(b.first_name), last_name: str(b.last_name),
            title: opt(b.title), email: opt(b.email), linkedin_url: opt(b.linkedin_url), by: profileId })
          return withCorsJson(req, { ok: true, ...r })
        }
        case "job": {
          const r = await addJob(sb, { companyId: companyId(), title: str(b.title), url: str(b.url), location: opt(b.location), description: opt(b.description), by: profileId })
          return withCorsJson(req, { ok: true, status: "added", ...r })
        }
      }
      throw new AddError('kind must be "lookup", "company", "contact" or "job"')
    } catch (e) {
      if (e instanceof AddError) throw new HttpError(400, e.message)
      throw e
    }
  } catch (err) {
    return fail(req, err)
  }
}
