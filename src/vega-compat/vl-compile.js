// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

/**
 * Vega-Lite → heavydb render-vega dialect compiler.
 *
 * Compiles the *server-renderable subset* of Vega-Lite — flat (non-composed)
 * single-mark specs using point/circle/square/line/geoshape marks with
 * x/y/color/size/shape/opacity encodings and SQL-pushdownable transforms —
 * into a spec `render_vega` accepts. Anything outside the subset is
 * reported so the router can send the spec to the client Vega runtime
 * instead; call checkSpec() first for the full report, or pass
 * {strict: true} to throw on the first non-compilable feature.
 *
 * The heavydb dialect is NOT Vega — see ./dialect.js for the supported
 * surface and ./capability.js for the checker.
 *
 * Usage:
 *   const {vega, report} = compileVegaLite(vlSpec, {
 *     width: 640, height: 480,
 *     domains: {x_scale: [0, 100], y_scale: [0, 50]},   // literal domains
 *     table: "flights"                                   // data.source default
 *   })
 *
 * Scale domains: the server only accepts data-referenced domains for
 * `source`-table data entries (ScaleDomainRangeData.h). For `sql`/transform
 * data, domains must be literals — supply them via options.domains (the
 * Immerse convention: client computes MIN/MAX over the result set) or via
 * the encoding's own `scale.domain`. Unresolved literal domains produce
 * report entries of severity "resolve-domain" — the caller fills them in
 * and re-emits.
 */

import { SYMBOL_SHAPES } from "./dialect"
import {
  checkSpec,
  VL_MARK_MAP,
  VL_AGGREGATE_OPS,
  VL_TIME_UNITS
} from "./capability"

const VL_SHAPE_TO_SYMBOL = {
  circle: "circle",
  square: "square",
  cross: "cross",
  diamond: "diamond",
  "triangle-up": "triangle-up",
  "triangle-down": "triangle-down",
  "triangle-right": "triangle-right",
  "triangle-left": "triangle-left"
}

const DEFAULT_POINT_SIZE = 6
const DEFAULT_POINT_COLOR = "#22A7F0"
const DEFAULT_QUANTITATIVE_SCALE = "quantize"
const DEFAULT_NOMINAL_SCALE = "ordinal"
// Scale ranges are channel-typed — a color palette bound to a numeric
// prop (size/width/opacity) fails at render ("Cannot convert a color ...
// to a numeric value").
const DEFAULT_CHANNEL_RANGES = {
  color: "palette",
  fill: "palette",
  stroke: "palette",
  size: [2, 20],
  strokeWidth: [1, 6],
  opacity: [0.3, 1]
}
const DEFAULT_RANGE = [
  "#22A7F0",
  "#3FA6DA",
  "#45D4E8",
  "#9CCF4D",
  "#FF9E00",
  "#FF6000",
  "#D40215",
  "#EF0B9F",
  "#8F2DC4",
  "#1F4B99"
]

function quoteIdent(name) {
  if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
    return name
  }
  return `"${String(name).replace(/"/g, '""')}"`
}

function sqlLiteral(v) {
  if (v === null || v === undefined) {
    return "NULL"
  }
  if (typeof v === "number" || typeof v === "boolean") {
    return String(v)
  }
  if (v instanceof Date) {
    return `TIMESTAMP '${v
      .toISOString()
      .replace("T", " ")
      .replace("Z", "")}'`
  }
  return `'${String(v).replace(/'/g, "''")}'`
}

/* ------------------------------------------------------------------ */
/*  VL predicate → SQL WHERE fragment                                  */
/* ------------------------------------------------------------------ */

