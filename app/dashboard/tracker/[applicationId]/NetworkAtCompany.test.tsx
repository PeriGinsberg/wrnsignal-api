// Component tests for "your network at this company".
//
// The four states, and the two rules that matter most in them: a name match
// only ever SUGGESTS (nothing links without a click), and the request shapes
// are not interchangeable, because the endpoint tells an absent company_id from
// an explicit null by key presence. A test that only checked "it posted" would
// pass while turning every link into an unlink.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react"
import { NetworkAtCompany } from "./NetworkAtCompany"

const authFetchMock = vi.fn()
vi.mock("../../network/authFetch", () => ({
  authFetch: (...args: unknown[]) => authFetchMock(...args),
  getToken: async () => "test-token",
  // Real behaviour under a test URL with no ?client_profile_id: no subject,
  // and every href passes through untouched.
  subjectId: () => null,
  withSubject: (href: string) => href,
}))

const json = (body: unknown, ok = true, status = 200) =>
  Promise.resolve({ ok, status, json: async () => body } as unknown as Response)

const COMPANIES = [
  { id: "co-1", name: "Globex", contact_count: 2 },
  { id: "co-2", name: "Initech", contact_count: 0 },
]
const CONTACTS = [
  { id: "ct-1", first_name: "Dana", last_name: "Reed", title: "Head of Ops", stage: "replied" },
  { id: "ct-2", first_name: "Sam", last_name: "Ali", title: null, stage: "identified" },
]

/** Routes each call by URL, so a test never depends on call ordering. */
const NO_REQUESTS = { ok: true, has_coach: true, coach_name: "Erin", requests: [] as unknown[] }

function routeFetch({ companies = COMPANIES, contacts = CONTACTS, requests = NO_REQUESTS as unknown } = {}) {
  return (url: string, init?: RequestInit) => {
    if (String(url).startsWith("/api/network/contact-requests")) {
      if (init?.method === "POST") return json({ ok: true, request: { id: "rq-1" } })
      return json(requests)
    }
    if (String(url).startsWith("/api/network/companies/link-application")) return json({ ok: true })
    if (String(url).startsWith("/api/network/companies")) return json({ ok: true, companies })
    if (String(url).startsWith("/api/network/contacts")) return json({ ok: true, contacts })
    throw new Error(`unexpected url ${url}`)
  }
}

const bodyOf = (call: unknown[]) => JSON.parse((call[1] as RequestInit).body as string)

afterEach(cleanup)
beforeEach(() => {
  authFetchMock.mockReset()
  authFetchMock.mockImplementation(routeFetch())
})

describe("NetworkAtCompany, unlinked with no name match", () => {
  it("offers to add the company, named", async () => {
    render(<NetworkAtCompany applicationId="app-1" companyName="Umbrella Health" jobTitle="Operations Analyst" companyId={null} onChanged={() => {}} />)
    expect(await screen.findByRole("button", { name: /Add Umbrella Health to your board/ })).toBeTruthy()
  })

  it("posts company_name, and does NOT send a company_id key at all", async () => {
    render(<NetworkAtCompany applicationId="app-1" companyName="Umbrella Health" jobTitle="Operations Analyst" companyId={null} onChanged={() => {}} />)
    fireEvent.click(await screen.findByRole("button", { name: /Add Umbrella Health/ }))
    await waitFor(() => expect(authFetchMock.mock.calls.length).toBeGreaterThan(1))
    const body = bodyOf(authFetchMock.mock.calls[1])
    expect(body).toEqual({ application_id: "app-1", company_name: "Umbrella Health" })
    // THE REGRESSION GUARD. `company_id: null` means unlink. If this request
    // carried the key at all, adding a company would clear the link instead.
    expect("company_id" in body).toBe(false)
  })

  it("offers the picker as an escape hatch when the names do not match", async () => {
    render(<NetworkAtCompany applicationId="app-1" companyName="Globex Corp" jobTitle="Operations Analyst" companyId={null} onChanged={() => {}} />)
    const picker = await screen.findByLabelText("Link to a company already on your board")
    fireEvent.change(picker, { target: { value: "co-1" } })
    await waitFor(() => expect(authFetchMock.mock.calls.length).toBeGreaterThan(1))
    expect(bodyOf(authFetchMock.mock.calls[1])).toEqual({ application_id: "app-1", company_id: "co-1" })
  })
})

