// The copy on a contact request (CONTACT_REQUEST_CC_EMAIL): really CC'd in
// production, only named in the subject everywhere else.

import { describe, it, expect, afterEach, beforeEach, vi } from "vitest"

const sent: any[] = []
vi.mock("@/lib/postmark", () => ({
  FROM_EMAIL: "from@example.com",
  CLIENT_STREAM: "client",
  INTERNAL_STREAM: "internal",
  getPostmarkClient: () => ({ sendEmailWithTemplate: async (m: any) => { sent.push(m); return { MessageID: "m-1" } } }),
}))

import { sendContactRequestToCoach } from "./sendContactRequestEmails"

const ORIGINAL = { ...process.env }
beforeEach(() => { sent.length = 0 })
afterEach(() => { process.env = { ...ORIGINAL } })

const on = (host: string, cc?: string) => {
  process.env.VERCEL_ENV = "production"
  process.env.VERCEL_PROJECT_PRODUCTION_URL = host
  if (cc === undefined) delete process.env.CONTACT_REQUEST_CC_EMAIL
  else process.env.CONTACT_REQUEST_CC_EMAIL = cc
}
const PROD = "wrnsignal-api.vercel.app"
const STAGING = "wrnsignal-api-staging.vercel.app"

const send = (over: { to?: string; notApplied?: boolean } = {}) => sendContactRequestToCoach({
  to: "lead@example.com", coachName: "Lead Coach", clientName: "Test Client", clientEmail: "client@example.com",
  jobTitle: "Analyst", company: "Acme", boardUrl: "https://example.com", notApplied: false, ...over,
})

describe("contact request copy", () => {
  it.each([false, true])("production CCs the setting, To stays the coach (notApplied %s)", async (notApplied) => {
    on(PROD, "copy@example.com")
    expect((await send({ notApplied })).ok).toBe(true)
    expect(sent[0]).toMatchObject({ To: "lead@example.com", Cc: "copy@example.com", ReplyTo: "client@example.com" })
    expect(sent[0].TemplateModel).toMatchObject({ subject_prefix: "", not_applied: notApplied })
  })

  it("staging mails nobody but the redirect, and the subject names the copy", async () => {
    on(STAGING, "copy@example.com")
    await send()
    expect(sent[0].To).not.toBe("lead@example.com")
    expect(sent[0].Cc).toBeUndefined()
    expect(sent[0].TemplateModel.subject_prefix).toContain("-> lead@example.com, cc copy@example.com]")
  })

  it.each([undefined, "", "not-an-address", "LEAD@example.com"])("setting %s: sent with no copy", async (cc) => {
    on(PROD, cc)
    expect((await send()).ok).toBe(true)
    expect(sent[0]).toMatchObject({ To: "lead@example.com" })
    expect(sent[0].Cc).toBeUndefined()
  })
})
