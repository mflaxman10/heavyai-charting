// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

/**
 * Capability checker for the heavydb render-vega dialect.
 *
 * Walks a spec — a raw heavydb-dialect spec, a full Vega spec, or a
 * Vega-Lite spec — and reports which parts the server can render and
 * which must route to the client Vega runtime. This is the T2 (capability)
 * tier of the Render_Vega validation pipeline: T1 is JSON-schema
 * well-formedness, T3 is a server-side dry-run (validate_vega endpoint or
 * a small render_vega call).
 *
 * Report shape:
 *   {
 *     dialect: "heavydb" | "vega" | "vega-lite",
 *     serverCompatible: bool,
 *     issues: [{ severity, path, feature, reason }],
 *     warnings: [{ path, feature, reason }],
 *     summary: { marks, scales, projections, dataSources }
 *   }
 *
 * severity "error"  — the server cannot render this; must route client-side.
 * severity "warn"   — renders, but with a caveat (e.g. domain-ref that will
 *                     be rejected at render time, opacity<1 on symbols).
 */

import {
  MARK_TYPES,
  SCALE_TYPES,
  PROJECTION_TYPES,
  SYMBOL_SHAPES,
  DATA_FORMATS,
  DOMAIN_REF_ALLOWED_SOURCES,
  REQUIRED_MARK_PROPS,
  TOP_LEVEL_KEYS,
  CLIENT_ONLY_TOP_LEVEL_KEYS
} from "./dialect"

const KNOWN_VEGA_MARKS = [
  "arc",
  "area",
  "group",
  "image",
  "line",
  "path",
  "rect",
  "rule",
  "shape",
  "symbol",
  "text",
  "trail"
]

function detectDialect(spec) {
  if (!spec || typeof spec !== "object") {
    return "unknown"
  }
  if (spec.$schema && /vega-lite/i.test(spec.$schema)) {
    return "vega-lite"
  }
  // Vega-Lite top-level keys that never appear in heavydb dialect specs.
  if (
    spec.mark !== undefined ||
    spec.encoding !== undefined ||
    spec.facet !== undefined ||
    spec.concat !== undefined ||
    spec.hconcat !== undefined ||
    spec.vconcat !== undefined ||
    spec.layer !== undefined ||
    spec.repeat !== undefined
  ) {
    return "vega-lite"
  }
  if (spec.$schema && /\/vega\//i.test(spec.$schema)) {
    return "vega"
  }
  // Vega signals/axes/legends at top level are definitive client-runtime keys.
  if (spec.signals || spec.axes || spec.legends) {
    return "vega"
  }
  return "heavydb"
}

function err(issues, path, feature, reason) {
  issues.push({ severity: "error", path, feature, reason })
}

function warn(warnings, path, feature, reason) {
  warnings.push({ path, feature, reason })
}

function indexDataSources(data) {
  const sources = {}
  for (const d of data || []) {
    if (d && d.name) {
      let kind = "unknown"
      if (d.source !== undefined) {
        kind = "source"
      } else if (d.values !== undefined) {
        kind = "values"
      } else if (d.sql !== undefined) {
        kind = "sql"
      } else if (d.url !== undefined) {
        kind = "url"
      }
      sources[d.name] = kind
    }
  }
  return sources
}

/**
 * Check a spec written directly in the heavydb render dialect.
 * Valid but surprising constructs produce warnings, not errors.
 */
