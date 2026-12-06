// lib/intel/jobBoards.ts
//
// Reads a saved job back from the public job board APIs: Greenhouse, Lever,
// Ashby, SmartRecruiters and Workday. Used by the Company Intel cleanup
// (tests/intel/fill-board-jobs.ts) for two things:
//   - a location for evidence rows that have none (step 4)
//   - the description for title-only rows, so they can be re-tagged (step 5)
//
// Two ways in:
//   jobFromLink   the saved job's own link names the board and the posting
//   boardMatches  the company's board, searched for the saved job's title;
//                 only an exact title match (case, punctuation and spacing
//                 aside) counts
// No Claude calls. Every request is a public, unauthenticated GET or the
// Workday search POST the careers site itself makes.

import { httpJson, HttpFailed } from "../ingest/http"
import { htmlToText } from "../ingest/searchapi"
import { detailText } from "../ingest/smartrecruiters"
import { boardFromApplyUrl, UA as WORKDAY_UA, type WorkdayBoard } from "../ingest/workday"

export type BoardSource = "greenhouse" | "lever" | "ashby" | "smartrecruiters" | "workday"
export type JobLink = { source: BoardSource; slug: string; id: string; workday?: WorkdayBoard & { path: string } }
export type BoardJob = { title: string; location: string | null; description: string | null; url: string }

export const titleKey = (s: string | null | undefined) =>
  String(s ?? "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim()

// Not a place for the company page: a count, a shrug, or a whole country.
const ANY_PLACE = /^\s*(\d+\s+locations?|multiple locations|various|tbd|united states( of america)?|usa?|u\.s\.a?\.?)\s*$/i
export const place = (s: unknown): string | null => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim()
  return t && !ANY_PLACE.test(t) ? t : null
}
const text = (html: unknown): string | null => {
  const t = htmlToText(String(html ?? "")).trim()
  return t.length >= 200 ? t : null
}

/** The board and posting a saved job's link points at, when it is one of the five. */
export function parseJobLink(url: string | null | undefined): JobLink | null {
  let u: URL
  try { u = new URL(String(url ?? "").trim()) } catch { return null }
  const host = u.hostname.toLowerCase().replace(/^www\./, "")
  const segs = u.pathname.split("/").filter(Boolean)
  if (/(^|\.)greenhouse\.io$/.test(host)) {
    const qFor = u.searchParams.get("for"), qTok = u.searchParams.get("token") ?? u.searchParams.get("gh_jid")
    if (qFor && qTok) return { source: "greenhouse", slug: qFor.toLowerCase(), id: qTok }
    const j = segs.indexOf("jobs")
    if (j === 1 && /^\d+$/.test(segs[2] ?? "")) return { source: "greenhouse", slug: segs[0].toLowerCase(), id: segs[2] }
    return null
  }
  if (/^jobs(\.eu)?\.lever\.co$/.test(host) && segs.length >= 2 && /^[0-9a-f-]{36}$/i.test(segs[1]))
    return { source: "lever", slug: segs[0], id: segs[1] }
  if (host === "jobs.ashbyhq.com" && segs.length >= 2 && /^[0-9a-f-]{36}$/i.test(segs[1]))
    return { source: "ashby", slug: segs[0], id: segs[1] }
  if (/^(jobs|careers)\.smartrecruiters\.com$/.test(host) && segs.length >= 2) {
    const id = segs[1].match(/^(\d{6,})/)?.[1]
    if (id) return { source: "smartrecruiters", slug: segs[0], id }
  }
  const wd = boardFromApplyUrl(url)
  if (wd) {
    const j = segs.findIndex((s) => s === "job" || s === "details")
    return { source: "workday", slug: wd.tenant, id: segs.slice(j).join("/"), workday: { ...wd, path: "/" + segs.slice(j).join("/") } }
  }
  return null
}

// Workday answers its CXS endpoint only with the browser user agent ingest
// already sends (lib/ingest/workday.ts, Peri 2026-12-06); the others need none.
const wdHeaders = (url: string): Record<string, string> => (/\.myworkdayjobs\.com\//.test(url) ? { "user-agent": WORKDAY_UA } : {})
const get = (url: string) => httpJson(url, { headers: { accept: "application/json", ...wdHeaders(url) }, signal: AbortSignal.timeout(20000) }, { maxAttempts: 2 }).then((r) => r.json)
const post = (url: string, body: object) =>
  httpJson(url, { method: "POST", headers: { "content-type": "application/json", accept: "application/json", ...wdHeaders(url) }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) }, { maxAttempts: 2 }).then((r) => r.json)

// Closed postings: 404/410 everywhere; Workday answers a closed job with 403 or
// 406 (checked 2026-12-06: its board search works and no longer lists the job).
const gone = (e: unknown) =>
  e instanceof HttpFailed && (/\b(404|410)\b/.test(e.message) || (/\b(403|406)\b/.test(e.message) && /myworkdayjobs\.com/.test(e.message)))
const wdBase = (b: WorkdayBoard) => `https://${b.tenant}.${b.pod}.myworkdayjobs.com`
const wdCxs = (b: WorkdayBoard) => `${wdBase(b)}/wday/cxs/${b.tenant}/${b.site}`

