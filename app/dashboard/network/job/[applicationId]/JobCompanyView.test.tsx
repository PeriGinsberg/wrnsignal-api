// The page the JobFit bar's Networking stop opens: it links on arrival, asks
// only when told to, shows people first, and offers the right buttons.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { JobCompanyView } from "./JobCompanyView"

const authFetchMock = vi.fn()
let subject: string | null = null
vi.mock("../../authFetch", () => ({
  authFetch: (...args: unknown[]) => authFetchMock(...args),
  subjectId: () => subject,
  withSubject: (href: string) => (subject ? `${href}?client_profile_id=${subject}` : href),
  networkingWorkbookHref: (id: string) => `/dashboard/workbooks/${id}`,
}))

const json = (body: unknown, ok = true, status = 200) =>
  Promise.resolve({ ok, status, json: async () => body } as unknown as Response)

const LINKED = { ok: true, state: "linked", company: { id: "co-1", name: "Globex" }, created: true, jobTitle: "Analyst" }
const CHOOSE = { ok: true, state: "choose", name: "Globex Corp", suggestions: [{ id: "co-1", name: "Globex" }], jobTitle: "Analyst" }
const DANA = { id: "ct-1", first_name: "Dana", last_name: "Reed", title: "Head of Ops", stage: "replied", company_id: "co-1", next_due_at: null, last_action_at: null, network_companies: { name: "Globex" } }

function route({ first = LINKED as unknown, contacts = [] as unknown[], hasCoach = true, requests = [] as unknown[] } = {}) {
  return (url: string, init?: RequestInit) => {
    if (url.startsWith("/api/network/companies/link-job")) {
      return json(JSON.parse(String(init?.body)).choice ? LINKED : first)
    }
    if (url.startsWith("/api/network/contact-requests")) return json({ ok: true, has_coach: hasCoach, coach_name: "Erin", requests })
    if (url.startsWith("/api/network/contacts")) return json({ ok: true, contacts })
    if (url.startsWith("/api/network/companies")) return json({ ok: true, companies: [{ id: "co-1", name: "Globex" }] })
    throw new Error(`unexpected url ${url}`)
  }
}
const linkBodies = () => authFetchMock.mock.calls.filter((c) => String(c[0]).includes("link-job")).map((c) => JSON.parse(c[1].body))

afterEach(cleanup)
beforeEach(() => {
  subject = null
  authFetchMock.mockReset()
  authFetchMock.mockImplementation(route())
})

describe("JobCompanyView", () => {
  it("links on arrival and offers both buttons at an empty company", async () => {
    render(<JobCompanyView applicationId="app-1" />)
    expect(await screen.findByRole("button", { name: "Add a contact at Globex" })).toBeTruthy()
    expect(await screen.findByRole("button", { name: "Request a contact from my coach" })).toBeTruthy()
    expect(screen.getByRole("heading", { name: "Globex" })).toBeTruthy()
    expect(linkBodies()).toEqual([{ application_id: "app-1" }])
  })

  it("opens the pop-up with the company filled in", async () => {
    render(<JobCompanyView applicationId="app-1" />)
    fireEvent.click(await screen.findByTestId("add-contact-here"))
    expect(await screen.findByRole("dialog", { name: "Add a contact" })).toBeTruthy()
    expect(screen.getByDisplayValue("Globex")).toBeTruthy()
  })

  it("shows people first, then Add someone else", async () => {
    authFetchMock.mockImplementation(route({ contacts: [DANA] }))
    render(<JobCompanyView applicationId="app-1" />)
    const add = await screen.findByRole("button", { name: "Add someone else" })
    const card = screen.getByTestId("contact-card")
    expect(card.compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.queryByText(/No one at/)).toBeNull()
  })

  it("has no request button without a coach", async () => {
    authFetchMock.mockImplementation(route({ hasCoach: false }))
    render(<JobCompanyView applicationId="app-1" />)
    await screen.findByTestId("add-contact-here")
    await waitFor(() => expect(authFetchMock.mock.calls.some((c) => String(c[0]).includes("contact-requests"))).toBe(true))
    expect(screen.queryByTestId("request-contact")).toBeNull()
  })

  it("asks Match or Create new, then opens the matched company", async () => {
    authFetchMock.mockImplementation(route({ first: CHOOSE }))
    render(<JobCompanyView applicationId="app-1" />)
    expect(await screen.findByRole("button", { name: "Create new: Globex Corp" })).toBeTruthy()
    expect(screen.queryByTestId("add-contact-here")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Match to Globex" }))
    expect(await screen.findByRole("button", { name: "Add a contact at Globex" })).toBeTruthy()
    expect(linkBodies()[1]).toEqual({ application_id: "app-1", choice: "co-1" })
  })

  it("Create new sends create", async () => {
    authFetchMock.mockImplementation(route({ first: CHOOSE }))
    render(<JobCompanyView applicationId="app-1" />)
    fireEvent.click(await screen.findByRole("button", { name: "Create new: Globex Corp" }))
    await waitFor(() => expect(linkBodies()[1]).toEqual({ application_id: "app-1", choice: "create" }))
  })

  it("gives a coach Add but not Request, and shows what the client asked for", async () => {
    subject = "client-1"
    authFetchMock.mockImplementation(route({ requests: [{ id: "rq", status: "requested", requested_at: "2026-12-14T12:00:00Z" }] }))
    render(<JobCompanyView applicationId="app-1" />)
    expect((await screen.findByTestId("request-chip")).textContent).toBe("Contact requested by the client on Dec 14")
    expect(screen.getByRole("button", { name: "Add a contact at Globex" })).toBeTruthy()
    expect(screen.queryByTestId("request-contact")).toBeNull()
  })

  it("never offers a coach the request button", async () => {
    subject = "client-1"
    render(<JobCompanyView applicationId="app-1" />)
    await screen.findByTestId("add-contact-here")
    await waitFor(() => expect(authFetchMock.mock.calls.some((c) => String(c[0]).includes("contact-requests"))).toBe(true))
    expect(screen.queryByTestId("request-contact")).toBeNull()
  })

  it("shows the server's reason when linking fails", async () => {
    authFetchMock.mockImplementation(() => json({ ok: false, error: "Not authorized" }, false, 403))
    render(<JobCompanyView applicationId="app-1" />)
    expect((await screen.findByRole("alert")).textContent).toBe("Not authorized")
    expect(screen.queryByTestId("add-contact-here")).toBeNull()
  })
})