describe("NetworkAtCompany, unlinked with a name match", () => {
  it("names the matched company and offers to link it", async () => {
    render(<NetworkAtCompany applicationId="app-1" companyName="globex" jobTitle="Operations Analyst" companyId={null} onChanged={() => {}} />)
    // Case-insensitive, the same comparison lower(name) makes in the index.
    expect(await screen.findByRole("button", { name: "Link to Globex" })).toBeTruthy()
  })

  it("SUGGESTS ONLY: nothing is linked until the button is clicked", async () => {
    render(<NetworkAtCompany applicationId="app-1" companyName="Globex" jobTitle="Operations Analyst" companyId={null} onChanged={() => {}} />)
    await screen.findByRole("button", { name: "Link to Globex" })
    // One read. No write.
    expect(authFetchMock.mock.calls.every((c) => !String(c[0]).includes("link-application"))).toBe(true)
  })

  it("posts the matched company_id on click", async () => {
    const onChanged = vi.fn()
    render(<NetworkAtCompany applicationId="app-1" companyName="Globex" jobTitle="Operations Analyst" companyId={null} onChanged={onChanged} />)
    fireEvent.click(await screen.findByRole("button", { name: "Link to Globex" }))
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
    expect(bodyOf(authFetchMock.mock.calls[1])).toEqual({ application_id: "app-1", company_id: "co-1" })
  })

  it("does not treat a near-miss as a match", async () => {
    render(<NetworkAtCompany applicationId="app-1" companyName="Globex Corporation" jobTitle="Operations Analyst" companyId={null} onChanged={() => {}} />)
    expect(await screen.findByRole("button", { name: /Add Globex Corporation to your board/ })).toBeTruthy()
    expect(screen.queryByRole("button", { name: /^Link to/ })).toBeNull()
  })
})

