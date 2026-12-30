// lib/contactRequests/service.test.tsx (vitest)
//
// The gates on "Request a contact from my coach", driven through the service
// with a fake client that applies its filters, so a query that forgets to pin
// the client genuinely finds the wrong row. Email and History are mocked; the
// assertions are on what was sent and logged, and on what was NOT.

import { describe, it, expect, vi, beforeEach } from "vitest"

const sentToCoach: any[] = []
const sentToClient: any[] = []
const events: any[] = []
let clientEmailFails = false

vi.mock("@/lib/email/sendContactRequestEmails", () => ({
  sendContactRequestToCoach: async (a: any) => { sentToCoach.push(a); return { ok: true, to: a.to } },
  sendContactAddedToClient: async (a: any) => {
    sentToClient.push(a)
    return clientEmailFails ? { ok: false, error: "postmark down" } : { ok: true, to: a.to }
  },
}))
vi.mock("@/app/api/_lib/coachClientEvents", () => ({
  logCoachClientEvent: async (a: any) => { events.push(a) },
}))
vi.mock("@/lib/collab/delegation", () => ({
  resolveDelegation: async (_db: unknown, id: string) => ({ actingIds: [id] }),
}))

import { closeContactRequest, createContactRequest, leadCoachLink, listForClient, listForCoach, notifyContactRequest } from "./service"

type Row = Record<string, any>

function makeFake(tables: Record<string, Row[]>) {
  function builder(table: string) {
    const preds: Array<(r: Row) => boolean> = []
    let op: "select" | "insert" | "update" = "select"
    let payload: Row = {}
    let returning = false
    const rows = () => (tables[table] ??= [])
    const run = (many: boolean) => {
      const hits = rows().filter((r) => preds.every((p) => p(r)))
      if (op === "insert") {
        if (table === "contact_requests" && rows().some((r) => r.application_id === payload.application_id && r.status === "requested")) {
          return { data: null, error: { code: "23505", message: "duplicate" } }
        }
        const made = { id: `rq-${rows().length + 1}`, status: "requested", requested_at: "2026-12-14T12:00:00Z", contact_id: null, message_action_id: null, notified_at: null, notified_by: null, ...payload }
        rows().push(made)
        return { data: made, error: null }
      }
      if (op === "update") {
        hits.forEach((h) => Object.assign(h, payload))
        return { data: returning ? hits : null, error: null }
      }
      return { data: many ? hits : hits[0] ?? null, error: null }
    }
    const api: any = {
      select() { if (op !== "select") returning = true; return api },
      insert(p: Row) { op = "insert"; payload = p; return api },
      update(p: Row) { op = "update"; payload = p; return api },
      eq(c: string, v: unknown) { preds.push((r) => r[c] === v); return api },
      in(c: string, v: unknown[]) { preds.push((r) => v.includes(r[c])); return api },
      not(c: string, _op: string, _v: unknown) { preds.push((r) => r[c] != null); return api },
      order() { return api },
      limit() { return api },
      maybeSingle() { return Promise.resolve(run(false)) },
      single() { return Promise.resolve(run(false)) },
      then(res: any, rej: any) { return Promise.resolve(run(true)).then(res, rej) },
    }
    return api
  }
  return { from: (t: string) => builder(t) } as any
}

const CLIENT = "client-1"
const OTHER = "client-2"
const COACH = "coach-1"

function seed(over: Partial<Record<string, Row[]>> = {}) {
  return {
    signal_applications: [
      { id: "app-1", profile_id: CLIENT, job_title: "Operations Analyst", company_name: "Globex", company_id: "co-1" },
      { id: "app-2", profile_id: CLIENT, job_title: "Analyst", company_name: "Initech", company_id: null },
      { id: "app-3", profile_id: OTHER, job_title: "Analyst", company_name: "Globex", company_id: "co-9" },
    ],
    network_companies: [{ id: "co-1", name: "Globex", client_profile_id: CLIENT }, { id: "co-2", name: "Initech", client_profile_id: CLIENT }],
    coach_clients: [{ id: "cc-1", coach_profile_id: COACH, client_profile_id: CLIENT, status: "active", access_level: "full", accepted_at: "2026-01-01T00:00:00Z", invited_at: null }],
    client_profiles: [
      { id: CLIENT, name: "Lily Chen", email: "lily@example.com" },
      { id: COACH, name: "Erin Coach", email: "erin@example.com" },
    ],
    network_contacts: [
      { id: "ct-1", client_profile_id: CLIENT, company_id: "co-1", first_name: "Pat", last_name: "Lee" },
      { id: "ct-2", client_profile_id: CLIENT, company_id: "co-2", first_name: "Sam", last_name: "Ali" },
    ],
    network_actions: [{ id: "na-1", contact_id: "ct-1", status: "draft", body: "Hi Pat", created_at: "2026-12-14T12:00:00Z" }],
    contact_requests: [],
    ...over,
  } as Record<string, Row[]>
}