function checkDialectSpec(spec, issues, warnings, summary) {
  for (const key of Object.keys(spec)) {
    if (
      !TOP_LEVEL_KEYS.includes(key) &&
      !CLIENT_ONLY_TOP_LEVEL_KEYS.includes(key) &&
      key !== "$schema" &&
      key !== "description"
    ) {
      warn(
        warnings,
        `/${key}`,
        key,
        "unrecognized top-level key — the dialect parser may ignore it"
      )
    }
  }

  const dataSources = indexDataSources(spec.data)

  for (const [i, s] of (spec.scales || []).entries()) {
    const path = `/scales/${i}`
    if (!s.type) {
      warn(warnings, path, "scale", "scale missing 'type'")
    } else if (!SCALE_TYPES.includes(s.type)) {
      err(
        issues,
        `${path}/type`,
        s.type,
        `unsupported scale type — server supports: ${SCALE_TYPES.join(", ")}`
      )
    }
    const domain = s.domain
    if (domain && typeof domain === "object" && !Array.isArray(domain)) {
      const ref = domain.data
      const kind = dataSources[ref]
      if (kind && !DOMAIN_REF_ALLOWED_SOURCES.includes(kind)) {
        warn(
          warnings,
          `${path}/domain`,
          "data-referenced domain",
          `domain references '${ref}' (${kind}) — server only accepts ` +
            `data-referenced domains for 'source'/'values' data entries ` +
            `(ScaleDomainRangeData.h); compute literals via MIN/MAX SQL`
        )
      } else if (kind === undefined) {
        warn(
          warnings,
          `${path}/domain`,
          ref,
          `domain references unknown data source '${ref}'`
        )
      }
    }
  }

  for (const [i, p] of (spec.projections || []).entries()) {
    const path = `/projections/${i}`
    const type = p.type || "mercator"
    if (!PROJECTION_TYPES.includes(type)) {
      err(
        issues,
        `${path}/type`,
        type,
        `unsupported projection — server renders mercator only`
      )
    }
  }

  for (const [i, m] of (spec.marks || []).entries()) {
    const path = `/marks/${i}`
    if (!m.type) {
      err(issues, path, "mark", "mark missing 'type'")
      continue
    }
    if (!MARK_TYPES.includes(m.type)) {
      err(
        issues,
        `${path}/type`,
        m.type,
        `unsupported mark type — server supports: ${MARK_TYPES.join(", ")}`
      )
    }
    if (m.type === "symbol" || m.type === "legacysymbol") {
      const shape = m.properties && m.properties.shape
      const shapeVal = shape && typeof shape === "object" ? shape.value : shape
      if (typeof shapeVal === "string" && !SYMBOL_SHAPES.includes(shapeVal)) {
        err(
          issues,
          `${path}/properties/shape`,
          shapeVal,
          `unsupported symbol shape — server supports: ${SYMBOL_SHAPES.join(
            ", "
          )}`
        )
      }
    }
    // `projection` at mark level parses but is silently ignored —
    // projections bind via mark.transform.projection (verified live:
    // mark-level projection leaves data unprojected, tiny corner map)
    if (m.projection !== undefined) {
      warn(
        warnings,
        `${path}/projection`,
        m.projection,
        "mark-level `projection` is ignored — use transform.projection instead"
      )
    }
    for (const req of REQUIRED_MARK_PROPS[m.type] || []) {
      if (!m.properties || m.properties[req] === undefined) {
        err(
          issues,
          `${path}/properties`,
          req,
          `"${req}" mark property must exist for ${m.type} marks`
        )
      }
    }
    // symbol marks are sized via width/height unless corner-anchored with
    // BOTH x and x2 — `size` alone is rejected at render (verified live)
    if (
      (m.type === "symbol" || m.type === "legacysymbol") &&
      m.properties &&
      !(m.properties.x !== undefined && m.properties.x2 !== undefined)
    ) {
      for (const req of ["width", "height"]) {
        if (m.properties[req] === undefined) {
          err(
            issues,
            `${path}/properties`,
            req,
            `"${req}" mark property must exist for ${m.type} marks without x/x2 corner anchors`
          )
        }
      }
    }
    summary.marks.push(m.type)
  }

  // `format` is a data-entry property — shorthand string or
  // {type, coords, ...} object.
  for (const [i, d] of (spec.data || []).entries()) {
    const path = `/data/${i}`
    // `source`-table entries parse but fail catalog lookup at render on
    // the live server ("Failed to find DataTable" — verified). Always
    // emit `sql` instead; {data,field} domain refs are therefore dead too.
    if (typeof d.source === "string") {
      err(
        issues,
        `${path}/source`,
        d.source,
        "source-table data entries fail at render on the live server — use a sql data entry"
      )
    }
    const fmt =
      typeof d.format === "string" ? d.format : d.format && d.format.type
    if (fmt && !DATA_FORMATS.includes(fmt)) {
      err(
        issues,
        `${path}/format`,
        fmt,
        `unsupported data format — server supports: ${DATA_FORMATS.join(", ")}`
      )
    }
    // transforms on data entries — only aggregate/formula exist server-side
    for (const [j, t] of (d.transform || []).entries()) {
      const tname = t && t.type
      if (tname && !["aggregate", "formula"].includes(tname)) {
        err(
          issues,
          `${path}/transform/${j}`,
          tname,
          "data transforms support 'aggregate' and 'formula' only"
        )
      }
    }
  }

  summary.scales = (spec.scales || []).map(s => s.type).filter(Boolean)
  summary.projections = (spec.projections || []).map(p => p.type || "mercator")
  summary.dataSources = dataSources
}

