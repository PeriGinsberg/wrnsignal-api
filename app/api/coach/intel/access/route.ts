// app/api/coach/intel/access/route.ts
//
// GET: may this account open Company Intel? The dashboard layout asks once, for
// coaches, to decide whether the nav shows the item. The data routes check the
// same allowlist themselves; hiding the nav item is convenience, not security.
import { type NextRequest } from "next/server"
import { corsOptionsResponse, withCorsJson } from "../../../_lib/cors"
import { getAuthedUser, getProfileId } from "@/lib/collab/identity"
import { isIntelViewer } from "@/lib/intel/view"
import { fail } from "../_shared"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function OPTIONS(req: NextRequest) {
  return corsOptionsResponse(req.headers.get("origin"))
}

export async function GET(req: NextRequest) {
  try {
    const { userId, email } = await getAuthedUser(req)
    const profileId = await getProfileId(userId, email)
    return withCorsJson(req, { ok: true, viewer: isIntelViewer(profileId) })
  } catch (err) {
    return fail(req, err)
  }
}
