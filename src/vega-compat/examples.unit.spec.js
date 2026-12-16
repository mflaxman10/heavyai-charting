// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import { expect } from "chai"
import { checkSpec } from "./capability"
import { validateSpec } from "./schema"
import { compileVegaLite } from "./vl-compile"
import {
  vegaChartExamples,
  getExample,
  exampleLanes,
  exampleCategories,
  LANES
} from "./examples"

describe("example gallery catalog", () => {
  it("lists all examples with metadata", () => {
    const all = vegaChartExamples()
    expect(all.length).to.be.greaterThan(15)
    for (const e of all) {
      expect(e.id).to.be.a("string")
      expect(e.lane).to.be.oneOf(["server", "compiled", "client"])
      expect(e.title).to.be.a("string")
      expect(e.spec).to.be.an("object")
    }
  })

  it("filters by lane, category, and search", () => {
    const server = vegaChartExamples({ lane: "server" })
    expect(server.every(e => e.lane === "server")).to.be.true
    const geo = vegaChartExamples({ category: "geo" })
    expect(geo.every(e => e.category === "geo")).to.be.true
    expect(geo.length).to.be.greaterThan(1)
    const hits = vegaChartExamples({ search: "wind" })
    expect(hits.map(e => e.id)).to.include("windbarbs")
    expect(vegaChartExamples({ search: "nonexistent-xyz" })).to.have.length(0)
  })

  it("exposes lane and category metadata for the popup", () => {
    const lanes = exampleLanes()
    expect(lanes.map(l => l.id)).to.deep.equal(["server", "compiled", "client"])
    for (const l of lanes) {
      expect(l.count).to.be.greaterThan(0)
      expect(l.label).to.be.a("string")
    }
    const cats = exampleCategories("server")
    expect(cats).to.include("point clouds")
    expect(cats).to.include("geo")
  })

  it("getExample round-trips ids", () => {
    const e = getExample("choropleth")
    expect(e.lane).to.equal("server")
    expect(getExample("does-not-exist")).to.be.undefined
  })
})

describe("example conformance — lane contracts", () => {
  for (const e of vegaChartExamples()) {
    it(`${e.id} (${e.lane})`, () => {
      const report = checkSpec(e.spec)
      if (e.lane === "server") {
        const v = validateSpec(e.spec)
        expect(v.errors, JSON.stringify(v.errors)).to.have.length(0)
        expect(report.serverCompatible, JSON.stringify(report.issues)).to.be
          .true
      } else if (e.lane === "compiled") {
        const { vega, report: cr } = compileVegaLite(e.spec, {
          domains: {
            x_scale: [0, 1],
            y_scale: [0, 1],
            color_scale: [0, 1],
            size_scale: [0, 1]
          }
        })
        expect(cr.issues, JSON.stringify(cr.issues)).to.have.length(0)
        expect(vega).to.exist
        const recheck = checkSpec(vega)
        expect(recheck.serverCompatible, JSON.stringify(recheck.issues)).to.be
          .true
      } else {
        // client lane — must exercise something the dialect can't do
        expect(report.serverCompatible).to.be.false
        expect(report.issues.length).to.be.greaterThan(0)
      }
    })
  }
})

describe("examples reference only live tables", () => {
  // Tables confirmed present on the demo server — every example must
  // reference one of these (or no table at all for values/url data).
  const LIVE_TABLES = new Set([
    "r_rgb_flat",
    "r_rgb",
    "r_dem",
    "heavyai_us_states",
    "heavyai_countries"
  ])

  function specTables(spec) {
    const tables = []
    const fromRe = /\bfrom\s+["'`]?([A-Za-z_][\w.]*)/gi
    const scan = d => {
      if (!d || typeof d !== "object") {
        return
      }
      if (typeof d.source === "string") {
        tables.push(d.source)
      }
      if (typeof d.table === "string") {
        tables.push(d.table)
      }
      if (typeof d.sql === "string") {
        for (const m of d.sql.matchAll(fromRe)) {
          tables.push(m[1])
        }
      }
    }
    if (Array.isArray(spec.data)) {
      spec.data.forEach(scan)
    } else {
      scan(spec.data)
    }
    return tables
  }

  for (const e of vegaChartExamples({ lane: "server" }).concat(
    vegaChartExamples({ lane: "compiled" })
  )) {
    it(`${e.id} only references live tables`, () => {
      const refs = specTables(e.spec)
      expect(refs.length, `${e.id} must pull from a table`).to.be.greaterThan(0)
      for (const t of refs) {
        expect(LIVE_TABLES.has(t), `${e.id} references missing table "${t}"`)
          .to.be.true
      }
    })
  }
})

describe("schema validator (T1)", () => {
  it("accepts a well-formed spec", () => {
    const v = validateSpec(getExample("packed-scatter").spec)
    expect(v.valid).to.be.true
  })

  it("rejects non-objects and bad section types", () => {
    expect(validateSpec(null).valid).to.be.false
    expect(validateSpec({ marks: "nope" }).valid).to.be.false
    expect(validateSpec({ data: {} }).valid).to.be.false
  })

  it("catches unresolved references", () => {
    const v = validateSpec({
      data: [{ name: "real", sql: "SELECT 1" }],
      scales: [
        { name: "x", type: "linear", domain: { data: "ghost", field: "f" } }
      ],
      marks: [
        {
          type: "points",
          from: { data: "ghost" },
          properties: { x: { scale: "phantom", field: "f" } }
        }
      ]
    })
    expect(v.valid).to.be.false
    const msgs = v.errors.map(e => e.message).join(";")
    expect(msgs).to.include("ghost")
    expect(msgs).to.include("phantom")
  })

  it("requires a data input and flags multi-source entries", () => {
    const noSrc = validateSpec({ data: [{ name: "x" }] })
    expect(noSrc.valid).to.be.false
    const twoSrc = validateSpec({
      data: [{ name: "x", sql: "SELECT 1", source: "t" }]
    })
    expect(twoSrc.valid).to.be.false
  })

  it("validates projection bounds shape", () => {
    const v = validateSpec({
      projections: [{ name: "p", type: "mercator", bounds: { x: [0] } }]
    })
    expect(v.valid).to.be.false
    expect(v.errors[0].path).to.include("bounds")
  })
})
