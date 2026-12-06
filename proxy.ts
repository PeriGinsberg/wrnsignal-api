// proxy.ts
//
// Read-only preview mode, for checking a page against live prod data (a
// preview deployment of the production project reads the prod database with
// the service-role key). Off unless the deployment was started with
// INTEL_READ_ONLY_PREVIEW=true (vercel deploy -e ..., never set on a project),
// and never on a production deployment.
//
// When on, the API answers only the GET routes below, each checked to read
// and not write: the Intel pages and the dashboard frame around them. Every
// other API request, and every non-GET one, gets 403. So the preview cannot
// change prod data whatever page is opened or button pressed. (The one write
// left is /api/profile repairing the caller's own profile link, which only
// happens when that link is broken.)

import { NextResponse, type NextRequest } from "next/server"
import { readOnlyPreview } from "./lib/readOnlyPreview"

const READS = [
  /^\/api\/profile$/,
  /^\/api\/version$/,
  /^\/api\/coach\/clients$/,
  /^\/api\/coach\/intel\/access$/,
  /^\/api\/coach\/intel\/companies$/,
  /^\/api\/coach\/intel\/companies\/[0-9a-f-]{36}$/i,
  /^\/api\/coach\/intel\/jobs$/,
  /^\/api\/coach\/intel\/jobs\/description$/,
]

export function proxy(req: NextRequest) {
  if (!readOnlyPreview()) return NextResponse.next()
  const m = req.method
  if (m === "OPTIONS") return NextResponse.next()
  if ((m === "GET" || m === "HEAD") && READS.some((r) => r.test(req.nextUrl.pathname))) return NextResponse.next()
  return NextResponse.json({ ok: false, error: "Read-only preview: this action is turned off here." }, { status: 403 })
}

export const config = { matcher: "/api/:path*" }