beforeEach(() => {
  sentToCoach.length = 0; sentToClient.length = 0; events.length = 0; clientEmailFails = false
})

describe("leadCoachLink", () => {
  it("picks the active full-access relationship accepted first", async () => {
    const db = makeFake(seed({ coach_clients: [
      { id: "cc-late", coach_profile_id: "c-late", client_profile_id: CLIENT, status: "active", access_level: "full", accepted_at: "2026-06-01T00:00:00Z" },
      { id: "cc-view", coach_profile_id: "c-view", client_profile_id: CLIENT, status: "active", access_level: "view", accepted_at: "2025-01-01T00:00:00Z" },
      { id: "cc-first", coach_profile_id: "c-first", client_profile_id: CLIENT, status: "active", access_level: "full", accepted_at: "2026-02-01T00:00:00Z" },
    ] }))
    expect((await leadCoachLink(db, CLIENT))?.id).toBe("cc-first")
  })
})

describe("createContactRequest", () => {
  it("creates the request, emails the LEAD coach, logs History", async () => {
    const db = makeFake(seed())
    const out = await createContactRequest(db, { clientId: CLIENT, applicationId: "app-1", appUrl: "https://app.test" })
    expect(out.ok).toBe(true)
    if (!out.ok) return
    expect(out.value.already).toBe(false)
    expect(out.value.request.coach_client_id).toBe("cc-1")
    expect(sentToCoach).toHaveLength(1)
    expect(sentToCoach[0].to).toBe("erin@example.com")
    expect(sentToCoach[0].clientEmail).toBe("lily@example.com")
    expect(sentToCoach[0].boardUrl).toBe("https://app.test/dashboard/network?client_profile_id=client-1&company_id=co-1")
    expect(events.map((e) => e.eventType)).toEqual(["contact_requested"])
  })

  it("a second press returns the open request and does not email again", async () => {
    const db = makeFake(seed())
    await createContactRequest(db, { clientId: CLIENT, applicationId: "app-1", appUrl: "https://app.test" })
    const again = await createContactRequest(db, { clientId: CLIENT, applicationId: "app-1", appUrl: "https://app.test" })
    expect(again.ok && again.value.already).toBe(true)
    expect(sentToCoach).toHaveLength(1)
  })

  it("refuses a job that is not linked to a company", async () => {
    const out = await createContactRequest(makeFake(seed()), { clientId: CLIENT, applicationId: "app-2", appUrl: "x" })
    expect(out.ok ? 0 : out.status).toBe(400)
    expect(sentToCoach).toHaveLength(0)
  })

  it("refuses someone else's job", async () => {
    const out = await createContactRequest(makeFake(seed()), { clientId: CLIENT, applicationId: "app-3", appUrl: "x" })
    expect(out.ok ? 0 : out.status).toBe(403)
  })

  it("refuses when the client has no coach", async () => {
    const out = await createContactRequest(makeFake(seed({ coach_clients: [] })), { clientId: CLIENT, applicationId: "app-1", appUrl: "x" })
    expect(out.ok ? 0 : out.status).toBe(409)
  })
})