describe("NetworkAtCompany, linked", () => {
  it("lists the contacts with their stage in words", async () => {
    render(<NetworkAtCompany applicationId="app-1" companyName="Globex" jobTitle="Operations Analyst" companyId="co-1" onChanged={() => {}} />)
    expect(await screen.findByRole("link", { name: "Dana Reed" })).toBeTruthy()
    expect(screen.getByText("They replied")).toBeTruthy()
    expect(screen.getByText("Not started")).toBeTruthy()
  })

  it("reads contacts scoped to the company", async () => {
    render(<NetworkAtCompany applicationId="app-1" companyName="Globex" jobTitle="Operations Analyst" companyId="co-1" onChanged={() => {}} />)
    await screen.findByRole("link", { name: "Dana Reed" })
    expect(authFetchMock.mock.calls[0][0]).toBe("/api/network/contacts?company_id=co-1")
  })

  it("says so when the company is linked but empty, and offers to add someone", async () => {
    authFetchMock.mockImplementation(routeFetch({ contacts: [] }))
    render(<NetworkAtCompany applicationId="app-1" companyName="Initech" jobTitle="Operations Analyst" companyId="co-2" onChanged={() => {}} />)
    expect(await screen.findByText(/No one at Initech yet/)).toBeTruthy()
    expect(screen.getByRole("button", { name: "Add a contact at Initech" })).toBeTruthy()
  })

  it("opens the add-contact pop-up in place, with the company filled in", async () => {
    authFetchMock.mockImplementation(routeFetch({ contacts: [] }))
    render(<NetworkAtCompany applicationId="app-1" companyName="Initech" jobTitle="Operations Analyst" companyId="co-2" onChanged={() => {}} />)
    fireEvent.click(await screen.findByTestId("add-contact-here"))
    expect(await screen.findByRole("dialog", { name: "Add a contact" })).toBeTruthy()
    expect(screen.getByDisplayValue("Initech")).toBeTruthy()
  })

  // A job linked by a match ("Globex Corp" to "Globex") must add people to
  // Globex. Under the job's spelling the pop-up would create a second company.
  it("uses the board's spelling of the company, not the job's", async () => {
    render(<NetworkAtCompany applicationId="app-1" companyName="Globex Corp" jobTitle="Operations Analyst" companyId="co-1" onChanged={() => {}} />)
    fireEvent.click(await screen.findByRole("button", { name: "Add a contact at Globex" }))
    expect(await screen.findByDisplayValue("Globex")).toBeTruthy()
  })

  it("links straight to the company in Networking", async () => {
    render(<NetworkAtCompany applicationId="app-1" companyName="Globex" jobTitle="Operations Analyst" companyId="co-1" onChanged={() => {}} />)
    const a = await screen.findByTestId("open-in-networking")
    expect(a.getAttribute("href")).toBe("/dashboard/network?company_id=co-1")
    expect(a.textContent).toContain("Open Globex in Networking")
  })

  /**
   * THE BUG A TESTER FOUND. The linked branch was either/or: the people OR the
   * add link, never both, so a company with one contact offered no way to add a
   * second. Reported as "the add button isn't there" on a seeded company with
   * two contacts, and it genuinely was not.
   */
  it("still offers to add someone when the company ALREADY has contacts", async () => {
    render(<NetworkAtCompany applicationId="app-1" companyName="Globex" jobTitle="Operations Analyst" companyId="co-1" onChanged={() => {}} />)
    expect(await screen.findByRole("link", { name: "Dana Reed" })).toBeTruthy()
    // The people are still there; the add button is additional, not instead.
    expect(screen.getByRole("button", { name: "Add a contact at Globex" })).toBeTruthy()
  })

  /**
   * The control was labelled "Not the right company", which describes the
   * situation instead of naming the action. A tester looking for "unlink"
   * scanned past it on a screen where it was rendered and visible.
   */
  it("names the action 'Unlink' rather than describing the situation", async () => {
    render(<NetworkAtCompany applicationId="app-1" companyName="Globex" jobTitle="Operations Analyst" companyId="co-1" onChanged={() => {}} />)
    expect(await screen.findByRole("button", { name: "Unlink" })).toBeTruthy()
  })

  it("can unlink, sending company_id explicitly null", async () => {
    const onChanged = vi.fn()
    render(<NetworkAtCompany applicationId="app-1" companyName="Globex" jobTitle="Operations Analyst" companyId="co-1" onChanged={onChanged} />)
    fireEvent.click(await screen.findByTestId("unlink-company"))
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
    const call = authFetchMock.mock.calls.find((c) => String(c[0]).includes("link-application"))!
    const body = bodyOf(call)
    expect(body).toEqual({ application_id: "app-1", company_id: null })
    // Explicitly present AND null. Absent would link by name instead.
    expect("company_id" in body).toBe(true)
    expect(body.company_id).toBeNull()
  })
})

