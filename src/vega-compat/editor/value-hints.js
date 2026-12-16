// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

/**
 * USER-TUNABLE value hints — the "what counts as reasonable" config.
 *
 * ENUM_HINTS maps a JSON-path pattern (dot-separated, `*` = one wildcard
 * segment) to a pick-list. ENUM choices come straight from the verified
 * dialect capability matrix — extending the server surface means
 * extending dialect.js, and the pick-lists follow automatically.
 *
 * NUMERIC_HINTS maps a path pattern to a slider spec {min, max, step,
 * scale?} shown when the user clicks a numeric value. Tune these to
 * taste — they only affect the editing UX, never validation.
 */

import {
  MARK_TYPES,
  SCALE_TYPES,
  SCALE_INTERPOLATORS,
  SCALE_ACCUMULATORS,
  SYMBOL_SHAPES,
  PROJECTION_TYPES,
  DATA_FORMATS,
  TRANSFORM_TYPES,
  ANGLE_UNITS,
  LINE_JOIN_TYPES
} from "../dialect"

/** path pattern → enum values */
export const ENUM_HINTS = {
  "marks.*.type": MARK_TYPES,
  "marks.*.properties.shape": SYMBOL_SHAPES,
  "marks.*.properties.angleUnit": ANGLE_UNITS,
  "marks.*.properties.lineJoin": LINE_JOIN_TYPES,
  "scales.*.type": SCALE_TYPES,
  "scales.*.interpolator": SCALE_INTERPOLATORS,
  "scales.*.accumulator": SCALE_ACCUMULATORS,
  "projections.*.type": PROJECTION_TYPES,
  "data.*.format": DATA_FORMATS,
  "data.*.transform.*.type": TRANSFORM_TYPES
}

/**
 * path pattern → slider bounds. `scale: "linear"` (default) or `"log"`
 * for values spanning orders of magnitude.
 */
export const NUMERIC_HINTS = {
  width: { min: 64, max: 2048, step: 8 },
  height: { min: 64, max: 2048, step: 8 },
  "marks.*.properties.size": { min: 1, max: 64, step: 1 },
  "marks.*.properties.opacity": { min: 0, max: 1, step: 0.05 },
  "marks.*.properties.strokeWidth": { min: 0, max: 32, step: 0.5 },
  "marks.*.properties.angle": { min: 0, max: 360, step: 1 },
  "marks.*.properties.width": { min: 1, max: 128, step: 1 },
  "marks.*.properties.height": { min: 1, max: 128, step: 1 },
  "scales.*.exponent": { min: -4, max: 4, step: 0.05 },
  "scales.*.default": { min: 0, max: 255, step: 1 },
  "scales.*.nullValue": { min: 0, max: 255, step: 1 },
  "scales.*.clamp": { min: 0, max: 1, step: 0.05 },
  "scales.*.minDensityCnt": { min: 0, max: 10000, step: 10 },
  "scales.*.maxDensityCnt": { min: 0, max: 100000, step: 100 },
  "scales.*.minDensity2nd": { min: 0, max: 10000, step: 10 },
  "scales.*.maxDensity2nd": { min: 0, max: 100000, step: 100 },
  limit: { min: 1, max: 1000000, step: 1000, scale: "log" }
}

/** keys whose string value names a heavydb table */
export const TABLE_KEYS = ["source", "table"]

/** keys whose string value names a column/field */
export const FIELD_KEYS = ["field"]

/** keys whose value is an array of column/field names */
export const FIELD_ARRAY_KEYS = ["fields"]

/** keys referencing a data-entry name (not a table) */
export const DATAREF_KEYS = ["data"]

/** match "a.*.b" pattern segments against a concrete path array */
export function matchPathPattern(path, pattern) {
  const p = pattern.split(".")
  if (p.length !== path.length) {
    return false
  }
  return p.every((seg, i) => seg === "*" || String(seg) === String(path[i]))
}

/** lookup helper: path → enum list or null */
export function enumForPath(path) {
  for (const pattern of Object.keys(ENUM_HINTS)) {
    if (matchPathPattern(path, pattern)) {
      return ENUM_HINTS[pattern]
    }
  }
  return null
}

/** lookup helper: path → slider spec or null */
export function numericForPath(path) {
  const key = String(path[path.length - 1] || "")
  for (const pattern of Object.keys(NUMERIC_HINTS)) {
    if (matchPathPattern(path, pattern)) {
      return NUMERIC_HINTS[pattern]
    }
  }
  // bare top-level keys (width/height/limit) match by name
  if (Object.prototype.hasOwnProperty.call(NUMERIC_HINTS, key)) {
    return path.length === 1 ? NUMERIC_HINTS[key] : null
  }
  return null
}