function predicateToSql(pred) {
  if (!pred || typeof pred !== "object") {
    return null
  }
  if (pred.sqlExpr) {
    return `(${pred.sqlExpr})`
  }
  if (pred.and) {
    const parts = pred.and.map(predicateToSql).filter(Boolean)
    return parts.length ? `(${parts.join(" AND ")})` : null
  }
  if (pred.or) {
    const parts = pred.or.map(predicateToSql).filter(Boolean)
    return parts.length ? `(${parts.join(" OR ")})` : null
  }
  if (pred.not) {
    const inner = predicateToSql(pred.not)
    return inner ? `(NOT ${inner})` : null
  }
  const f = pred.field && quoteIdent(pred.field)
  if (!f) {
    return null
  }
  if (pred.equal !== undefined) {
    return `(${f} = ${sqlLiteral(pred.equal)})`
  }
  if (pred.lt !== undefined) {
    return `(${f} < ${sqlLiteral(pred.lt)})`
  }
  if (pred.lte !== undefined) {
    return `(${f} <= ${sqlLiteral(pred.lte)})`
  }
  if (pred.gt !== undefined) {
    return `(${f} > ${sqlLiteral(pred.gt)})`
  }
  if (pred.gte !== undefined) {
    return `(${f} >= ${sqlLiteral(pred.gte)})`
  }
  if (pred.range) {
    const [lo, hi] = pred.range
    return `(${f} BETWEEN ${sqlLiteral(lo)} AND ${sqlLiteral(hi)})`
  }
  if (pred.oneOf) {
    return `(${f} IN (${pred.oneOf.map(sqlLiteral).join(", ")}))`
  }
  if (pred.valid === true) {
    return `(${f} IS NOT NULL)`
  }
  if (pred.valid === false) {
    return `(${f} IS NULL)`
  }
  return null
}

/* ------------------------------------------------------------------ */
/*  Transform → SQL pushdown                                           */
/* ------------------------------------------------------------------ */

/**
 * Fold VL transforms into a nested SELECT over `baseSql`.
 * Returns {sql, dropped: [{index, name, reason}]} — `dropped` is non-empty
 * when a transform can't be expressed (spec should route client-side).
 */
function pushdownTransforms(baseSql, transforms) {
  const dropped = []
  let sql = baseSql

  for (const [i, t] of (transforms || []).entries()) {
    if (t.filter !== undefined) {
      const frag = predicateToSql(t.filter)
      if (frag) {
        sql = `SELECT * FROM (${sql}) t WHERE ${frag}`
      } else {
        dropped.push({
          index: i,
          name: "filter",
          reason:
            "filter predicate not expressible in SQL (VL expr strings are a JS dialect — pass sqlExpr instead)"
        })
      }
      continue
    }
    if (t.calculate !== undefined) {
      if (!t.sqlExpr && !t.calculate) {
        dropped.push({
          index: i,
          name: "calculate",
          reason: "calculate without sqlExpr — VL expr is a JS dialect, not SQL"
        })
      } else {
        const expr = t.sqlExpr || t.calculate
        sql = `SELECT *, ${expr} AS ${quoteIdent(t.as)} FROM (${sql}) t`
      }
      continue
    }
    if (t.aggregate) {
      const groupby = (t.groupby || []).map(quoteIdent)
      const aggs = []
      for (const a of t.aggregate) {
        const tmpl = VL_AGGREGATE_OPS[a.op]
        if (!tmpl) {
          dropped.push({
            index: i,
            name: "aggregate",
            reason: `op '${a.op}' has no SQL equivalent`
          })
          break
        }
        const expr = a.field
          ? `${tmpl}(${
              a.field === undefined ? "" : quoteIdent(a.field)
            })`.replace("(DISTINCT(", "(DISTINCT ")
          : tmpl
        aggs.push(`${expr} AS ${quoteIdent(a.as || `${a.op}_${a.field}`)}`)
      }
      if (dropped.length) {
        continue
      }
      const groupbyClause = groupby.length
        ? ` GROUP BY ${groupby.join(", ")}`
        : ""
      const selectCols = groupby.length
        ? `${groupby.join(", ")}, ${aggs.join(", ")}`
        : aggs.join(", ")
      sql = `SELECT ${selectCols} FROM (${sql}) t${groupbyClause}`
      continue
    }
    if (t.timeUnit !== undefined) {
      const tmpl = VL_TIME_UNITS[t.timeUnit]
      if (!tmpl) {
        dropped.push({
          index: i,
          name: "timeUnit",
          reason: `timeUnit '${t.timeUnit}' unsupported`
        })
      } else {
        sql = `SELECT *, ${tmpl.replace(
          "%f",
          quoteIdent(t.field)
        )} AS ${quoteIdent(t.as || `${t.timeUnit}_${t.field}`)} FROM (${sql}) t`
      }
      continue
    }
    if (t.sample !== undefined) {
      sql = `${sql} LIMIT ${Math.floor(t.sample)}`
      continue
    }
    dropped.push({
      index: i,
      name: Object.keys(t)[0],
      reason: "transform has no SQL pushdown"
    })
  }
  return { sql, dropped }
}