/**
 * Check a full Vega (runtime) spec: what CAN'T the server render?
 * Marks map by nearest equivalent where one exists.
 */
const VEGA_MARK_MAP = {
  symbol: "symbol",
  line: "lines",
  trail: null,
  rect: null,
  arc: null,
  area: null,
  text: null,
  image: null,
  path: "polys", // filled paths ≈ polys if closed
  shape: null,
  rule: null,
  group: null
}

const VEGA_SCALE_MAP = {
  linear: "linear",
  pow: "pow",
  sqrt: "sqrt",
  log: "log",
  symlog: null,
  time: "linear",
  utc: "linear",
  ordinal: "ordinal",
  band: "ordinal",
  point: "ordinal",
  quantize: "quantize",
  quantile: "threshold",
  threshold: "threshold",
  "bin-ordinal": "ordinal",
  sequential: "linear"
}

function checkVegaSpec(spec, issues, warnings, summary) {
  for (const key of CLIENT_ONLY_TOP_LEVEL_KEYS) {
    if (spec[key] !== undefined) {
      warn(
        warnings,
        `/${key}`,
        key,
        "client-runtime feature — server ignores it; rendered by host UI or dropped"
      )
    }
  }
  if (spec.signals) {
    err(
      issues,
      "/signals",
      "signals",
      "the render grammar is static — no signals, events, or interactivity"
    )
  }

  const dataSources = indexDataSources(spec.data)

  for (const [i, s] of (spec.scales || []).entries()) {
    const path = `/scales/${i}`
    const mapped = VEGA_SCALE_MAP[s.type]
    if (mapped === undefined) {
      warn(warnings, `${path}/type`, s.type, "unrecognized scale type")
    } else if (mapped === null) {
      err(issues, `${path}/type`, s.type, `no server-renderable equivalent`)
    } else if (mapped !== s.type) {
      warn(
        warnings,
        `${path}/type`,
        s.type,
        `maps to '${mapped}' on the server path — semantics may differ (e.g. time → linear on epoch)`
      )
    }
  }

  for (const [i, p] of (spec.projections || []).entries()) {
    if (!PROJECTION_TYPES.includes(p.type)) {
      err(
        issues,
        `/projections/${i}/type`,
        p.type,
        "server renders mercator only"
      )
    }
  }

  for (const [i, m] of (spec.marks || []).entries()) {
    const path = `/marks/${i}`
    const mapped = VEGA_MARK_MAP[m.type]
    if (mapped === undefined) {
      warn(warnings, `${path}/type`, m.type, "unrecognized mark type")
    } else if (mapped === null) {
      err(
        issues,
        `${path}/type`,
        m.type,
        `no server-renderable mark — '${m.type}' requires the client runtime`
      )
    } else {
      summary.marks.push(mapped)
      if (
        m.type === "path" &&
        !(m.from === undefined) &&
        !KNOWN_VEGA_MARKS.includes(mapped)
      ) {
        warn(warnings, path, m.type, "path→polys assumes closed geometry")
      }
    }
    // Interactive/reactive encodings (hover/update sets) are client-only.
    const enc = m.encode || {}
    for (const setName of Object.keys(enc)) {
      if (setName !== "enter" && setName !== "update") {
        warn(
          warnings,
          `${path}/encode/${setName}`,
          setName,
          "reactive encoding set — no server equivalent"
        )
      }
    }
  }

  summary.scales = (spec.scales || []).map(s => s.type).filter(Boolean)
  summary.projections = (spec.projections || []).map(p => p.type || "mercator")
  summary.dataSources = dataSources
}

/**
 * Check a Vega-Lite spec. VL compiles to Vega, so most of the surface is
 * client-runtime by construction — but a meaningful subset maps to the
 * dialect (see vl-compile for the mapping). Here we report which features
 * fall inside vs outside that subset.
 */