describe("notifyContactRequest", () => {
  async function withRequest(over: Partial<Record<string, Row[]>> = {}) {
    const db = makeFake(seed(over))
    const made = await createContactRequest(db, { clientId: CLIENT, applicationId: "app-1", appUrl: "https://app.test" })
    if (!made.ok) throw new Error("setup")
    events.length = 0
    return { db, id: made.value.request.id }
  }

  it("emails the client a link to the contact, closes the request, logs History", async () => {
    const { db, id } = await withRequest()
    const out = await notifyContactRequest(db, { requestId: id, clientId: CLIENT, contactId: "ct-1", actorId: COACH, appUrl: "https://app.test" })
    expect(out.ok).toBe(true)
    if (!out.ok) return
    expect(out.value.request.status).toBe("notified")
    expect(out.value.request.message_action_id).toBe("na-1")
    expect(sentToClient[0]).toMatchObject({ to: "lily@example.com", company: "Globex", contactName: "Pat Lee", hasMessage: true, contactUrl: "https://app.test/dashboard/network/contacts/ct-1" })
    expect(events.map((e) => e.eventType)).toEqual(["contact_request_fulfilled"])
  })

  it("refuses a contact at a different company", async () => {
    const { db, id } = await withRequest()
    const out = await notifyContactRequest(db, { requestId: id, clientId: CLIENT, contactId: "ct-2", actorId: COACH, appUrl: "https://app.test" })
    expect(out.ok ? 0 : out.status).toBe(400)
    expect(sentToClient).toHaveLength(0)
  })

  it("notifies without a suggested message, and says so", async () => {
    const { db, id } = await withRequest({ network_actions: [] })
    const out = await notifyContactRequest(db, { requestId: id, clientId: CLIENT, contactId: "ct-1", actorId: COACH, appUrl: "https://app.test" })
    expect(out.ok).toBe(true)
    if (!out.ok) return
    expect(out.value.request.message_action_id).toBeNull()
    expect(sentToClient[0].hasMessage).toBe(false)
  })

  it("a second notify sends nothing", async () => {
    const { db, id } = await withRequest()
    await notifyContactRequest(db, { requestId: id, clientId: CLIENT, contactId: "ct-1", actorId: COACH, appUrl: "https://app.test" })
    const again = await notifyContactRequest(db, { requestId: id, clientId: CLIENT, contactId: "ct-1", actorId: COACH, appUrl: "https://app.test" })
    expect(again.ok ? 0 : again.status).toBe(409)
    expect(sentToClient).toHaveLength(1)
  })

  it("cannot reach another client's request", async () => {
    const { db, id } = await withRequest()
    const out = await notifyContactRequest(db, { requestId: id, clientId: OTHER, contactId: "ct-1", actorId: COACH, appUrl: "https://app.test" })
    expect(out.ok ? 0 : out.status).toBe(404)
  })

  it("two jobs at one company: each request takes its own contact, email and History entry", async () => {
    const base = seed()
    const db = makeFake(seed({
      signal_applications: [...base.signal_applications, { id: "app-4", profile_id: CLIENT, job_title: "Brand Manager", company_name: "Globex", company_id: "co-1" }],
      network_contacts: [...base.network_contacts, { id: "ct-3", client_profile_id: CLIENT, company_id: "co-1", first_name: "Dana", last_name: "Ruiz" }],
    }))
    const a = await createContactRequest(db, { clientId: CLIENT, applicationId: "app-1", appUrl: "x" })
    const b = await createContactRequest(db, { clientId: CLIENT, applicationId: "app-4", appUrl: "x" })
    if (!a.ok || !b.ok) throw new Error("setup")
    events.length = 0

    // The panel on a Globex contact lists both, each with its job.
    const listed = await listForClient(db, { clientId: CLIENT, companyId: "co-1" })
    expect(listed.requests.filter((r) => r.status === "requested").map((r) => r.job_title).sort()).toEqual(["Brand Manager", "Operations Analyst"])

    const first = await notifyContactRequest(db, { requestId: a.value.request.id, clientId: CLIENT, contactId: "ct-1", actorId: COACH, appUrl: "https://app.test" })
    expect(first.ok).toBe(true)
    // The other request is still open.
    const mid = await listForClient(db, { clientId: CLIENT, companyId: "co-1" })
    expect(mid.requests.find((r) => r.id === b.value.request.id)?.status).toBe("requested")

    const second = await notifyContactRequest(db, { requestId: b.value.request.id, clientId: CLIENT, contactId: "ct-3", actorId: COACH, appUrl: "https://app.test" })
    expect(second.ok).toBe(true)

    const after = await listForClient(db, { clientId: CLIENT, companyId: "co-1" })
    const byJob = Object.fromEntries(after.requests.map((r) => [r.job_title, [r.status, r.contact_id, r.contact_name, r.message_action_id]]))
    expect(byJob).toEqual({
      "Operations Analyst": ["notified", "ct-1", "Pat Lee", "na-1"],
      "Brand Manager": ["notified", "ct-3", "Dana Ruiz", null],
    })
    expect(sentToClient.map((e) => [e.jobTitle, e.contactName])).toEqual([["Operations Analyst", "Pat Lee"], ["Brand Manager", "Dana Ruiz"]])
    expect(events.map((e) => [e.eventType, e.context.title, e.context.contact])).toEqual([
      ["contact_request_fulfilled", "Operations Analyst", "Pat Lee"],
      ["contact_request_fulfilled", "Brand Manager", "Dana Ruiz"],
    ])
  })

  it("puts the request back when the email fails", async () => {
    const { db, id } = await withRequest()
    clientEmailFails = true
    const out = await notifyContactRequest(db, { requestId: id, clientId: CLIENT, contactId: "ct-1", actorId: COACH, appUrl: "https://app.test" })
    expect(out.ok ? 0 : out.status).toBe(500)
    const rows = await db.from("contact_requests").select("*").eq("id", id)
    expect(rows.data[0].status).toBe("requested")
    expect(events).toHaveLength(0)
  })
})

