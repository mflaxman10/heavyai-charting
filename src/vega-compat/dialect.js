// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

/**
 * The heavydb server-side render-vega dialect.
 *
 * This is NOT Vega. There is no version field, no published schema doc —
 * the authoritative definition is VegaParser.cpp and the enum lookup
 * tables in heavydb's QueryRenderer (Marks/Enums.cpp, Scales/Types.cpp,
 * Projections/Types.h, Data/Enums/DataFormatType.cpp, Marks/Utils.h).
 * Enum comparisons are CASE-INSENSITIVE (makeUpperCase on input).
 *
 * Anything outside this surface must render on the client Vega runtime
 * path — the capability router's decision boundary.
 */

/**
 * GeomType LUT (Marks/Enums.cpp): points, polys, symbol, lines,
 * legacysymbol, windbarb, mesh2d. SINGULAR forms — "symbols"/"windbarbs"
 * are rejected by the parser.
 */
export const MARK_TYPES = [
  "points", // scatter / point clouds
  "polys", // filled polygons (geo choropleths, regions)
  "symbol", // symbol marks (packed shape+color; heatmap squares)
  "lines", // line charts, linework
  "legacysymbol", // legacy symbol path
  "windbarb", // wind vector barbs
  "mesh2d" // raster/terrain surface meshes
]

/** ScaleType LUT (Scales/Types.cpp). */
export const SCALE_TYPES = [
  "linear",
  "log",
  "pow",
  "sqrt",
  "ordinal",
  "quantize",
  "threshold"
]

/** ProjectionType enum (Projections/Types.h): mercator only. */
export const PROJECTION_TYPES = ["mercator"]

/**
 * ScaleInterpType — scale `interpolator` values.
 * Verified against the live render server (2026-12-15): the parse-time
 * validator list is exactly [InterpolateRGB, InterpolateHsl,
 * InterpolateHslLong, InterpolateLab, InterpolateHcl, InterpolateHclLong].
 * The heavyai-lineage client enum (InterpolateType.js) emits lowercase
 * "rgb"/"hsl"/... which THIS server rejects — a real lineage spelling
 * difference. Both sets are listed so the checker accepts either; specs
 * intended for the NVIDIA-lineage server must use the Interpolate* forms.
 */
export const SCALE_INTERPOLATORS = [
  "rgb",
  "hsl",
  "hsl-long",
  "lab",
  "hcl",
  "hcl-long",
  "InterpolateRGB",
  "InterpolateHsl",
  "InterpolateHslLong",
  "InterpolateLab",
  "InterpolateHcl",
  "InterpolateHclLong"
]

/** AccumulatorType (Scales/Types.h) — scale `accumulator` values. */
export const SCALE_ACCUMULATORS = [
  "min",
  "max",
  "blend",
  "pct",
  "density",
  "all"
]

/**
 * SymbolShapeType LUT (Marks/Enums.cpp) — hyphenated forms, NOT
 * underscores: "triangle-up", "hexagon-horiz", etc.
 */
export const SYMBOL_SHAPES = [
  "circle",
  "square",
  "cross",
  "diamond",
  "triangle-up",
  "triangle-down",
  "triangle-right",
  "triangle-left",
  "hexagon-horiz",
  "hexagon-vert",
  "wedge",
  "arrow",
  "airplane"
]

/** AngleUnit LUT (Marks/Enums.cpp) — symbol `angleUnit` values. */
export const ANGLE_UNITS = ["radians", "degrees"]

/** LineJoinType LUT (Marks/Enums.cpp). */
export const LINE_JOIN_TYPES = ["bevel", "round", "miter"]

/**
 * Data `format` values. `format` is a DATA-ENTRY property (not a mark
 * property) — it may be a shorthand string or a {type, coords, ...}
 * object (SqlQueryLineFormatJson.cpp, EmbeddedPolyDataTable.cpp):
 *   "polys" / {type:"polys"}          — in-situ polygon geometry
 *   "lines" / {type:"lines", coords:{x:[x1,x2], y:[y1,y2]}}
 *   "raster_mesh2d"                   — raster mesh (terrain)
 *   "cross_section1d"/"cross_section2d"
 * (rows/lonLat are the default row-table interpretation — no format key)
 */
export const DATA_FORMATS = [
  "rows",
  "lonLat",
  "polys",
  "lines",
  "raster_mesh2d",
  "cross_section1d",
  "cross_section2d"
]

/** Data-entry transform types (Data/Transforms). */
export const TRANSFORM_TYPES = ["aggregate", "formula"]

/**
 * Data-entry transform aggregate ops (Data/Transforms/Enums.cpp) —
 * the server-side aggregate transform vocabulary.
 */
