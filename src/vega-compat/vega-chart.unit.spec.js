// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

// must precede d3 imports
import "./test-dom-shim" // eslint-disable-line
import { expect } from "chai"
import vegaChart from "../charts/vega-chart"
import { enableVegaChart, isVegaChartEnabled } from "../constants/feature-flags"

function newEl() {
  const el = document.createElement("div")
  document.body.appendChild(el)
  return el
}

function mockCon(overrides = {}) {
  const calls = { renders: [], queries: [] }
  return {
    calls,
    renderVegaAsync(widgetId, spec, opts) {
      calls.renders.push({ widgetId, spec, opts })
      return Promise.resolve({ image: "iVBOR", nonce: 7 })
    },
    queryAsync(sql) {
      calls.queries.push(sql)
      return Promise.resolve([{ lo: 0, hi: 100 }])
    },
    ...overrides
  }
}

const dialectSpec = () => ({
  width: 200,
  height: 200,
  data: [{ name: "t", sql: "SELECT * FROM tbl" }],
  scales: [{ name: "x", type: "linear", domain: [0, 1], range: [0, 200] }],
  projections: [],
  marks: [
    {
      type: "points",
      from: { data: "t" },
      format: { type: "rows" },
      properties: {
        x: { field: "a" },
        y: { field: "b" },
        size: 3,
        fillColor: "#22A7F0"
      }
    }
  ]
})

const vlSpec = () => ({
  mark: "point",
  data: { source: "flights" },
  encoding: {
    x: { field: "lon", type: "quantitative" },
    y: { field: "lat", type: "quantitative" }
  }
})

describe("vegaChart (feature-flagged)", () => {
  before(() => {
    document.body.innerHTML = ""
  })

  afterEach(() => {
    enableVegaChart(false)
    document.body.innerHTML = ""
  })

  it("throws when the feature flag is off", () => {
    expect(() => vegaChart(newEl())).to.throw(/enableVegaChart/)
    expect(isVegaChartEnabled()).to.be.false
  })

  it("constructs when enabled and exposes a chainable api", () => {
    enableVegaChart(true)
    const chart = vegaChart(newEl())
    expect(chart.spec(dialectSpec())).to.equal(chart)
    expect(chart.domains({ x_scale: [0, 1] })).to.equal(chart)
    expect(chart.table("tbl")).to.equal(chart)
    expect(chart.con(mockCon())).to.equal(chart)
    expect(chart.clientRenderer(() => {})).to.equal(chart)
    expect(chart.spec().marks).to.have.length(1)
  })

  it("routes a dialect spec straight to renderVegaAsync", () => {
    enableVegaChart(true)
    const con = mockCon()
    const el = newEl()
    const chart = vegaChart(el)
      .con(con)
      .spec(dialectSpec())
    return chart.renderAsync().then(() => {
      expect(con.calls.renders).to.have.length(1)
      const sent = JSON.parse(con.calls.renders[0].spec)
      expect(sent.marks[0].type).to.equal("points")
      expect(con.calls.queries).to.have.length(0)
      expect(el.querySelector("img.vega-chart-image")).to.exist
    })
  })

  it("compiles a VL spec and resolves domains via MIN/MAX SQL", () => {
    enableVegaChart(true)
    const con = mockCon()
    const chart = vegaChart(newEl())
      .con(con)
      .spec(vlSpec())
      .domains({})
    return chart.renderAsync().then(() => {
      expect(con.calls.renders).to.have.length(1)
      // source input compiles to a sql entry — `source` data fails at
      // render on the live server; domains resolve via MIN/MAX queries
      const sent = JSON.parse(con.calls.renders[0].spec)
      expect(sent.data[0].sql).to.equal('SELECT * FROM flights')
      expect(sent.marks[0].type).to.equal("points")
      expect(chart.compatReport().dialect).to.equal("vega-lite")
    })
  })

  it("auto-computes literal domains for sql-backed VL data", () => {
    enableVegaChart(true)
    const con = mockCon()
    const spec = vlSpec()
    spec.data = { sql: "SELECT lon, lat FROM flights" }
    const chart = vegaChart(newEl())
      .con(con)
      .spec(spec)
    return chart.renderAsync().then(() => {
      expect(con.calls.queries.length).to.be.greaterThan(0)
      expect(con.calls.queries[0]).to.match(/MIN\(.+\) AS lo/i)
      const sent = JSON.parse(con.calls.renders[0].spec)
      expect(sent.scales.find(s => s.name === "x_scale").domain).to.deep.equal([
        0,
        100
      ])
    })
  })

  it("routes client-only specs to clientRenderer, not the server", () => {
    enableVegaChart(true)
    const con = mockCon()
    let got = null
    const chart = vegaChart(newEl())
      .con(con)
      .clientRenderer((root, spec, report) => {
        got = { spec, report }
      })
      .spec({ $schema: "vega-lite/v5", mark: "bar", encoding: {} })
    return chart.renderAsync().then(() => {
      expect(con.calls.renders).to.have.length(0)
      expect(got).to.exist
      expect(got.report.issues.length).to.be.greaterThan(0)
      expect(got.report.issues[0].feature).to.equal("bar")
    })
  })

  it("renders a compat notice when no clientRenderer is set", () => {
    enableVegaChart(true)
    const el = newEl()
    const chart = vegaChart(el)
      .con(mockCon())
      .spec({ mark: "bar", encoding: {} })
    return chart.renderAsync().then(() => {
      expect(el.querySelector(".vega-chart-compat")).to.exist
      expect(el.textContent).to.include("can't render")
    })
  })
})
