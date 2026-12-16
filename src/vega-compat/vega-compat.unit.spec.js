// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import { expect } from "chai"
import { checkSpec } from "./capability"
import { compileVegaLite } from "./vl-compile"
import { MARK_TYPES, SCALE_TYPES, SYMBOL_SHAPES } from "./dialect"

describe("vega-compat capability checker", () => {
  it("accepts a minimal dialect spec", () => {
    const r = checkSpec({
      width: 256,
      height: 256,
      data: [{ name: "t", sql: "SELECT * FROM tbl" }],
      scales: [{ name: "x", type: "linear", domain: [0, 1], range: [0, 256] }],
      projections: [],
      marks: [
        {
          type: "points",
          from: { data: "t" },
          format: { type: "rows" },
          properties: {
            x: { field: "lon" },
            y: { field: "lat" },
            size: 4,
            fillColor: "#22A7F0"
          }
        }
      ]
    })
    expect(r.dialect).to.equal("heavydb")
    expect(r.serverCompatible).to.be.true
    expect(r.issues).to.have.length(0)
  })

  it("rejects unsupported mark/scale/projection types in dialect specs", () => {
    const r = checkSpec({
      scales: [{ name: "s", type: "quantile", domain: [0, 1] }],
      projections: [{ name: "p", type: "albers" }],
      marks: [{ type: "text", from: { data: "t" } }]
    })
    expect(r.serverCompatible).to.be.false
    const feats = r.issues.map(i => i.feature)
    expect(feats).to.include("quantile")
    expect(feats).to.include("albers")
    expect(feats).to.include("text")
  })

  it("warns on data-referenced domains over sql data entries", () => {
    const r = checkSpec({
      data: [{ name: "d", sql: "SELECT x FROM t" }],
      scales: [
        { name: "x", type: "linear", domain: { data: "d", field: "x" } }
      ],
      marks: []
    })
    expect(r.warnings.some(w => w.feature === "data-referenced domain")).to.be
      .true
  })

  it("rejects source-table data entries (fail at render on live server)", () => {
    const r = checkSpec({
      data: [{ name: "d", source: "tbl" }],
      scales: [{ name: "x", type: "linear", domain: [0, 1] }],
      marks: []
    })
    expect(r.serverCompatible).to.be.false
    expect(r.issues.some(i => i.feature === "tbl")).to.be.true
  })

  it("detects full-Vega specs and flags client-only features", () => {
    const r = checkSpec({
      $schema: "https://vega.github.io/schema/vega/v5.json",
      signals: [{ name: "hover" }],
      marks: [{ type: "rect" }]
    })
    expect(r.dialect).to.equal("vega")
    expect(r.serverCompatible).to.be.false
    expect(r.issues.some(i => i.feature === "signals")).to.be.true
    expect(r.issues.some(i => i.feature === "rect")).to.be.true
  })

  it("detects Vega-Lite and gates the compilable subset", () => {
    const good = checkSpec({
      $schema: "https://vega.github.io/schema/vega-lite/v5.json",
      mark: "point",
      encoding: {
        x: { field: "a", type: "quantitative" },
        y: { field: "b", type: "quantitative" },
        color: { field: "c", type: "nominal" }
      },
      data: { source: "tbl" }
    })
    expect(good.dialect).to.equal("vega-lite")
    expect(good.serverCompatible).to.be.true

    const bad = checkSpec({
      mark: "bar",
      encoding: { x: { field: "a", type: "quantitative" } }
    })
    expect(bad.serverCompatible).to.be.false
    expect(bad.issues[0].feature).to.equal("bar")
  })

  it("rejects VL composition, params, and non-mercator projections", () => {
    for (const spec of [
      { mark: "point", facet: { row: { field: "c" } } },
      { mark: "point", params: [{ name: "sel", select: "interval" }] },
      { mark: "geoshape", projection: { type: "albersUsa" } }
    ]) {
      const r = checkSpec({ ...spec, encoding: {} })
      expect(r.serverCompatible).to.be.false
    }
  })

  it("rejects unsupported VL transforms and aggregates", () => {
    const r = checkSpec({
      mark: "point",
      transform: [{ loess: { on: "x", groupby: ["y"] } }],
      encoding: { x: { field: "a", aggregate: "q1" } }
    })
    const feats = r.issues.map(i => i.feature)
    expect(feats).to.include("loess")
    expect(feats).to.include("q1")
  })
})