export const TRANSFORM_OPS = [
  "count",
  "valid",
  "missing",
  "min",
  "max",
  "sum",
  "avg",
  "variance",
  "variancep",
  "stddev",
  "stddevp",
  "formula",
  "distinct",
  "countdistinct",
  "median",
  "quantile",
  "sqdiffsum",
  "distinct_histogram",
  "topk",
  "bottomk"
]

/**
 * Mark property names the parser consumes (per-mark Utils.h headers and
 * render-property containers). `xc`/`yc` are packed-coordinate fields
 * (e.g. heatmap xy packing); `x`/`y` are plain coordinate fields.
 */
export const SCALE_REFERENCED_PROPS = [
  "x",
  "y",
  "xc",
  "yc",
  "width",
  "height",
  "fillColor",
  "strokeColor",
  "strokeWidth",
  "opacity",
  "size",
  "shape",
  "angle"
]

export const LITERAL_MARK_PROPS = [
  "x",
  "y",
  "xc",
  "yc",
  "width",
  "height",
  "fillColor",
  "strokeColor",
  "strokeWidth",
  "opacity",
  "size",
  "shape",
  "angle",
  "angleUnit",
  "lineJoin",
  "miterLimit"
]

/**
 * Field-referenced mark properties — `{field: "<column>"}` against the
 * mark's data table (x/y on point/symbol marks, geo coordinate columns,
 * wedge angle, windbarb velocity/direction).
 */
export const FIELD_REF_PROPS = [
  "x",
  "y",
  "xc",
  "yc",
  "fillColor",
  "strokeColor",
  "opacity",
  "size",
  "shape",
  "angle",
  "speed",
  "direction"
]

/**
 * Mandatory mark properties — discovered against the live render server
 * (render_vega rejects with `"<prop>" mark property must exist for …`):
 *   points   → size, fillColor   (verified live 2026-12-16)
 *   windbarb → speed, direction  (speed verified live; direction per docs)
 *   polys    → x, y              (verified live 2026-12-15 — the field
 *                                 refs name the polys-format vertex streams)
 *   symbol   → width, height unless x AND x2 are both bound
 *                                 (checked in capability.js — `size`
 *                                 alone is rejected, verified live)
 */
export const REQUIRED_MARK_PROPS = {
  points: ["size", "fillColor"],
  windbarb: ["speed", "direction"],
  polys: ["x", "y"]
}

/**
 * Scale-domain rule (ScaleDomainRangeData.h): a `{"data","field"}` domain
 * is only legal when the referenced data entry uses a `source` (physical
 * table) or embedded `values` — NOT `sql` or `transform`-chained entries.
 * The server will parse the spec but reject the domain at render time.
 * Immerse's convention is client-computed literal domains via MIN/MAX SQL.
 */
export const DOMAIN_REF_ALLOWED_SOURCES = ["source", "values"]

/** Top-level sections the parser recognizes. */
export const TOP_LEVEL_KEYS = [
  "width",
  "height",
  "data",
  "scales",
  "projections",
  "marks",
  "usermeta"
]

/**
 * Scale properties the parser consumes (Scales/Utils.h). `domain` may be
 * an array literal, `{"data","field"}`, or `{"fields":[...]}` for
 * multi-field domains; `range` may be an array or the strings
 * "width"/"height".
 */
export const SCALE_PROPS = [
  "name",
  "type",
  "domain",
  "range",
  "default",
  "nullValue",
  "clamp",
  "exponent",
  "accumulator",
  "minDensityCnt",
  "maxDensityCnt",
  "pctCategory",
  "pctCategoryMargin",
  "field",
  "fields",
  "interpolator"
]

/** Mark object keys (Marks/Utils.h). */
export const MARK_KEYS = [
  "type",
  "from",
  "transform",
  "projection",
  "properties"
]

/** Data entry keys (Data/Utils.h). */
export const DATA_KEYS = [
  "name",
  "format",
  "type",
  "sql",
  "source",
  "dbTableName",
  "values",
  "url",
  "enableHitTesting",
  "coords",
  "layout",
  "from",
  "xyCrossSection",
  "numPoints",
  "numPointsX",
  "numPointsY",
  "dWithinDistance",
  "polysKey",
  "factsKey",
  "factsTableName",
  "aggExpr",
  "filterExpr",
  "enableInSituPolys",
  "geocolumn",
  "transform"
]

/** Keys explicitly absent from the render grammar — client-runtime only. */
export const CLIENT_ONLY_TOP_LEVEL_KEYS = [
  "axes",
  "legends",
  "title",
  "signals",
  "events",
  "encode",
  "autosize",
  "background",
  "padding",
  "config",
  "description",
  "transform",
  "projectionSignals",
  "styles",
  "layout",
  "$schema",
  "scenegraph"
]