const ghJob = (slug: string, j: any): BoardJob => ({ title: j.title, location: place(j.location?.name), description: text(j.content), url: j.absolute_url ?? `https://job-boards.greenhouse.io/${slug}/jobs/${j.id}` })
const leverJob = (j: any): BoardJob => ({
  title: j.text, location: place(j.categories?.location ?? j.categories?.allLocations?.[0]),
  description: text([j.description, ...(j.lists ?? []).map((l: any) => `<p>${l.text}</p>${l.content}`), j.additional].join("\n")), url: j.hostedUrl,
})
const ashbyJob = (j: any): BoardJob => ({ title: j.title, location: place(j.location) ?? (j.isRemote ? "Remote" : null), description: text(j.descriptionHtml ?? j.descriptionPlain), url: j.jobUrl })
const srPlace = (l: any): string | null => {
  if (!l) return null
  const city = place(l.city)
  if (!city) return l.remote ? "Remote" : null
  const region = String(l.country ?? "").toLowerCase() === "us" ? place(l.region) : place(l.country?.toUpperCase())
  return [city, region].filter(Boolean).join(", ")
}
const srJob = (org: string, d: any): BoardJob => ({ title: d.name, location: srPlace(d.location), description: detailText(d).trim().length >= 200 ? detailText(d).trim() : null, url: d.postingUrl ?? `https://jobs.smartrecruiters.com/${org}/${d.id}` })
const wdJob = (b: WorkdayBoard, path: string, d: any): BoardJob => {
  const i = d?.jobPostingInfo ?? {}
  return { title: i.title, location: place(i.location), description: text(i.jobDescription), url: i.externalUrl ?? `${wdBase(b)}/${b.site}${path}` }
}

/** The posting a saved job links to; null when the board no longer has it. */
export async function jobFromLink(l: JobLink): Promise<BoardJob | null> {
  try {
    switch (l.source) {
      case "greenhouse": return ghJob(l.slug, await get(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(l.slug)}/jobs/${l.id}`))
      case "lever": return leverJob(await get(`https://api.lever.co/v0/postings/${encodeURIComponent(l.slug)}/${l.id}?mode=json`))
      case "ashby": {
        const b = await get(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(l.slug)}`)
        const j = (b.jobs ?? []).find((x: any) => x.id === l.id)
        return j ? ashbyJob(j) : null
      }
      case "smartrecruiters": return srJob(l.slug, await get(`https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(l.slug)}/postings/${l.id}`))
      case "workday": return wdJob(l.workday!, l.workday!.path, await get(`${wdCxs(l.workday!)}${l.workday!.path}`))
    }
  } catch (e) {
    if (gone(e)) return null
    throw e
  }
}

// Whole boards are fetched once per run.
const boardCache = new Map<string, Promise<any[]>>()
function wholeBoard(source: "greenhouse" | "lever" | "ashby", slug: string): Promise<any[]> {
  const k = `${source}|${slug}`
  if (!boardCache.has(k)) boardCache.set(k, (async () => {
    try {
      if (source === "greenhouse") return (await get(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(slug)}/jobs?content=true`)).jobs ?? []
      if (source === "lever") return await get(`https://api.lever.co/v0/postings/${encodeURIComponent(slug)}?mode=json`) ?? []
      return (await get(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(slug)}`)).jobs ?? []
    } catch (e) { if (gone(e)) return []; throw e }
  })())
  return boardCache.get(k)!
}

/**
 * Live postings on a company's board whose title is the saved title. Workday
 * needs the pod and site, which only a saved Workday link at the company gives.
 */
export async function boardMatches(source: BoardSource, slug: string, title: string, workday?: WorkdayBoard): Promise<BoardJob[]> {
  const want = titleKey(title)
  if (!want) return []
  if (source === "greenhouse") return (await wholeBoard(source, slug)).filter((j) => titleKey(j.title) === want).map((j) => ghJob(slug, j))
  if (source === "lever") return (await wholeBoard(source, slug)).filter((j) => titleKey(j.text) === want).map(leverJob)
  if (source === "ashby") return (await wholeBoard(source, slug)).filter((j) => titleKey(j.title) === want).map(ashbyJob)
  if (source === "smartrecruiters") {
    let list: any
    try { list = await get(`https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(slug)}/postings?limit=100&q=${encodeURIComponent(title)}`) }
    catch (e) { if (gone(e)) return []; throw e }
    const hits = (list.content ?? []).filter((p: any) => titleKey(p.name) === want).slice(0, 5)
    return Promise.all(hits.map(async (p: any) => srJob(slug, await get(`https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(slug)}/postings/${p.id}`))))
  }
  if (source === "workday" && workday) {
    let list: any
    try { list = await post(`${wdCxs(workday)}/jobs`, { appliedFacets: {}, limit: 20, offset: 0, searchText: title }) }
    catch (e) { if (gone(e)) return []; throw e }
    const hits = (list.jobPostings ?? []).filter((p: any) => titleKey(p.title) === want && p.externalPath).slice(0, 5)
    return Promise.all(hits.map(async (p: any) => wdJob(workday, p.externalPath, await get(`${wdCxs(workday)}${p.externalPath}`))))
  }
  return []
}
