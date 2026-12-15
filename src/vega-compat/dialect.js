// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

/**
 * The heavydb server-side render-vega dialect.
 *
 * This is NOT Vega. There is no version field, no published schema doc —
 * the authoritative definition is VegaParser.cpp and the Scales/Marks/
 * Projections type enums in heavydb's QueryRenderer. This module encodes
 * that supported surface so a spec can be checked (or a Vega-Lite spec
 * compiled) against what the server can actually render.
 *
 * Anything outside this surface must render on the client Vega runtime
 * path — the capability router's decision boundary.
 */

export const MARK_TYPES = [
  "points", // scatter / point clouds
  "polys", // filled polygons (geo choropleths, regions)
  "lines", // line charts, linework
  "mesh2d", // raster/terrain surface meshes
  "symbols", // symbol maps (packed shape+color)
  "windbarbs" // wind vector barbs
]

export const SCALE_TYPES = [
  "linear",
  "pow",
  "sqrt",
  "log",
  "ordinal",
  "quantize",
  "threshold"
]

export const PROJECTION_TYPES = ["mercator"]

export const SYMBOL_SHAPES = [
  "circle",
  "square",
  "cross",
  "diamond",
  "triangle_up",
  "triangle_down",
  "triangle_left",
  "triangle_right",
  "wedge",
  "hexagon_vert",
  "hexagon_horiz",
  "arrow_up",
  "arrow_down",
  "arrow_left",
  "arrow_right"
]

/** Data input formats the parser accepts on a data entry's `format` field. */
export const DATA_FORMATS = ["rows", "polys", "lines", "lonLat"]

/**
 * Mark property names keyed by how VegaParser consumes them.
 * `scale:`-valued properties are scale-referenced encodings; the rest are
 * literal or field-referenced properties.
 */
export const SCALE_REFERENCED_PROPS = [
  "x",
  "y",
  "width",
  "height",
  "fillColor",
  "strokeColor",
  "strokeWidth",
  "opacity",
  "size",
  "shape"
]

export const LITERAL_MARK_PROPS = [
  "x",
  "y",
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

/**
 * Field-referenced mark properties — `{field: "<column>"}` against the
 * mark's data table. (x/y on point/symbol marks, geo coordinate columns,
 * wedge angle, windbarb velocity/direction.)
 */
export const FIELD_REF_PROPS = [
  "x",
  "y",
  "fillColor",
  "strokeColor",
  "opacity",
  "size",
  "shape",
  "angle"
]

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
  "marks"
]

/**
 * Keys explicitly absent from the render grammar — these all belong to the
 * client rendering path (axes/legends/titles are drawn by the host UI;
 * signals/signals events are interactivity the server cannot evaluate;
 * top-level `transform`/`usermeta`/`autosize`/`encode`/`config` are Vega
 * runtime concerns).
 */
export const CLIENT_ONLY_TOP_LEVEL_KEYS = [
  "axes",
  "legends",
  "title",
  "signals",
  "events",
  "encode",
  "usermeta",
  "autosize",
  "background",
  "padding",
  "config",
  "description",
  "transform",
  "projectionSignals",
  "styles",
  "layout"
]