describe("vl-compile", () => {
  it("compiles a scatter spec against a source table", () => {
    const { vega, report } = compileVegaLite(
      {
        mark: "point",
        data: { source: "flights" },
        encoding: {
          x: { field: "lon", type: "quantitative" },
          y: { field: "lat", type: "quantitative" },
          color: { field: "carrier", type: "nominal" }
        }
      },
      { width: 800, height: 600 }
    )
    expect(report.issues).to.have.length(0)
    expect(vega.width).to.equal(800)
    expect(vega.data).to.have.length(1)
    // source-table input compiles to a sql entry — the `source` data form
    // fails catalog lookup at render on the live server (verified)
    expect(vega.data[0].sql).to.equal('SELECT * FROM flights')
    expect(vega.marks).to.have.length(1)
    expect(vega.marks[0].type).to.equal("points")
    const xs = vega.scales.find(s => s.name === "x_scale")
    // sql-backed data → domain must resolve via MIN/MAX (resolve-domain note)
    expect(xs.domain).to.equal(null)
    expect(report.notes.some(n => n.severity === "resolve-domain")).to.be.true
    expect(vega.marks[0].properties.fillColor).to.deep.equal({
      scale: "color_scale",
      field: "carrier"
    })
  })

  it("flags unresolved literal domains for sql-backed data", () => {
    const { vega, report } = compileVegaLite({
      mark: "point",
      data: { sql: "SELECT lon, lat FROM flights" },
      encoding: {
        x: { field: "lon", type: "quantitative" },
        y: { field: "lat", type: "quantitative" }
      }
    })
    expect(report.notes.some(n => n.severity === "resolve-domain")).to.be.true
    // caller-supplied domains resolve it
    const r2 = compileVegaLite(
      {
        mark: "point",
        data: { sql: "SELECT lon, lat FROM flights" },
        encoding: {
          x: { field: "lon", type: "quantitative" },
          y: { field: "lat", type: "quantitative" }
        }
      },
      { domains: { x_scale: [-180, 180], y_scale: [-90, 90] } }
    )
    expect(
      r2.report.notes.filter(n => n.severity === "resolve-domain")
    ).to.have.length(0)
    expect(
      r2.vega.scales.find(s => s.name === "x_scale").domain
    ).to.deep.equal([-180, 180])
  })

  it("pushes filters and aggregates into the data SQL", () => {
    const { vega, report } = compileVegaLite(
      {
        mark: "point",
        data: { source: "flights" },
        transform: [
          { filter: { field: "depdelay", gt: 30 } },
          {
            aggregate: [
              { op: "mean", field: "depdelay", as: "avg_delay" },
              { op: "count", as: "n" }
            ],
            groupby: ["carrier"]
          }
        ],
        encoding: {
          x: { field: "carrier", type: "nominal" },
          y: { field: "avg_delay", type: "quantitative" },
          size: { field: "n", type: "quantitative" }
        }
      },
      {
        domains: {
          x_scale: ["AA", "UA"],
          y_scale: [0, 60],
          size_scale: [1, 1000]
        }
      }
    )
    expect(report.issues).to.have.length(0)
    const sql = vega.data[0].sql
    expect(sql).to.include("GROUP BY")
    expect(sql).to.include("AVG(")
    expect(sql).to.include("depdelay > 30")
    expect(sql).to.include("COUNT(*)")
  })

  it("routes non-pushdownable transforms to client with an error report", () => {
    const { vega, report } = compileVegaLite({
      mark: "point",
      data: { source: "t" },
      transform: [{ loess: { on: "x", groupby: ["y"] } }],
      encoding: { x: { field: "a", type: "quantitative" } }
    })
    expect(vega).to.be.null
    expect(report.issues.some(i => i.feature === "loess")).to.be.true
  })

  it("maps geoshape → polys mark with mercator projection", () => {
    const { vega, report } = compileVegaLite(
      {
        mark: "geoshape",
        data: { source: "counties" },
        encoding: {
          color: { field: "pop", type: "quantitative" }
        }
      },
      { domains: { color_scale: [0, 1e6] } }
    )
    expect(report.issues).to.have.length(0)
    expect(vega.marks[0].type).to.equal("polys")
    expect(vega.data[0].format).to.equal("polys")
    expect(vega.projections[0].type).to.equal("mercator")
  })

  it("maps circle/square marks to the symbols enum", () => {
    const { vega } = compileVegaLite(
      {
        mark: "square",
        data: { source: "t" },
        encoding: {
          longitude: { field: "lon" },
          latitude: { field: "lat" }
        }
      },
      { domains: {} }
    )
    expect(vega.marks[0].type).to.equal("symbol")
    expect(vega.marks[0].properties.shape).to.equal("square")
    // lonLat format is rejected by the live server — no format emitted
    expect(vega.data[0].format).to.equal(undefined)
    // symbol marks size via width/height, not size
    expect(vega.marks[0].properties.width).to.exist
  })

  it("produces a checker-valid dialect spec", () => {
    const { vega } = compileVegaLite(
      {
        mark: "line",
        data: { source: "t" },
        encoding: {
          x: { field: "ts", type: "temporal" },
          y: { field: "v", type: "quantitative" }
        }
      },
      { domains: { x_scale: [0, 100], y_scale: [0, 10] } }
    )
    const recheck = checkSpec(vega)
    expect(recheck.dialect).to.equal("heavydb")
    expect(recheck.serverCompatible).to.be.true
    expect(recheck.warnings).to.have.length(0)
  })

  it("exposes the dialect matrix for documentation/tooling", () => {
    expect(MARK_TYPES).to.include("points")
    expect(MARK_TYPES).to.not.include("rect")
    expect(SCALE_TYPES).to.include("quantize")
    expect(SYMBOL_SHAPES).to.include("triangle-up")
  })
})