/* ------------------------------------------------------------------ */
/*  Encoding channels → scales + mark properties                       */
/* ------------------------------------------------------------------ */

function resolveDomain(
  scaleDef,
  scaleName,
  dataName,
  field,
  dataKind,
  options
) {
  // 1. explicit literal domain on the channel
  if (scaleDef && Array.isArray(scaleDef.domain)) {
    return { domain: scaleDef.domain }
  }
  // 2. caller-supplied literal (precomputed via MIN/MAX SQL)
  if (options.domains && options.domains[scaleName]) {
    return { domain: options.domains[scaleName] }
  }
  // 3. data-referenced domain — legal only for values data. The
  //    source-table path parses but fails catalog lookup at render time
  //    ("Failed to find DataTable" — verified live), so table data always
  //    goes through the unresolved → MIN/MAX literal-domain flow.
  if (dataKind === "values") {
    return { domain: { data: dataName, field } }
  }
  return { domain: null, unresolved: true }
}

function channelType(def) {
  return (
    (def &&
      (def.type === "quantitative" || def.type === "temporal"
        ? "quantitative"
        : def.type)) ||
    (def && def.type) ||
    "nominal"
  )
}

/**
 * @returns {Object} {vega, report}
 */
export function compileVegaLite(vlSpec, options = {}) {
  const report = { issues: [], warnings: [], notes: [] }
  const fail = (path, feature, reason) =>
    report.issues.push({ severity: "error", path, feature, reason })
  const note = (path, feature, reason) =>
    report.notes.push({ severity: "resolve-domain", path, feature, reason })

  // Hard gate: run the capability checker; refuse to half-compile.
  const compat = checkSpec(vlSpec, { dialect: "vega-lite" })
  report.issues.push(...compat.issues)
  report.warnings.push(...compat.warnings)
  if (compat.issues.length) {
    return { vega: null, report }
  }

  const width = options.width || vlSpec.width || 640
  const height = options.height || vlSpec.height || 480
  const mark = typeof vlSpec.mark === "string" ? vlSpec.mark : vlSpec.mark.type
  const markType = VL_MARK_MAP[mark]
  const encoding = vlSpec.encoding || {}

  /* ---- data ------------------------------------------------------ */
  const dataName = (vlSpec.data && vlSpec.data.name) || "vl_data"
  let dataEntry = { name: dataName }
  let dataKind = "source"
  const d = vlSpec.data || {}
  const baseTable = d.source || options.table

  if (d.values) {
    dataKind = "values"
    dataEntry = { name: dataName, format: { type: "rows" }, values: d.values }
  } else if (d.url) {
    dataKind = "url"
    dataEntry = { name: dataName, format: { type: "rows" }, url: d.url }
  } else {
    // source/sql — the transform pushdown path
    const baseSql =
      d.sql || `SELECT * FROM ${quoteIdent(baseTable || dataName)}`
    const { sql, dropped } = pushdownTransforms(baseSql, vlSpec.transform)
    report.issues.push(
      ...dropped.map(dd => ({
        severity: "error",
        path: `/transform/${dd.index}`,
        feature: dd.name,
        reason: dd.reason
      }))
    )
    if (dropped.length) {
      return { vega: null, report }
    }
    // `source`-table entries fail catalog lookup at render on the live
    // server (verified) — always materialize as a `sql` entry.
    dataKind = "sql"
    dataEntry = { name: dataName, sql }
  }

  /* ---- scales + mark properties ---------------------------------- */
  const scales = []
  const projections = []
  const markProps = {}
  const scaleChannels = [
    "x",
    "y",
    "color",
    "fill",
    "stroke",
    "opacity",
    "size",
    "strokeWidth"
  ]
  const markPropName = {
    x: "x",
    y: "y",
    // polys fills bind through fillColor (a strokeColor-only choropleth
    // draws colored outlines over a transparent fill — verified live)
    color: mark === "line" ? "strokeColor" : "fillColor",
    fill: "fillColor",
    stroke: "strokeColor",
    strokeWidth: "strokeWidth",
    opacity: "opacity",
    size: "size"
  }

  for (const [ch, def] of Object.entries(encoding)) {
    const prop = markPropName[ch]
    if (prop === undefined) {
      if (ch === "longitude" || ch === "latitude") {
        markProps[ch === "longitude" ? "x" : "y"] = { field: def.field }
        continue
      }
      if (ch === "shape") {
        continue // handled below
      }
      continue // checker already flagged unsupported channels
    }
    if (def === undefined) {
      continue
    }

    // literal value → literal prop
    if (def.value !== undefined) {
      markProps[prop] = def.value
      continue
    }

    const field = def.field
    const scaleName = `${ch}_scale`
    const sd = def.scale || {}
    const isQuant =
      channelType(def) === "quantitative" || channelType(def) === "temporal"
    const scaleType =
      sd.type || (isQuant ? DEFAULT_QUANTITATIVE_SCALE : DEFAULT_NOMINAL_SCALE)
    const channelRange = DEFAULT_CHANNEL_RANGES[ch]
    const range =
      sd.range ||
      (channelRange === "palette" ? DEFAULT_RANGE : channelRange) ||
      DEFAULT_RANGE

    const { domain, unresolved } = resolveDomain(
      sd,
      scaleName,
      dataName,
      field,
      dataKind,
      options
    )
    const scale = { name: scaleName, type: scaleType, domain, range }
    if (ch === "x" || ch === "y") {
      delete scale.range
      scale.range = ch === "x" ? [0, width] : [height, 0]
      scale.type = sd.type || "linear"
    }
    scales.push(scale)
    if (unresolved) {
      note(
        `/encoding/${ch}/scale/domain`,
        scaleName,
        `literal domain unresolved (data is '${dataKind}') — supply options.domains.${scaleName} ` +
          `computed via MIN/MAX(${field}) SQL, or use data.source`
      )
    }
    markProps[prop] = { scale: scaleName, field }
  }

  // shape encoding — fixed symbol-shape enum or literal
  const shapeDef = encoding.shape
  if (shapeDef !== undefined) {
    const shapeVal =
      shapeDef.value !== undefined
        ? shapeDef.value
        : VL_SHAPE_TO_SYMBOL[shapeDef.field === undefined ? shapeDef : "circle"]
    const mapped = VL_SHAPE_TO_SYMBOL[shapeVal] || shapeVal
    if (SYMBOL_SHAPES.includes(mapped)) {
      markProps.shape = mapped
    } else {
      fail(
        "/encoding/shape",
        shapeVal,
        `shape '${shapeVal}' not in server symbol enum — use ${SYMBOL_SHAPES.join(
          ", "
        )}`
      )
    }
  } else if (mark === "circle" || mark === "square") {
    markProps.shape = mark === "circle" ? "circle" : "square"
  }

  // server requires `size` and `fillColor` on point marks even without
  // size/color encodings
  if (markType === "points") {
    if (markProps.size === undefined) {
      markProps.size = DEFAULT_POINT_SIZE
    }
    if (markProps.fillColor === undefined) {
      markProps.fillColor = DEFAULT_POINT_COLOR
    }
  }
  // symbol marks size glyphs via width/height (size isn't a symbol prop)
  if (markType === "symbol" || markType === "legacysymbol") {
    const sizeProp = markProps.size || DEFAULT_POINT_SIZE
    delete markProps.size
    if (markProps.width === undefined) {
      markProps.width = sizeProp
    }
    if (markProps.height === undefined) {
      markProps.height = sizeProp
    }
  }

  /* ---- marks ------------------------------------------------------ */
  // lonLat format is rejected by the live server ("Unsupported table
  // format type") — the mercator projection handles lon/lat directly.
  const format =
    markType === "polys" ? { type: "polys" } : { type: "rows" }

  const markEntry = {
    type: markType,
    from: { data: dataName },
    properties: markProps
  }
  // `format` is a data-entry property, not a mark property.
  if (format.type !== "rows") {
    dataEntry.format = format.type
  }
  // polys marks require x/y field props — they bind the polys-format
  // vertex streams (verified: missing x/y is a render-time parse error)
  if (markType === "polys") {
    if (markProps.x === undefined) {
      markProps.x = { field: "x" }
    }
    if (markProps.y === undefined) {
      markProps.y = { field: "y" }
    }
  }

  /* ---- projection ------------------------------------------------- */
  const projDef = vlSpec.projection || {}
  if (encoding.longitude || encoding.latitude || markType === "polys") {
    projections.push({
      name: "merc",
      type: "mercator",
      bounds: projDef.extent || { x: [-180, 180], y: [-85, 85] }
    })
    // projections bind via mark.transform.projection — a top-level
    // `projection` prop on the mark parses but is silently ignored
    markEntry.transform = { projection: "merc" }
  }

  const vega = {
    width,
    height,
    data: [dataEntry],
    scales,
    projections,
    marks: [markEntry]
  }

  // Axis/legend/title are host-UI concerns — surface what was dropped.
  for (const ch of ["x", "y"]) {
    if (encoding[ch] && (encoding[ch].axis || encoding[ch].title)) {
      report.notes.push({
        severity: "info",
        path: `/encoding/${ch}`,
        feature: "axis/title",
        reason: "axes and titles are rendered by the host UI, not the dialect"
      })
    }
  }
  if (vlSpec.title) {
    report.notes.push({
      severity: "info",
      path: "/title",
      feature: "title",
      reason: "rendered by the host UI, not the dialect"
    })
  }

  return { vega, report }
}

