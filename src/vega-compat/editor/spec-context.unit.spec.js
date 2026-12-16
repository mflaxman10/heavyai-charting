// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import { expect } from "chai"
import { parseTree } from "jsonc-parser"
import {
  specContext,
  collectPickables,
  collectFieldRefs,
  tableFromSql
} from "./spec-context"

const DIALECT = `{
  "width": 512,
  "data": [
    { "name": "pix", "sql": "SELECT x, y, band_1 AS c FROM r_rgb_flat" },
    { "name": "states", "source": "heavyai_us_states" }
  ],
  "scales": [
    { "name": "x", "type": "linear", "domain": [-83.2, -83.1] },
    { "name": "col", "type": "quantize", "domain": { "data": "pix", "field": "c" } }
  ],
  "marks": [
    {
      "type": "points",
      "from": { "data": "pix" },
      "properties": { "x": { "field": "x" }, "size": 8, "shape": "circle" }
    },
    {
      "type": "polys",
      "from": { "data": "states" },
      "properties": { "fillColor": { "scale": "col", "field": "heavyai_us_states.rowid" } }
    }
  ]
}`

const VL = `{
  "$schema": "https://vega.github.io/schema/vega-lite/v5.json",
  "mark": "point",
  "data": { "sql": "SELECT x, y FROM r_rgb_flat" },
  "encoding": {
    "x": { "field": "x", "type": "quantitative" }
  }
}`

function ctxAt(text, needle, extra = 0) {
  const root = parseTree(text)
  const offset = text.indexOf(needle) + needle.length - 1 + extra
  return specContext(root, offset)
}

describe("spec-context", () => {
  it("classifies sql FROM targets as table", () => {
    const ctx = ctxAt(DIALECT, "r_rgb_flat")
    expect(ctx.kind).to.equal("table")
  })

  it("classifies source values as table", () => {
    const ctx = ctxAt(DIALECT, "heavyai_us_states\"", 0)
    expect(ctx.kind).to.equal("table")
  })

  it("resolves field context to the enclosing sql table", () => {
    // 'x' inside the SELECT list — field of r_rgb_flat
    const ctx = ctxAt(DIALECT, "SELECT x")
    expect(ctx.kind).to.equal("field")
    expect(ctx.table).to.equal("r_rgb_flat")
  })

  it("resolves mark field props via from.data → data entry → table", () => {
    const ctx = ctxAt(DIALECT, '"field": "x"')
    expect(ctx.kind).to.equal("field")
    expect(ctx.table).to.equal("r_rgb_flat")
  })

  it("resolves second mark's fields to the other table", () => {
    const ctx = ctxAt(DIALECT, "heavyai_us_states.rowid")
    expect(ctx.kind).to.equal("field")
    expect(ctx.table).to.equal("heavyai_us_states")
  })

  it("classifies mark type as enum with the dialect list", () => {
    const ctx = ctxAt(DIALECT, '"points"')
    expect(ctx.kind).to.equal("enum")
    expect(ctx.options).to.include("windbarb")
  })

  it("classifies scale type as enum", () => {
    const ctx = ctxAt(DIALECT, '"quantize"')
    expect(ctx.kind).to.equal("enum")
    expect(ctx.options).to.include("threshold")
  })

  it("classifies symbol shape as enum", () => {
    const ctx = ctxAt(DIALECT, '"circle"')
    expect(ctx.kind).to.equal("enum")
    expect(ctx.options).to.include("triangle-up")
  })

  it("classifies mark size as slider-eligible number", () => {
    const ctx = ctxAt(DIALECT, '"size": 8')
    expect(ctx.kind).to.equal("number")
    expect(ctx.slider.min).to.equal(1)
    expect(ctx.slider.max).to.equal(64)
  })

  it("classifies width as slider-eligible number", () => {
    const ctx = ctxAt(DIALECT, "512")
    expect(ctx.kind).to.equal("number")
  })

  it("classifies from.data as dataref with entry names", () => {
    const ctx = ctxAt(DIALECT, '"data": "pix"')
    expect(ctx.kind).to.equal("dataref")
    expect(ctx.options).to.deep.equal(["pix", "states"])
  })

  it("returns null kind for unrecognized keys", () => {
    const ctx = ctxAt(DIALECT, "pix\",")
    expect(ctx.kind).to.equal(null)
  })

  it("VL: resolves encoding.field via spec.data.sql", () => {
    const ctx = ctxAt(VL, '"field": "x"')
    expect(ctx.kind).to.equal("field")
    expect(ctx.table).to.equal("r_rgb_flat")
  })

  it("collectPickables marks every interactive token", () => {
    const root = parseTree(DIALECT)
    const picks = collectPickables(root)
    const kinds = picks.map(p => p.kind)
    expect(kinds).to.include("table")
    expect(kinds).to.include("field")
    expect(kinds).to.include("enum")
    expect(kinds).to.include("number")
    expect(kinds).to.include("dataref")
    // sql FROM target picked out of the string
    const tbl = picks.find(p => p.kind === "table")
    expect(
      DIALECT.slice(tbl.range.start, tbl.range.end)
    ).to.equal("r_rgb_flat")
  })

  it("collectFieldRefs returns every ref with its resolved table", () => {
    const refs = collectFieldRefs(parseTree(DIALECT))
    // sql select-list identifiers bound to r_rgb_flat
    const sqlRefs = refs.filter(r => r.table === "r_rgb_flat").map(r => r.field)
    expect(sqlRefs).to.include.members(["x", "y", "band_1"])
    // alias 'c' is skipped; keywords never appear
    expect(sqlRefs).to.not.include.members(["c", "select", "as"])
    // mark-side field props resolve via from.data
    const markRef = refs.find(r => r.field === "heavyai_us_states.rowid")
    expect(markRef.table).to.equal("heavyai_us_states")
    // every ref carries a doc range covering the token
    const rf = refs.find(r => r.field === "band_1")
    expect(DIALECT.slice(rf.range.start, rf.range.end)).to.equal("band_1")
  })

  it("tableFromSql handles plain targets; quoted stops at the space", () => {
    expect(tableFromSql("SELECT a FROM t1")).to.equal("t1")
    expect(tableFromSql("select * from db.t2")).to.equal("db.t2")
    expect(tableFromSql("SELECT 1")).to.equal(null)
    // known limitation: quoted identifiers stop at the first space
    expect(tableFromSql('select * from "My Schema"."T"')).to.equal("My")
  })
})