const VL_MARK_MAP = {
  point: "points",
  circle: "symbol",
  square: "symbol",
  line: "lines",
  geoshape: "polys",
  bar: null,
  rect: null,
  area: null,
  trail: null,
  tick: null,
  text: null,
  rule: null,
  arc: null,
  image: null,
  boxplot: null,
  errorband: null,
  errorbar: null
}

const VL_CHANNEL_MAP = {
  x: "scale",
  y: "scale",
  x2: null,
  y2: null,
  xError: null,
  yError: null,
  color: "scale",
  fill: "scale",
  stroke: "scale",
  opacity: "scale",
  fillOpacity: null,
  strokeOpacity: null,
  strokeWidth: "scale",
  size: "scale",
  shape: "enum",
  angle: null,
  theta: null,
  radius: null,
  longitude: "field",
  latitude: "field",
  longitude2: null,
  latitude2: null,
  url: null,
  key: null,
  text: null,
  tooltip: null,
  href: null,
  order: null,
  detail: null,
  facet: null,
  row: null,
  column: null
}

/** VL transform ops that can be pushed into the data entry's SQL. */
export const VL_SQL_PUSHDOWNABLE_TRANSFORMS = [
  "filter",
  "aggregate",
  "calculate",
  "timeUnit",
  "sample",
  "extentFilter"
]

const VL_UNSUPPORTED_TRANSFORMS = [
  "bin",
  "fold",
  "flatten",
  "impute",
  "joinaggregate",
  "lookup",
  "loess",
  "density",
  "regression",
  "pivot",
  "stack",
  "window",
  "quantile"
]

const VL_AGGREGATE_OPS = {
  count: "COUNT(*)",
  sum: "SUM",
  mean: "AVG",
  average: "AVG",
  min: "MIN",
  max: "MAX",
  distinct: "COUNT(DISTINCT",
  median: "APPROX_MEDIAN",
  stdev: "STDDEV",
  stdevp: "STDDEV_POP",
  stderr: null,
  variance: "VARIANCE",
  variancep: "VAR_POP",
  ci0: null,
  ci1: null,
  q1: null,
  q3: null,
  missing: null,
  valid: null,
  argmin: null,
  argmax: null
}

const VL_TIME_UNITS = {
  year: "EXTRACT(YEAR FROM %f)",
  quarter: null,
  month: "EXTRACT(MONTH FROM %f)",
  day: "EXTRACT(DAY FROM %f)",
  date: "EXTRACT(DAY FROM %f)",
  dayofyear: "EXTRACT(DOY FROM %f)",
  hours: "EXTRACT(HOUR FROM %f)",
  minutes: "EXTRACT(MINUTE FROM %f)",
  seconds: "EXTRACT(SECOND FROM %f)",
  milliseconds: "EXTRACT(MILLISECOND FROM %f)",
  yearmonth: "DATE_TRUNC('month', %f)",
  yearmonthdate: "DATE_TRUNC('day', %f)",
  yearmonthdatehours: "DATE_TRUNC('hour', %f)",
  yearmonthdatehoursminutes: "DATE_TRUNC('minute', %f)",
  utcyear: "EXTRACT(YEAR FROM %f)",
  utcmonth: "EXTRACT(MONTH FROM %f)",
  utcdate: "EXTRACT(DAY FROM %f)",
  utchours: "EXTRACT(HOUR FROM %f)",
  utcminutes: "EXTRACT(MINUTE FROM %f)",
  utcseconds: "EXTRACT(SECOND FROM %f)"
}