/* ------------------------------------------------------------------ */
/*  Domain-rewrite helper (P5)                                         */
/*                                                                     */
/*  When compileVegaLite reports "resolve-domain" notes, each names a   */
/*  scale whose literal domain must come from MIN/MAX over the data.    */
/*  These helpers generate the SQL, then splice results back in —       */
/*  client-side delivery of server-computed domains (upstream C1).      */
/* ------------------------------------------------------------------ */

/**
 * Build MIN/MAX queries for every unresolved literal domain in a compile
 * report. Returns [{scaleName, field, sql}] — run `sql` (expects a single
 * row with `lo`/`hi` columns) then pass results to fillDomains().
 *
 * @param {Object} compiled  The {vega, report} from compileVegaLite.
 * @returns {Array}
 */
export function domainQueries(compiled) {
  if (!compiled || !compiled.vega) {
    return []
  }
  const dataEntry = compiled.vega.data && compiled.vega.data[0]
  const fromSql =
    dataEntry &&
    (dataEntry.sql ||
      (dataEntry.source
        ? `SELECT * FROM ${quoteIdent(dataEntry.source)}`
        : null))
  const queries = []
  for (const n of compiled.report.notes || []) {
    if (n.severity !== "resolve-domain") {
      continue
    }
    const scale = (compiled.vega.scales || []).find(s => s.name === n.feature)
    const mark = compiled.vega.marks && compiled.vega.marks[0]
    const prop =
      mark &&
      mark.properties &&
      Object.values(mark.properties).find(
        p => p && typeof p === "object" && p.scale === n.feature
      )
    const field =
      (scale && scale.domain && scale.domain.field) ||
      (prop && prop.field) ||
      (scale && scale.field)
    if (field && fromSql) {
      // nominal (ordinal) scales need category lists — MIN/MAX on TEXT
      // fails ("Aggregate on TEXT is not supported").
      const nominal = scale && scale.type === "ordinal"
      queries.push({
        scaleName: n.feature,
        field,
        nominal,
        sql: nominal
          ? `SELECT DISTINCT ${quoteIdent(field)} AS v FROM (${fromSql}) t LIMIT 500`
          : `SELECT MIN(${quoteIdent(field)}) AS lo, MAX(${quoteIdent(
              field
            )}) AS hi FROM (${fromSql}) t`
      })
    }
  }
  return queries
}

/**
 * Splice resolved literal domains into a compiled vega spec.
 * @param {Object} vega   The compiled dialect spec (mutated).
 * @param {Object} domains  {scaleName: [lo, hi]}
 * @returns {Object} the same spec, for chaining.
 */
export function fillDomains(vega, domains) {
  for (const s of vega.scales || []) {
    if (domains[s.name]) {
      s.domain = domains[s.name]
    }
  }
  return vega
}
