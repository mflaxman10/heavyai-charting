// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

/**
 * Example gallery catalog for vegaChart — the settings-popup example pack.
 *
 * Every example carries metadata the popup UI consumes:
 *   id           — stable key
 *   lane         — "server" | "compiled" | "client" (the render path)
 *   category     — display grouping within the lane
 *   title        — card title
 *   description  — card blurb (also the teaching note)
 *   spec         — the spec object (dialect / vega-lite / vega per lane)
 *   requiresTable— what data the user must supply (server/compiled lanes)
 *
 * Listing API:
 *   vegaChartExamples()                → all examples, lane-grouped
 *   vegaChartExamples({lane})          → filtered
 *   vegaChartExamples({category})
 *   vegaChartExamples({search})        — matches title/description/id
 *   getExample(id)                     — one entry
 *   exampleLanes()                     → ordered lane list with counts
 *   exampleCategories(lane?)           → categories present
 */

import { SERVER_EXAMPLES } from "./server"
import { VL_EXAMPLES } from "./vega-lite"
import { CLIENT_EXAMPLES } from "./client"

export const LANES = [
  {
    id: "server",
    label: "GPU server-rendered",
    blurb:
      "heavydb render grammar — billions of rows on the GPU, PNG out. Only heavydb can do these."
  },
  {
    id: "compiled",
    label: "Compiled from Vega-Lite",
    blurb:
      "Vega-Lite specs inside the server-renderable subset — compiled to the dialect, rendered on GPU."
  },
  {
    id: "client",
    label: "Client-rendered",
    blurb:
      "Full Vega — signals, interactivity, marks and projections the dialect lacks. Rendered by the browser runtime."
  }
]

const ALL = [...SERVER_EXAMPLES, ...VL_EXAMPLES, ...CLIENT_EXAMPLES]

export function vegaChartExamples(filters = {}) {
  let out = ALL
  if (filters.lane) {
    out = out.filter(e => e.lane === filters.lane)
  }
  if (filters.category) {
    out = out.filter(e => e.category === filters.category)
  }
  if (filters.search) {
    const q = filters.search.toLowerCase()
    out = out.filter(
      e =>
        e.id.toLowerCase().includes(q) ||
        e.title.toLowerCase().includes(q) ||
        e.description.toLowerCase().includes(q)
    )
  }
  return out.map(e => ({ ...e }))
}

export function getExample(id) {
  const found = ALL.find(e => e.id === id)
  return found ? { ...found } : undefined
}

/** Lane list with counts — drives the popup's lane tabs. */
export function exampleLanes() {
  return LANES.map(l => ({
    ...l,
    count: ALL.filter(e => e.lane === l.id).length
  }))
}

/** Distinct categories, optionally within one lane. */
export function exampleCategories(lane) {
  const pool = lane ? ALL.filter(e => e.lane === lane) : ALL
  return [...new Set(pool.map(e => e.category))]
}