function checkVegaLiteSpec(spec, issues, warnings, summary) {
  // Composition operators are client-only — a flat spec is required.
  for (const op of ["facet", "repeat", "concat", "hconcat", "vconcat"]) {
    if (spec[op] !== undefined) {
      err(
        issues,
        `/${op}`,
        op,
        "spec composition requires the client runtime (single canvas only)"
      )
    }
  }
  if (spec.layer !== undefined) {
    warn(
      warnings,
      "/layer",
      "layer",
      "flat layered specs can map to multiple data+mark entries — deep layering routes to client"
    )
  }
  if (spec.params) {
    err(
      issues,
      "/params",
      "params",
      "selections/parameters are interactive — no server equivalent"
    )
  }
  if (
    spec.projection &&
    !PROJECTION_TYPES.includes(spec.projection.type || "mercator")
  ) {
    err(
      issues,
      "/projection/type",
      spec.projection.type,
      "server renders mercator only"
    )
  }

  const mark =
    typeof spec.mark === "string" ? spec.mark : spec.mark && spec.mark.type
  if (mark) {
    const mapped = VL_MARK_MAP[mark]
    if (mapped === undefined) {
      warn(warnings, "/mark", mark, "unrecognized VL mark")
    } else if (mapped === null) {
      err(
        issues,
        "/mark",
        mark,
        `no server-renderable mark — '${mark}' requires the client runtime`
      )
    } else {
      summary.marks.push(mapped)
    }
  }

  const encoding = spec.encoding || {}
  for (const [ch, def] of Object.entries(encoding)) {
    const kind = VL_CHANNEL_MAP[ch]
    if (kind === undefined) {
      warn(warnings, `/encoding/${ch}`, ch, "unrecognized channel")
    } else if (kind === null) {
      err(
        issues,
        `/encoding/${ch}`,
        ch,
        `channel '${ch}' has no server-renderable equivalent`
      )
    }
    // Binned x/y and aggregate channels are SQL-pushdownable only in part —
    // flag what the compiler can handle vs what routes to client.
    if (def && typeof def === "object") {
      if (def.bin === true && (ch === "x" || ch === "y")) {
        warn(
          warnings,
          `/encoding/${ch}/bin`,
          "bin",
          "binned position channels need explicit SQL binning (WIDTH_BUCKET) — auto-pushdown is partial"
        )
      }
      if (def.aggregate && !VL_AGGREGATE_OPS[def.aggregate]) {
        err(
          issues,
          `/encoding/${ch}/aggregate`,
          def.aggregate,
          `aggregate op '${def.aggregate}' has no SQL pushdown`
        )
      }
      if (def.timeUnit && !VL_TIME_UNITS[def.timeUnit]) {
        err(
          issues,
          `/encoding/${ch}/timeUnit`,
          def.timeUnit,
          `timeUnit '${def.timeUnit}' has no SQL pushdown`
        )
      }
      const scaleType = def.scale && def.scale.type
      if (scaleType && !SCALE_TYPES.includes(scaleType)) {
        err(
          issues,
          `/encoding/${ch}/scale/type`,
          scaleType,
          `scale type '${scaleType}' unsupported server-side`
        )
      }
    }
  }

  for (const [i, t] of (spec.transform || []).entries()) {
    const tname = typeof t === "object" && t ? Object.keys(t)[0] : t
    const path = `/transform/${i}`
    if (VL_SQL_PUSHDOWNABLE_TRANSFORMS.includes(tname)) {
      warn(
        warnings,
        path,
        tname,
        `'${tname}' pushes into the data SQL — verify the generated SQL matches intent`
      )
    } else if (VL_UNSUPPORTED_TRANSFORMS.includes(tname)) {
      err(
        issues,
        path,
        tname,
        `transform '${tname}' has no SQL pushdown — requires client runtime`
      )
    } else {
      warn(warnings, path, tname, "unrecognized transform")
    }
  }

  summary.scales = Object.values(encoding)
    .map(e => e && e.scale && e.scale.type)
    .filter(Boolean)
  summary.projections = spec.projection
    ? [spec.projection.type || "mercator"]
    : []
}

/**
 * @param {Object} spec  A heavydb-dialect, Vega, or Vega-Lite spec.
 * @param {Object} [options]
 * @param {string} [options.dialect] Force dialect ("heavydb"|"vega"|"vega-lite");
 *   otherwise auto-detected.
 */
export function checkSpec(spec, options = {}) {
  const issues = []
  const warnings = []
  const summary = { marks: [], scales: [], projections: [], dataSources: {} }
  const dialect = options.dialect || detectDialect(spec)

  if (dialect === "vega-lite") {
    checkVegaLiteSpec(spec, issues, warnings, summary)
  } else if (dialect === "vega") {
    checkVegaSpec(spec, issues, warnings, summary)
  } else if (dialect === "heavydb") {
    checkDialectSpec(spec, issues, warnings, summary)
  } else {
    err(
      issues,
      "/",
      "spec",
      "unrecognized spec — not heavydb dialect, Vega, or Vega-Lite"
    )
  }

  return {
    dialect,
    serverCompatible: issues.length === 0,
    issues,
    warnings,
    summary
  }
}

export { VL_MARK_MAP, VL_CHANNEL_MAP, VL_AGGREGATE_OPS, VL_TIME_UNITS }
