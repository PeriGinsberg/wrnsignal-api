#!/usr/bin/env tsx
// READ-ONLY. Step 4 sizing: postings sources and link hosts; companies with a
// board among evidence rows that have no location; exact and normalized link
// matches between saved jobs and postings.apply_url.
//   NODE_OPTIONS=--use-system-ca npx tsx tests/intel/probe-step4-sources.ts --target prod

import { all } from "../../lib/intel/plan"
import { connect } from "./cli"

const host = (u: string | null) => { try { return new URL(u!).hostname.replace(/^www\./, "") } catch { return "(none)" } }
const normUrl = (u: string | null) => { try { const x = new URL(u!); return (x.hostname.replace(/^www\./, "") + x.pathname.replace(/\/+$/, "")).toLowerCase() } catch { return null } }
const blank = (s: string | null) => !s || !s.trim()

async function main() {
  const { db, target } = connect()
  console.log(`[probe step 4 sources] target=${target}, read-only`)
  const posts = await all<any>(db, "postings", "id, source, org_slug, apply_url, location")
  const bySrc = new Map<string, number>(), hosts = new Map<string, number>()
  for (const p of posts) { bySrc.set(p.source, (bySrc.get(p.source) ?? 0) + 1); const h = host(p.apply_url); hosts.set(h, (hosts.get(h) ?? 0) + 1) }
  console.log("postings by source:", [...bySrc].sort((a, b) => b[1] - a[1]).slice(0, 15))
  console.log("apply_url hosts:", [...hosts].sort((a, b) => b[1] - a[1]).slice(0, 15))

  const ev = (await all<any>(db, "intel_job_evidence", "id, company_id, signal_application_id, location")).filter((e) => blank(e.location))
  const cos = new Map((await all<any>(db, "intel_companies", "id, board_source, board_slug")).map((c) => [c.id, c]))
  const withBoard = ev.filter((e) => cos.get(e.company_id)?.board_source)
  const bs = new Map<string, number>(); for (const e of withBoard) { const s = cos.get(e.company_id).board_source; bs.set(s, (bs.get(s) ?? 0) + 1) }
  console.log(`\nno-location rows: ${ev.length}; company has a board: ${withBoard.length}`, [...bs])

  const appIds = ev.map((e) => e.signal_application_id).filter(Boolean)
  const urls = new Map<string, string>()
  for (let i = 0; i < appIds.length; i += 150) {
    const { data } = await db.from("signal_applications").select("id, job_url").in("id", appIds.slice(i, i + 150))
    for (const a of data ?? []) if (a.job_url) urls.set(a.id, a.job_url)
  }
  const exact = new Map<string, any[]>(), norm = new Map<string, any[]>()
  for (const p of posts) if (p.apply_url) {
    ;(exact.get(p.apply_url) ?? exact.set(p.apply_url, []).get(p.apply_url)!).push(p)
    const n = normUrl(p.apply_url); if (n) (norm.get(n) ?? norm.set(n, []).get(n)!).push(p)
  }
  let ex = 0, nm = 0, nmLoc = 0
  for (const u of urls.values()) {
    if (exact.has(u)) ex++
    const n = normUrl(u); const hit = n ? norm.get(n) : undefined
    if (hit) { nm++; if (hit.some((p) => !blank(p.location))) nmLoc++ }
  }
  console.log(`saved links on no-location rows: ${urls.size}; exact apply_url match: ${ex}; host+path match: ${nm} (with a location: ${nmLoc})`)
}
main().catch((e) => { console.error(e); process.exit(1) })
