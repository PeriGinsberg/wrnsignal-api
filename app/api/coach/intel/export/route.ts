// app/api/coach/intel/export/route.ts
//
// POST { companyIds }: "Export for Erin" on the Intel Companies tab. Returns one
// .xlsx with two sheets, Companies and Contacts, for the companies the page's
// filters matched, in the page's order. Every Intel contact at those companies
// is listed, at the 2-in-90 limit or not. Intel viewers only (intelCaller).
// File: lib/intel/exportFile.ts; rows: lib/intel/export.ts. Website stays blank: no website is stored.
import { type NextRequest } from "next/server"
import { corsOptionsResponse, withCorsJson } from "../../../_lib/cors"
import { buildExport, exportFileName } from "@/lib/intel/exportFile"
import { fail, intelCaller } from "../_shared"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 60

export async function OPTIONS(req: NextRequest) {
  return corsOptionsResponse(req.headers.get("origin"))
}

export async function POST(req: NextRequest) {
  try {
    const { sb } = await intelCaller(req)
    const body = await req.json().catch(() => null)
    const ids: unknown = body?.companyIds
    if (!Array.isArray(ids) || !ids.every((x) => typeof x === "string")) return withCorsJson(req, { ok: false, error: "companyIds must be a list of ids" }, 400)

    const buf = await buildExport(sb, ids as string[])
    return new Response(new Uint8Array(buf), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${exportFileName()}"`,
        "Cache-Control": "no-store",
      },
    })
  } catch (err) {
    return fail(req, err)
  }
}