describe("NetworkAtCompany, failures", () => {
  it("says the board could not be loaded rather than showing an empty state", async () => {
    authFetchMock.mockImplementation(() => json({ ok: false }, false, 500))
    render(<NetworkAtCompany applicationId="app-1" companyName="Globex" jobTitle="Operations Analyst" companyId="co-1" onChanged={() => {}} />)
    expect(await screen.findByText(/couldn't load your networking board/i)).toBeTruthy()
    // Must NOT read as "nobody works there", which is a different fact.
    expect(screen.queryByText(/No one at Globex yet/)).toBeNull()
  })

  it("surfaces a failed link instead of looking like it worked", async () => {
    authFetchMock.mockImplementation((url: string) =>
      String(url).includes("link-application")
        ? json({ ok: false, error: "Not authorized" }, false, 403)
        : routeFetch()(url))
    const onChanged = vi.fn()
    render(<NetworkAtCompany applicationId="app-1" companyName="Globex" jobTitle="Operations Analyst" companyId={null} onChanged={onChanged} />)
    fireEvent.click(await screen.findByRole("button", { name: "Link to Globex" }))
    expect(await screen.findByText("Not authorized")).toBeTruthy()
    expect(onChanged).not.toHaveBeenCalled()
  })
})

describe("NetworkAtCompany, request a contact from my coach", () => {
  it("offers the request when the client has a coach and nothing is open", async () => {
    render(<NetworkAtCompany applicationId="app-1" companyName="Globex" jobTitle="Operations Analyst" companyId="co-1" onChanged={() => {}} />)
    expect(await screen.findByRole("button", { name: "Request a contact from my coach" })).toBeTruthy()
  })

  it("posts the application id, then shows the open request", async () => {
    let asked = false
    const base = routeFetch()
    authFetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (String(url).startsWith("/api/network/contact-requests")) {
        if (init?.method === "POST") { asked = true; return json({ ok: true, request: { id: "rq-1" } }) }
        return json(asked
          ? { ok: true, has_coach: true, coach_name: "Erin", requests: [{ id: "rq-1", status: "requested", requested_at: "2026-12-14T12:00:00Z", notified_at: null, contact_id: null, contact_name: null, coach_name: "Erin" }] }
          : NO_REQUESTS)
      }
      return base(url, init)
    })
    render(<NetworkAtCompany applicationId="app-1" companyName="Globex" jobTitle="Operations Analyst" companyId="co-1" onChanged={() => {}} />)
    fireEvent.click(await screen.findByTestId("request-contact"))
    expect((await screen.findByTestId("request-chip")).textContent).toBe("Contact requested from Erin on Dec 14")
    const post = authFetchMock.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === "POST" && String(c[0]).includes("contact-requests"))!
    expect(bodyOf(post)).toEqual({ application_id: "app-1" })
    expect(screen.queryByTestId("request-contact")).toBeNull()
  })

  it("hides the request when there is no coach to ask", async () => {
    authFetchMock.mockImplementation(routeFetch({ requests: { ok: true, has_coach: false, coach_name: null, requests: [] } }))
    render(<NetworkAtCompany applicationId="app-1" companyName="Globex" jobTitle="Operations Analyst" companyId="co-1" onChanged={() => {}} />)
    await screen.findByRole("link", { name: "Dana Reed" })
    expect(screen.queryByTestId("request-contact")).toBeNull()
    expect(screen.queryByTestId("request-chip")).toBeNull()
  })

  it("names the contact the coach added, linked", async () => {
    authFetchMock.mockImplementation(routeFetch({ requests: { ok: true, has_coach: true, coach_name: "Erin", requests: [
      { id: "rq-1", status: "notified", requested_at: "2026-12-10T12:00:00Z", notified_at: "2026-12-12T12:00:00Z", contact_id: "ct-9", contact_name: "Pat Lee", coach_name: "Erin" },
    ] } }))
    render(<NetworkAtCompany applicationId="app-1" companyName="Globex" jobTitle="Operations Analyst" companyId="co-1" onChanged={() => {}} />)
    const link = await screen.findByRole("link", { name: "Pat Lee" })
    expect(link.getAttribute("href")).toBe("/dashboard/network/contacts/ct-9")
  })

  it("says who closed a request, and offers the button again", async () => {
    authFetchMock.mockImplementation(routeFetch({ requests: { ok: true, has_coach: true, coach_name: "Erin", requests: [
      { id: "rq-2", status: "closed", requested_at: "2026-12-10T12:00:00Z", notified_at: null, closed_at: "2026-12-12T12:00:00Z", contact_id: null, contact_name: null, coach_name: "Erin", closed_by_name: "Erin" },
    ] } }))
    render(<NetworkAtCompany applicationId="app-1" companyName="Globex" jobTitle="Operations Analyst" companyId="co-1" onChanged={() => {}} />)
    expect((await screen.findByTestId("request-closed")).textContent).toBe("Request closed by Erin on Dec 12.")
    expect(screen.getByTestId("request-contact")).toBeTruthy()
  })
})
