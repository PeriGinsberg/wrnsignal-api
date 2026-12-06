// app/api/coach/intel/push/route.ts
//
// POST { kind: "contact", contactId, clientProfileId, confirm? }
//    | { kind: "company", companyId, clientProfileId }
// Networking push from the Intel company page: puts a shared contact (and its
// company if missing), or only a company, on one client's networking board as
// created_by_role = coach, and records the contact's give at once
// (lib/intel/push.ts). 2-in-90 is warn only: at the limit a contact push
// answers { ok: true, status: "needs_confirm", warning } and writes nothing
// until it is sent again with confirm: true.
// Same allowlist as Company Intel, and the coach needs full access to the
// client (resolveRequestScope, as the board's own contact POST does).
import { type NextRequest } from "next/server"
import { corsOptionsResponse, withCorsJson } from "../../../_lib/cors"
import { HttpError } from "@/lib/match/jobQueue"
import { createdBy, resolveRequestScope } from "@/lib/collab/scope"
import { boardCompanyFor, pushContact } from "@/lib/intel/push"
import { fail, intelCaller } from "../_shared"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function OPTIONS(req: NextRequest) {
  return corsOptionsResponse(req.headers.get("origin"))
}

export async function POST(req: NextRequest) {
  try {
    const { sb } = await intelCaller(req)
    const body = await req.json().catch(() => null)
    const clientId = typeof body?.clientProfileId === "string" ? body.clientProfileId : ""
    if (!UUID.test(clientId)) throw new HttpError(400, "clientProfileId is required")
    const scope = await resolveRequestScope(req, sb, { require: "write", subjectOverride: clientId })
    const by = createdBy(scope)
    if (by.created_by_role !== "coach") throw new HttpError(403, "Forbidden: only a coach can push to a client's board")

    if (body?.kind === "company") {
      if (!UUID.test(body?.companyId ?? "")) throw new HttpError(400, "companyId is required")
      const r = await boardCompanyFor(sb, clientId, body.companyId, by)
      return withCorsJson(req, { ok: true, status: r.created ? "added" : "already", networkCompanyId: r.id, company: r.name })
    }
    if (body?.kind === "contact") {
      if (!UUID.test(body?.contactId ?? "")) throw new HttpError(400, "contactId is required")
      const r = await pushContact(sb, { contactId: body.contactId, clientId, by, confirm: body.confirm === true })
      return withCorsJson(req, { ok: true, ...r })
    }
    throw new HttpError(400, 'kind must be "contact" or "company"')
  } catch (err) {
    return fail(req, err)
  }
}
