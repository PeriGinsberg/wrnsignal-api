// lib/network-tracker/import-parse.ts
// SERVER-ONLY spreadsheet parsing for the import. XLSX via read-excel-file
// (maintained, robust — handles namespace-prefixed / tool-generated workbooks
// that exceljs could not), CSV via papaparse. Turns an uploaded Buffer into a
// normalised string grid, detects the header row, and pulls sample rows for the
// preview. See IMPORT.md §1, §2.

import readXlsxFile from "read-excel-file/node"
import Papa from "papaparse"
import { unzipSync, zipSync } from "fflate"
import { guessMapping } from "./import-fields"

export const MAX_ROWS = 1000 // reject bigger files with a clear message (IMPORT.md §1)

// Flatten a parsed cell value to plain text. read-excel-file yields strings,
// numbers, booleans, Dates, or null.
function cellText(v: any): string {
  if (v == null) return ""
  if (v instanceof Date) return v.toISOString().slice(0, 10)
  return String(v)
}

export type ParsedFile = { sheets: string[]; sheet: string; grid: string[][] }

// An inline-string cell with no text: <c r="F2" t="inlineStr"/> (or with an
// empty body). openpyxl writes one for every "" it is given, e.g. a blank
// LinkedIn URL. read-excel-file throws on it ("Couldn't read inline string
// cell value") and the whole file fails, so it becomes a plain empty cell.
const EMPTY_INLINE_CELL = /<c\b([^>]*?)\s+t=["']inlineStr["']([^>]*?)\s*(?:\/>|>\s*<\/c>)/g

export function repairEmptyInlineStrings(buffer: Buffer): Buffer {
  let files: Record<string, Uint8Array>
  try {
    files = unzipSync(new Uint8Array(buffer))
  } catch {
    return buffer // not a zip: let read-excel-file report it
  }
  let changed = false
  for (const name of Object.keys(files)) {
    if (!/^xl\/worksheets\/[^/]+\.xml$/.test(name)) continue
    const xml = Buffer.from(files[name]).toString("utf-8")
    const fixed = xml.replace(EMPTY_INLINE_CELL, "<c$1$2/>")
    if (fixed !== xml) {
      files[name] = new Uint8Array(Buffer.from(fixed, "utf-8"))
      changed = true
    }
  }
  return changed ? Buffer.from(zipSync(files)) : buffer
}

// Parse one sheet (default: first) into a rectangular string grid.
export async function parseFile(buffer: Buffer, filename: string, sheet?: string): Promise<ParsedFile> {
  const isCsv = filename.toLowerCase().endsWith(".csv")
  if (isCsv) {
    const text = buffer.toString("utf-8")
    const parsed = Papa.parse<string[]>(text, { skipEmptyLines: false })
    const grid = (parsed.data as string[][]).map((r) => (Array.isArray(r) ? r.map((c) => (c ?? "").toString()) : []))
    return { sheets: ["CSV"], sheet: "CSV", grid }
  }

  buffer = repairEmptyInlineStrings(buffer)

  // read-excel-file with getSheets:true returns [{ sheet, data }] (names + grids).
  const info: any[] = await (readXlsxFile as any)(buffer, { getSheets: true })
  const names: string[] = (info ?? []).map((s) => s.sheet ?? s.name).filter(Boolean)
  if (names.length === 0) return { sheets: [], sheet: "", grid: [] }
  const chosen = sheet && names.includes(sheet) ? sheet : names[0]

  // Prefer the grid returned alongside the name; fall back to a per-sheet read.
  const found = (info ?? []).find((s) => (s.sheet ?? s.name) === chosen)
  const data: any[][] = Array.isArray(found?.data)
    ? found.data
    : ((await (readXlsxFile as any)(buffer, { sheet: chosen })) as any[][])

  const grid = (data ?? []).map((r) => (Array.isArray(r) ? r.map(cellText) : []))
  return { sheets: names, sheet: chosen, grid }
}

// Rows below the header that actually carry data (any non-empty cell).
export function dataRows(grid: string[][], headerRow: number): string[][] {
  return grid.slice(headerRow + 1).filter((r) => r.some((c) => (c ?? "").trim() !== ""))
}

// Header-row detection (IMPORT.md §2): scan the first ~10 rows and pick the one
// that most looks like headers — many short-text cells, few long sentences, and
// followed by a similarly-filled row. Never assume row 1.
//
// A cell that IS a known column name ("First Name", "Email", "Company") counts
// far more than any shape signal. Shape alone lost on Jasyn Altchek's
// workbook: the real header sat over a row with three optional cells blank, so
// it missed the follow bonus, and a fully-filled alum row further down scored
// higher. That row became the "header", nothing mapped to a name, and all 51
// contacts were skipped. Data rows rarely hold column names; a header row is
// made of them.
export function detectHeaderRow(grid: string[][]): number {
  const limit = Math.min(10, grid.length)
  let best = 0
  let bestScore = -Infinity
  for (let i = 0; i < limit; i++) {
    const row = grid[i] ?? []
    const nonEmpty = row.filter((c) => (c ?? "").trim() !== "").length
    if (nonEmpty === 0) continue
    const longCells = row.filter((c) => (c ?? "").trim().length > 40).length
    const shortCells = row.filter((c) => {
      const t = (c ?? "").trim()
      return t.length > 0 && t.length <= 40 && !/[.!?]\s/.test(t) // not a sentence
    }).length
    const next = grid[i + 1] ?? []
    const nextNonEmpty = next.filter((c) => (c ?? "").trim() !== "").length
    const followBonus = nextNonEmpty >= Math.max(1, nonEmpty - 1) ? 2 : 0
    const knownHeaders = guessMapping(row.map((c) => c ?? "")).filter(Boolean).length
    const score = shortCells - longCells * 3 + followBonus + knownHeaders * 3
    if (score > bestScore) { bestScore = score; best = i }
  }
  return best
}