describe("listForCoach", () => {
  it("lists requests for reachable clients only, with names", async () => {
    const db = makeFake(seed())
    await createContactRequest(db, { clientId: CLIENT, applicationId: "app-1", appUrl: "x" })
    const mine = await listForCoach(db, COACH)
    expect(mine.map((r) => [r.client_name, r.job_title, r.company_name, r.status])).toEqual([["Lily Chen", "Operations Analyst", "Globex", "requested"]])
    expect(await listForCoach(db, "stranger")).toEqual([])
  })
})

describe("Networking only jobs", () => {
  it("both emails and the coach list say not applied, until the job moves to Applied", async () => {
    const tables = seed()
    tables.signal_applications[0].application_status = "networking_only"
    const db = makeFake(tables)
    const made = await createContactRequest(db, { clientId: CLIENT, applicationId: "app-1", appUrl: "x" })
    if (!made.ok) throw new Error("setup")
    expect(sentToCoach[0].notApplied).toBe(true)
    expect((await listForCoach(db, COACH))[0].not_applied).toBe(true)

    await notifyContactRequest(db, { requestId: made.value.request.id, clientId: CLIENT, contactId: "ct-1", actorId: COACH, appUrl: "x" })
    expect(sentToClient[0].notApplied).toBe(true)

    tables.signal_applications[0].application_status = "applied"
    expect((await listForCoach(db, COACH))[0].not_applied).toBe(false)
  })

  it("a saved job sends the original email", async () => {
    await createContactRequest(makeFake(seed()), { clientId: CLIENT, applicationId: "app-1", appUrl: "x" })
    expect(sentToCoach[0].notApplied).toBe(false)
  })
})

describe("closeContactRequest", () => {
  async function opened() {
    const db = makeFake(seed())
    const made = await createContactRequest(db, { clientId: CLIENT, applicationId: "app-1", appUrl: "x" })
    if (!made.ok) throw new Error("setup")
    events.length = 0; sentToClient.length = 0
    return { db, id: made.value.request.id }
  }

  it("closes with who and when, logs History, emails nobody", async () => {
    const { db, id } = await opened()
    const out = await closeContactRequest(db, { requestId: id, clientId: CLIENT, actorId: COACH })
    expect(out.ok).toBe(true)
    if (!out.ok) return
    expect(out.value.request.status).toBe("closed")
    expect(out.value.request.closed_by).toBe(COACH)
    expect(out.value.request.closed_at).toBeTruthy()
    expect(events.map((e) => e.eventType)).toEqual(["contact_request_closed"])
    expect(sentToClient).toHaveLength(0)
    const view = await listForClient(db, { clientId: CLIENT, applicationId: "app-1" })
    expect(view.requests[0].closed_by_name).toBe("Erin Coach")
  })

  it("lets the client ask again once closed", async () => {
    const { db, id } = await opened()
    await closeContactRequest(db, { requestId: id, clientId: CLIENT, actorId: COACH })
    const again = await createContactRequest(db, { clientId: CLIENT, applicationId: "app-1", appUrl: "x" })
    expect(again.ok && !again.value.already).toBe(true)
  })

  it("refuses a request that is no longer open, and another client's", async () => {
    const { db, id } = await opened()
    await notifyContactRequest(db, { requestId: id, clientId: CLIENT, contactId: "ct-1", actorId: COACH, appUrl: "x" })
    const late = await closeContactRequest(db, { requestId: id, clientId: CLIENT, actorId: COACH })
    expect(late.ok ? 0 : late.status).toBe(409)
    const theirs = await closeContactRequest(db, { requestId: id, clientId: OTHER, actorId: COACH })
    expect(theirs.ok ? 0 : theirs.status).toBe(404)
  })
})
