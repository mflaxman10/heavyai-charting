// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

/**
 * T1 validator — structural well-formedness for heavydb render-vega specs.
 *
 * This is the *shape* check, not the capability check (that's
 * capability.js): does the spec have the fields the parser dereferences,
 * of the right types, and do cross-references (mark.from.data →
 * data[].name, prop.scale → scales[].name, mark.projection →
 * projections[].name, scale.domain.data → data[].name) resolve?
 *
 * Returns {valid, errors: [{path, message}]}. A spec that fails T1 would
 * throw inside VegaParser — there's no graceful server error.
 */

import { TOP_LEVEL_KEYS, SCALE_PROPS, MARK_KEYS, DATA_KEYS } from "./dialect"

const isObj = v => v !== null && typeof v === "object" && !Array.isArray(v)

function fail(errors, path, message) {
  errors.push({ path, message })
}

/**
 * @param {Object} spec
 * @param {Object} [options]
 * @param {boolean} [options.allowUnknownKeys] - warn vs error on
 *   unrecognized keys (parser ignores them; default: allow, no error)
 */
export function validateSpec(spec, options = {}) {
  const errors = []
  const warnings = []

  if (!isObj(spec)) {
    fail(errors, "/", "spec must be a JSON object")
    return { valid: false, errors, warnings }
  }

  // ---- top level --------------------------------------------------
  for (const k of Object.keys(spec)) {
    if (!TOP_LEVEL_KEYS.includes(k)) {
      warnings.push({
        path: `/${k}`,
        message: `unrecognized top-level key '${k}'`
      })
    }
  }

  for (const dim of ["width", "height"]) {
    if (spec[dim] !== undefined && typeof spec[dim] !== "number") {
      fail(errors, `/${dim}`, `'${dim}' must be a number`)
    }
  }

  const dataNames = new Set()
  const scaleNames = new Set()
  const projNames = new Set()

  // ---- data -------------------------------------------------------
  if (spec.data !== undefined) {
    if (!Array.isArray(spec.data)) {
      fail(errors, "/data", "'data' must be an array")
    } else {
      spec.data.forEach((d, i) => {
        const path = `/data/${i}`
        if (!isObj(d)) {
          fail(errors, path, "data entry must be an object")
          return
        }
        for (const k of Object.keys(d)) {
          if (!DATA_KEYS.includes(k)) {
            warnings.push({
              path: `${path}/${k}`,
              message: `unrecognized data key '${k}'`
            })
          }
        }
        if (typeof d.name !== "string" || !d.name) {
          fail(errors, `${path}/name`, "data entry requires a string 'name'")
        } else {
          dataNames.add(d.name)
        }
        const sources = [
          "sql",
          "source",
          "values",
          "url",
          "dbTableName"
        ].filter(k => d[k] !== undefined)
        if (!sources.length && !d.transform && !d.from) {
          fail(
            errors,
            path,
            "data entry has no input — needs one of: sql, source, values, url, dbTableName, from, transform"
          )
        }
        if (sources.length > 1) {
          fail(
            errors,
            path,
            `data entry declares multiple inputs (${sources.join(
              ", "
            )}) — pick one`
          )
        }
        if (d.format !== undefined) {
          const ok =
            typeof d.format === "string" ||
            (isObj(d.format) && typeof d.format.type === "string")
          if (!ok) {
            fail(
              errors,
              `${path}/format`,
              "'format' must be a string shorthand or an object with a string 'type'"
            )
          }
        }
        if (d.transform !== undefined && !Array.isArray(d.transform)) {
          fail(errors, `${path}/transform`, "'transform' must be an array")
        }
      })
    }
  }

  // ---- scales -----------------------------------------------------
  if (spec.scales !== undefined) {
    if (!Array.isArray(spec.scales)) {
      fail(errors, "/scales", "'scales' must be an array")
    } else {
      spec.scales.forEach((s, i) => {
        const path = `/scales/${i}`
        if (!isObj(s)) {
          fail(errors, path, "scale must be an object")
          return
        }
        for (const k of Object.keys(s)) {
          if (!SCALE_PROPS.includes(k)) {
            warnings.push({
              path: `${path}/${k}`,
              message: `unrecognized scale key '${k}'`
            })
          }
        }
        if (typeof s.name !== "string" || !s.name) {
          fail(errors, `${path}/name`, "scale requires a string 'name'")
        } else {
          scaleNames.add(s.name)
        }
        if (s.type !== undefined && typeof s.type !== "string") {
          fail(errors, `${path}/type`, "'type' must be a string")
        }
        if (isObj(s.domain)) {
          const dm = s.domain
          if (dm.data !== undefined && typeof dm.data !== "string") {
            fail(
              errors,
              `${path}/domain/data`,
              "domain 'data' ref must be a string"
            )
          } else if (typeof dm.data === "string") {
            if (dm.field === undefined && dm.fields === undefined) {
              fail(
                errors,
                `${path}/domain`,
                "data-referenced domain requires 'field' or 'fields'"
              )
            }
            // ref resolution checked after all names collected
          } else if (dm.fields === undefined) {
            fail(
              errors,
              `${path}/domain`,
              "object domain must have 'data' or 'fields'"
            )
          }
        }
      })
    }
  }

  // ---- projections -------------------------------------------------
  if (spec.projections !== undefined) {
    if (!Array.isArray(spec.projections)) {
      fail(errors, "/projections", "'projections' must be an array")
    } else {
      spec.projections.forEach((p, i) => {
        const path = `/projections/${i}`
        if (!isObj(p)) {
          fail(errors, path, "projection must be an object")
          return
        }
        if (typeof p.name !== "string" || !p.name) {
          fail(errors, `${path}/name`, "projection requires a string 'name'")
        } else {
          projNames.add(p.name)
        }
        if (p.bounds !== undefined) {
          const b = p.bounds
          const ok =
            isObj(b) &&
            Array.isArray(b.x) &&
            b.x.length === 2 &&
            Array.isArray(b.y) &&
            b.y.length === 2
          if (!ok) {
            fail(
              errors,
              `${path}/bounds`,
              "'bounds' must be {x: [min, max], y: [min, max]}"
            )
          }
        }
      })
    }
  }

  // ---- marks ------------------------------------------------------
  if (spec.marks !== undefined) {
    if (!Array.isArray(spec.marks)) {
      fail(errors, "/marks", "'marks' must be an array")
    } else {
      spec.marks.forEach((m, i) => {
        const path = `/marks/${i}`
        if (!isObj(m)) {
          fail(errors, path, "mark must be an object")
          return
        }
        for (const k of Object.keys(m)) {
          if (!MARK_KEYS.includes(k)) {
            warnings.push({
              path: `${path}/${k}`,
              message: `unrecognized mark key '${k}'`
            })
          }
        }
        if (typeof m.type !== "string" || !m.type) {
          fail(errors, `${path}/type`, "mark requires a string 'type'")
        }
        if (m.from !== undefined) {
          if (!isObj(m.from) || typeof m.from.data !== "string") {
            fail(errors, `${path}/from`, "'from' must be {data: \"<name>\"}")
          } else if (!dataNames.has(m.from.data)) {
            fail(
              errors,
              `${path}/from/data`,
              `references undefined data source '${m.from.data}'`
            )
          }
        }
        if (m.projection !== undefined && typeof m.projection === "string") {
          if (projNames.size && !projNames.has(m.projection)) {
            fail(
              errors,
              `${path}/projection`,
              `references undefined projection '${m.projection}'`
            )
          }
        }
        if (m.properties !== undefined) {
          if (!isObj(m.properties)) {
            fail(errors, `${path}/properties`, "'properties' must be an object")
          } else {
            for (const [pk, pv] of Object.entries(m.properties)) {
              if (isObj(pv) && pv.scale !== undefined) {
                if (typeof pv.scale !== "string") {
                  fail(
                    errors,
                    `${path}/properties/${pk}`,
                    "scale ref must be a string name"
                  )
                } else if (scaleNames.size && !scaleNames.has(pv.scale)) {
                  fail(
                    errors,
                    `${path}/properties/${pk}`,
                    `references undefined scale '${pv.scale}'`
                  )
                }
              }
            }
          }
        }
      })
    }
  }

  // ---- second pass: domain data refs -------------------------------
  (spec.scales || []).forEach((s, i) => {
    const dm = s && s.domain
    if (isObj(dm) && typeof dm.data === "string" && !dataNames.has(dm.data)) {
      fail(
        errors,
        `/scales/${i}/domain/data`,
        `references undefined data source '${dm.data}'`
      )
    }
  })

  return { valid: errors.length === 0, errors, warnings }
}
