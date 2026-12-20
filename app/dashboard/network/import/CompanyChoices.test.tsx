// The import preview's "Confirm companies" step, with Gillian Faski's names:
// a workbook company that only looks like one on the board is asked once, with
// nothing pre-chosen, and each answer is reported by workbook name.

import { describe, it, expect, vi, afterEach } from "vitest"
import { render, screen, fireEvent, cleanup, within } from "@testing-library/react"
import { CompanyChoices, type CompanyChoice } from "./CompanyChoices"

afterEach(cleanup)

const QUESTIONS: CompanyChoice[] = [
  {
    name: "UNC School of Law", rows: 2, choice: null,
    suggestions: [
      { id: "unc-law", name: "University of North Carolina at Chapel Hill - School of Law", reason: "name_and_domain" },
      { id: "unc", name: "UNC-Chapel Hill", reason: "domain" },
    ],
  },
  {
    name: "NC State Shelton Leadership Center", rows: 1, choice: "create",
    suggestions: [{ id: "nc-live", name: "NC State LIVE", reason: "domain" }],
  },
]

describe("CompanyChoices", () => {
  it("asks once per name, offers each suggestion with its reason, and Create new", () => {
    render(<CompanyChoices questions={QUESTIONS} boardName="Gillian Faski" busy={false} onAnswer={() => {}} />)
    const selects = screen.getAllByTestId("company-choice") as HTMLSelectElement[]
    expect(selects).toHaveLength(2)
    const labels = within(selects[0]).getAllByRole("option").map((o) => o.textContent)
    expect(labels).toEqual([
      "Choose…",
      "Match to University of North Carolina at Chapel Hill - School of Law (similar name, same email domain)",
      "Match to UNC-Chapel Hill (same email domain)",
      "Create new: UNC School of Law",
    ])
    expect(screen.getByTestId("company-choices").textContent).toContain("2 contacts")
  })

  it("pre-chooses nothing, and shows an answer already given", () => {
    render(<CompanyChoices questions={QUESTIONS} boardName={null} busy={false} onAnswer={() => {}} />)
    const selects = screen.getAllByTestId("company-choice") as HTMLSelectElement[]
    expect(selects[0].value).toBe("")
    expect(selects[1].value).toBe("create")
  })

  it("reports the answer by workbook name", () => {
    const onAnswer = vi.fn()
    render(<CompanyChoices questions={QUESTIONS} boardName={null} busy={false} onAnswer={onAnswer} />)
    fireEvent.change(screen.getAllByTestId("company-choice")[0], { target: { value: "unc-law" } })
    expect(onAnswer).toHaveBeenCalledWith("UNC School of Law", "unc-law")
  })
})
