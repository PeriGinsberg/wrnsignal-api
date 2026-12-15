// Segment filter and Segment sort on the Networking board. Same component for
// the coach (?client_profile_id=) and the client, so one test covers both.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, waitFor, cleanup, fireEvent } from "@testing-library/react"
import { NetworkLanding } from "../NetworkLanding"
import { sortBySegment, segmentOptions } from "./contactOrder"
import type { Contact } from "./ContactRow"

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

const ROSTER = [
  c({ first_name: "Nora", segment: null }),
  c({ first_name: "Zed", segment: "warm intros" }),
  c({ first_name: "Ada", segment: "Alumni", stage: "replied" }),
  c({ first_name: "Bea", segment: "Alumni" }),
  c({ first_name: "Cy", segment: "" }),
  c({ first_name: "Moe", segment: "Mentors" }),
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

describe("Segment filter", () => {
  it("offers All plus each segment on the board, A to Z, no blank option", async () => {
    await renderWith("")
    const opts = [...(screen.getByTestId("contacts-segment-filter") as HTMLSelectElement).options].map((o) => o.textContent)
    expect(opts).toEqual(["All segments", "Alumni", "Mentors", "warm intros"])
  })

  it("picking a segment writes it to the URL", async () => {
    await renderWith("")
    fireEvent.change(screen.getByTestId("contacts-segment-filter"), { target: { value: "Alumni" } })
    expect(String(replaceMock.mock.calls.at(-1)?.[0])).toContain("segment=Alumni")
  })

  it("shows only that segment's rows", async () => {
    await renderWith("segment=Alumni")
    expect(shows("Ada")).toBe(true)
    expect(shows("Bea")).toBe(true)
    expect(shows("Zed")).toBe(false)
    expect(shows("Nora")).toBe(false)
  })

  it("works together with the other filters", async () => {
    await renderWith("segment=Alumni&stage=replied")
    expect(shows("Ada")).toBe(true)
    expect(shows("Bea")).toBe(false)
  })
})

describe("Segment filter merges spellings", () => {
  it("one option for segments that differ only by capitals or spacing", () => {
    expect(segmentOptions(["Vandy alum", "Vandy Alum", " vandy  alum ", "Vandy alum", "Duke", null, ""])).toEqual([
      { key: "duke", label: "Duke" },
      { key: "vandy alum", label: "Vandy alum" },
    ])
  })

  it("picking the merged option shows every spelling, and an old link in another spelling still works", async () => {
    authFetchMock.mockImplementation(() =>
      Promise.resolve({ ok: true, status: 200, json: async () => ({ ok: true, contacts: [
        c({ first_name: "Vic", segment: "Vandy alum" }),
        c({ first_name: "Val", segment: "Vandy  Alum" }),
        c({ first_name: "Dee", segment: "Duke" }),
      ] }) } as unknown as Response),
    )
    await renderWith("segment=VANDY%20ALUM")
    const select = screen.getByTestId("contacts-segment-filter") as HTMLSelectElement
    expect([...select.options].map((o) => o.textContent)).toEqual(["All segments", "Duke", "Vandy Alum"])
    // A tie (one contact each): the first spelling A to Z, capitals first.
    expect(select.value).toBe("Vandy Alum")
    expect(shows("Vic")).toBe(true)
    expect(shows("Val")).toBe(true)
    expect(shows("Dee")).toBe(false)
  })
})

describe("Segment sort", () => {
  it("orders A to Z, case-insensitive, blank segments last, with segment headings", async () => {
    await renderWith("view=all&sort=segment")
    await waitFor(() => expect(screen.queryAllByTestId("contact-card").length).toBe(6))
    const order = names()
    expect(order.slice(0, 2).sort()).toEqual(["Ada", "Bea"])
    expect(order.slice(2, 4)).toEqual(["Moe", "Zed"])
    expect(order.slice(4).sort()).toEqual(["Cy", "Nora"])
    expect(screen.getByTestId("segment-band-0").textContent).toContain("Alumni")
    expect(screen.getByTestId("segment-band-3").textContent).toContain("No segment")
  })

  it("combines with the filter", async () => {
    await renderWith("sort=segment&segment=Mentors")
    expect(names()).toEqual(["Moe"])
  })

  it("Clear filters leaves the sort alone", async () => {
    await renderWith("sort=segment&segment=Mentors")
    fireEvent.click(screen.getByText("Clear filters"))
    const url = String(replaceMock.mock.calls.at(-1)?.[0])
    expect(url).toContain("sort=segment")
    expect(url).not.toContain("segment=Mentors")
  })
})

describe("sortBySegment", () => {
  it("is stable inside a segment and keeps exact-text variants adjacent", () => {
    const rows = [
      { id: "1", segment: "Vandy Alum" }, { id: "2", segment: null }, { id: "3", segment: "vandy alum" },
      { id: "4", segment: "Vandy Alum" }, { id: "5", segment: "Apex" },
    ] as unknown as Contact[]
    expect(sortBySegment(rows).map((r) => r.id)).toEqual(["5", "1", "4", "3", "2"])
  })
})
