// All contacts / By company view on the Networking board. Same component for
// the coach (?client_profile_id=) and the client, so one test covers both.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, waitFor, cleanup, fireEvent } from "@testing-library/react"
import { NetworkLanding } from "../NetworkLanding"

let params = new URLSearchParams()
const replaceMock = vi.fn()
vi.mock("next/navigation", () => ({
  useSearchParams: () => params,
  useRouter: () => ({ replace: replaceMock, push: vi.fn(), back: vi.fn() }),
  usePathname: () => "/dashboard/network",
}))
const authFetchMock = vi.fn()
vi.mock("../authFetch", () => ({
  authFetch: (...args: unknown[]) => authFetchMock(...args),
  getToken: async () => "test-token",
  subjectId: () => null,
  withSubject: (href: string) => href,
}))

let seq = 0
function c(over: Record<string, unknown> = {}) {
  seq++
  return {
    id: `c${seq}`, first_name: "P", last_name: `Q${seq}`, title: null, stage: "identified",
    relationship: "cold", priority: "B", segment: null, next_due_at: null, next_due_reason: null,
    last_action_at: null, company_id: null, network_companies: null,
    first_touch_at: null, first_replied_at: null, first_chat_at: null, outcome_type: null,
    ...over,
  }
}

const at = (id: string, name: string) => ({ company_id: id, network_companies: { name } })
const DUE = "2020-01-01T12:00:00Z"

const ROSTER = [
  c({ first_name: "Nora" }),
  c({ first_name: "Zed", title: "Analyst", ...at("z", "Zenith") }),
  c({ first_name: "Ada", ...at("a", "acme") }),
  c({ first_name: "Bea", ...at("a", "acme"), next_due_at: DUE, segment: "Alumni" }),
  c({ first_name: "Moe", ...at("m", "Mercer") }),
  // A second company with the same name must stay its own group.
  c({ first_name: "Ike", ...at("m2", "Mercer") }),
]

const FIRST = ROSTER.map((r) => r.first_name as string)
const names = () => screen.queryAllByTestId("contact-card").map((r) => FIRST.find((n) => (r.textContent ?? "").includes(n)) ?? "?")
const shows = (n: string) => screen.queryAllByTestId("contact-card").some((r) => (r.textContent ?? "").includes(n))

afterEach(cleanup)
beforeEach(() => {
  replaceMock.mockReset()
  authFetchMock.mockReset()
  authFetchMock.mockImplementation(() =>
    Promise.resolve({ ok: true, status: 200, json: async () => ({ ok: true, contacts: ROSTER }) } as unknown as Response),
  )
})

async function renderWith(qs: string) {
  params = new URLSearchParams(qs)
  render(<NetworkLanding />)
  await waitFor(() => expect(screen.queryAllByTestId("contacts-search").length).toBe(1))
}

const bands = () => screen.queryAllByTestId("company-band").map((b) => b.textContent)

describe("By company view", () => {
  it("is the default", async () => {
    await renderWith("")
    expect(bands().length).toBe(5)
    expect(screen.getByTestId("contacts-view-company").getAttribute("aria-pressed")).toBe("true")
  })

  it("All contacts is one list, most urgent first, with no company headings", async () => {
    await renderWith("view=all")
    expect(names()[0]).toBe("Bea")
    expect(bands()).toEqual([])
    expect(screen.getByTestId("contacts-view-all").getAttribute("aria-pressed")).toBe("true")
  })

  it("groups A to Z with counts, no company last, most urgent first inside a company", async () => {
    await renderWith("view=company")
    expect(bands()).toEqual(["acme · 2 people", "Mercer · 1 person", "Mercer · 1 person", "Zenith · 1 person", "No company · 1 person"])
    expect(names()).toEqual(["Bea", "Ada", "Moe", "Ike", "Zed", "Nora"])
  })

  it("cards drop the company under a company heading, and keep it in the full list", async () => {
    const zed = () => screen.getAllByTestId("contact-card").find((r) => r.textContent?.includes("Zed"))?.textContent
    await renderWith("view=company")
    expect(zed()).toContain("Analyst")
    expect(zed()).not.toContain("Zenith")
    expect(screen.queryAllByTestId("open-company-panel")).toEqual([])
    cleanup()
    await renderWith("view=all")
    expect(zed()).toContain("Zenith")
    expect(screen.queryAllByTestId("open-company-panel").length).toBe(5)
  })

  it("the switch writes the URL both ways and keeps the filters", async () => {
    await renderWith("segment=Alumni")
    fireEvent.click(screen.getByTestId("contacts-view-all"))
    let url = String(replaceMock.mock.calls.at(-1)?.[0])
    expect(url).toContain("view=all")
    expect(url).toContain("segment=Alumni")
    cleanup()
    await renderWith("view=all&segment=Alumni")
    fireEvent.click(screen.getByTestId("contacts-view-company"))
    url = String(replaceMock.mock.calls.at(-1)?.[0])
    expect(url).not.toContain("view=")
    expect(url).toContain("segment=Alumni")
  })

  it("filters apply, empty companies drop out, and Clear filters keeps the view", async () => {
    await renderWith("view=company&segment=Alumni")
    expect(bands()).toEqual(["acme · 1 person"])
    expect(shows("Ada")).toBe(false)
    cleanup()
    await renderWith("view=all&segment=Alumni")
    fireEvent.click(screen.getByText("Clear filters"))
    expect(String(replaceMock.mock.calls.at(-1)?.[0])).toContain("view=all")
  })
})
