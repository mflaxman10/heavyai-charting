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

describe("server-verified render constraints (maraathi, 2026-12)", () => {
  // Facts below were established by rendering each example against the
  // live pr1128-srv container and reading its error messages — the
  // gallery must never regress on any of them.
  const DIALECT = vegaChartExamples({ lane: "server" })
  const STUB_DOMAINS = {
    x_scale: [0, 1],
    y_scale: [0, 1],
    color_scale: [0, 1],
    size_scale: [0, 1],
    opacity_scale: [0, 1]
  }
  const COMPILED = vegaChartExamples({ lane: "compiled" }).map(e => ({
    id: e.id,
    spec: compileVegaLite(e.spec, { domains: STUB_DOMAINS }).vega
  }))
  const ALL = DIALECT.concat(COMPILED)

  const iterMarks = spec =>
    (spec && spec.marks ? spec.marks : []).map((m, i) => [
      `/marks/${i}`,
      m.type,
      m.properties || {},
      m
    ])

  it("no data entry uses `source` (catalog lookup fails at render)", () => {
    for (const { id, spec } of ALL) {
      for (const [i, d] of (spec.data || []).entries()) {
        expect(
          d.source,
          `${id}: /data/${i}/source — use a sql data entry`
        ).to.be.undefined
      }
    }
  })

  it("no scale domain references {data,field} (dead without source)", () => {
    for (const { id, spec } of ALL) {
      for (const s of spec.scales || []) {
        const d = s.domain
        expect(
          Boolean(d && typeof d === "object" && !Array.isArray(d) && d.data),
          `${id}: scale "${s.name}" has a data-referenced domain`
        ).to.be.false
      }
    }
  })

  it("points marks carry size AND fillColor (both mandatory)", () => {
    for (const { id, spec } of ALL) {
      for (const [path, type, props] of iterMarks(spec)) {
        if (type === "points") {
          expect(props.size, `${id}${path}/size`).to.not.be.undefined
          expect(props.fillColor, `${id}${path}/fillColor`).to.not.be
            .undefined
        }
      }
    }
  })

  it("symbol marks carry width+height when not x/x2 corner-anchored", () => {
    for (const { id, spec } of ALL) {
      for (const [path, type, props] of iterMarks(spec)) {
        if (type === "symbol" || type === "legacysymbol") {
          if (props.x !== undefined && props.x2 !== undefined) {
            continue
          }
          expect(props.width, `${id}${path}/width`).to.not.be.undefined
          expect(props.height, `${id}${path}/height`).to.not.be.undefined
        }
      }
    }
  })

  it("polys marks carry x and y (vertex stream refs)", () => {
    for (const { id, spec } of ALL) {
      for (const [path, type, props] of iterMarks(spec)) {
        if (type === "polys") {
          expect(props.x, `${id}${path}/x`).to.not.be.undefined
          expect(props.y, `${id}${path}/y`).to.not.be.undefined
        }
      }
    }
  })

  it("windbarb marks carry speed+direction (not velx/vely)", () => {
    for (const { id, spec } of ALL) {
      for (const [path, type, props] of iterMarks(spec)) {
        if (type === "windbarb") {
          expect(props.speed, `${id}${path}/speed`).to.not.be.undefined
          expect(props.direction, `${id}${path}/direction`).to.not.be
            .undefined
          expect(props.velx, `${id}${path}/velx`).to.be.undefined
          expect(props.vely, `${id}${path}/vely`).to.be.undefined
        }
      }
    }
  })

  it("numeric-channel scale ranges are numeric, not color palettes", () => {
    // A color-palette range bound to size/width/height/opacity fails at
    // render: "Cannot convert a color ... to a numeric value"
    for (const { id, spec } of ALL) {
      const colorScaled = new Set()
      for (const [, , props] of iterMarks(spec)) {
        for (const [k, v] of Object.entries(props)) {
          if (
            v &&
            typeof v === "object" &&
            v.scale &&
            (k === "fillColor" || k === "strokeColor")
          ) {
            colorScaled.add(v.scale)
          }
        }
      }
      for (const s of spec.scales || []) {
        if (!colorScaled.has(s.name) && Array.isArray(s.range)) {
          const named = ["width", "height"]
          if (!named.includes(s.range)) {
            const allNumeric = s.range.every(v => typeof v === "number")
            expect(
              allNumeric,
              `${id}: non-color scale "${s.name}" has a non-numeric range`
            ).to.be.true
          }
        }
      }
    }
  })

  it("scale interpolators use Interpolate* enum names", () => {
    const VALID = new Set([
      "InterpolateRGB",
      "InterpolateHsl",
      "InterpolateHslLong",
      "InterpolateLab",
      "InterpolateHcl",
      "InterpolateHclLong"
    ])
    for (const { id, spec } of ALL) {
      for (const s of spec.scales || []) {
        if (s.interpolator !== undefined) {
          expect(
            VALID.has(s.interpolator),
            `${id}: scale "${s.name}" interpolator "${s.interpolator}"`
          ).to.be.true
        }
      }
    }
  })

  it("no lonLat format and no lines-marks from live data", () => {
    // lonLat format is rejected at parse; a LINESTRING column cannot be
    // produced from the live tables (no ST_MakeLine, literals only in
    // ST_GeomFromText), and the {coords:...} form segfaults the server.
    for (const { id, spec } of ALL) {
      for (const [i, d] of (spec.data || []).entries()) {
        const fmt =
          typeof d.format === "string" ? d.format : d.format && d.format.type
        expect(fmt, `${id}: /data/${i}/format`).to.not.equal("lonLat")
        expect(fmt, `${id}: /data/${i}/format`).to.not.equal("lines")
      }
      for (const [path, type] of iterMarks(spec)) {
        expect(type, `${id}${path}`).to.not.equal("lines")
      }
    }
  })

  it("points/symbol data sql does not SELECT * from geo tables (vertex buffer breaks)", () => {
    // `SELECT *` over a table with a GEOMETRY column pulls the geom into
    // the query layout buffer: "bytes-per-vertex ... does not align".
    // polys marks are exempt — they need the geom column. Non-geo tables
    // (r_rgb_flat, r_dem) have no geom and are safe.
    const GEO_TABLES = /\b(heavyai_us_states|heavyai_countries)\b/i
    for (const { id, spec } of ALL) {
      const byName = {}
      for (const d of spec.data || []) {
        if (d.name) {
          byName[d.name] = d
        }
      }
      for (const [path, type, , mark] of iterMarks(spec)) {
        if (type !== "points" && type !== "symbol") {
          continue
        }
        const d = mark.from && byName[mark.from.data]
        if (d && typeof d.sql === "string") {
          const geoStar = /select \*/i.test(d.sql) && GEO_TABLES.test(d.sql)
          expect(
            geoStar,
            `${id}${path}: data "${d.name}" SELECTs * from a geo table`
          ).to.be.false
        }
      }
    }
  })

  it("projections bind via mark.transform, never mark.projection", () => {
    // mark-level `projection` parses but is silently ignored — data
    // renders unprojected (tiny speck). transform.projection only
    // affects polys marks; points/symbol must use scale-bound x/y.
    for (const { id, spec } of ALL) {
      for (const [path, type, , mark] of iterMarks(spec)) {
        expect(mark.projection, `${id}${path}/projection`).to.be.undefined
        if (type !== "polys" && mark.transform && mark.transform.projection) {
          expect.unreachable(
            `${id}${path}: transform.projection on a ${type} mark draws nothing`
          )
        }
      }
    }
  })

  it("no compiled spec emits a null domain (server rejects non-object/array)", () => {
    for (const { id, spec } of COMPILED) {
      for (const s of (spec && spec.scales) || []) {
        expect(
          s.domain === null,
          `${id}: scale "${s.name}" emitted domain:null`
        ).to.be.false
      }
    }
  })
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
