// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

/**
 * Spec-context classifier — given a spec AST + cursor offset, decides what
 * the position *means* for editing UX:
 *
 *   { kind: "table",   ... }             — value names a heavydb table
 *   { kind: "field",   table, ... }      — value names a column of `table`
 *   { kind: "enum",    options, ... }    — categorical, fixed pick-list
 *   { kind: "number",  slider, ... }     — numeric, slider-eligible
 *   { kind: "dataref", options, ... }    — references a data[] entry name
 *   { kind: null }                       — nothing to offer
 *
 * Table resolution for `field` contexts:
 *   data[i].field           → that data entry's table
 *   marks[i].props.*.field  → mark.from.data → data entry → table
 *   encoding.*.field (VL)   → spec.data → table
 *   inside a sql string     → the string's own FROM target
 *
 * Pure — no monaco dependency; offsets come from jsonc-parser nodes.
 */

import { findNodeAtOffset, findNodeAtLocation, getNodeValue } from "jsonc-parser"
import {
  TABLE_KEYS,
  FIELD_KEYS,
  FIELD_ARRAY_KEYS,
  DATAREF_KEYS,
  enumForPath,
  numericForPath
} from "./value-hints"

/* ---- AST helpers ---------------------------------------------------- */

/** jsonc node → path segments upward (["marks",0,"properties","size"]) */
export function pathOf(node) {
  const segs = []
  let n = node
  while (n && n.parent) {
    const p = n.parent
    if (p.type === "array") {
      segs.unshift(p.children.indexOf(n))
    } else if (p.type === "property") {
      segs.unshift(p.children[0].value)
    }
    n = p
  }
  return segs
}

/** true if the node is the VALUE side of a property (or bare array elem) */
function isValueNode(node) {
  if (!node || !node.parent || node.parent.type !== "property") {
    return true
  }
  return node.parent.children[1] === node
}

/* ---- table resolution ----------------------------------------------- */

/** First FROM target inside a sql string, or null. */
export function tableFromSql(sql) {
  const m = /\bfrom\s+["'`]?([A-Za-z_][\w.]*)/i.exec(sql || "")
  return m ? m[1] : null
}

/** SELECT-list aliases (`expr AS name`) — valid field names for marks. */
export function aliasesFromSql(sql) {
  const out = []
  const re = /\bas\s+"?([A-Za-z_]\w*)"?/gi
  let m
  while ((m = re.exec(sql || ""))) {
    out.push(m[1])
  }
  return out
}

/** data entry node → its table (source | table | sql FROM). */
function dataEntryTable(dataEntryNode) {
  if (!dataEntryNode) {
    return null
  }
  const v = getNodeValue(dataEntryNode)
  if (typeof v.source === "string") {
    return v.source
  }
  if (typeof v.table === "string") {
    return v.table
  }
  if (typeof v.sql === "string") {
    return tableFromSql(v.sql)
  }
  return null
}

/** find the data[] entry object node by its `name` */
function dataEntryByName(root, name) {
  const data = findNodeAtLocation(root, ["data"])
  if (!data || data.type !== "array") {
    return null
  }
  return (
    data.children.find(
      d => getNodeValue(d).name === name
    ) || null
  )
}

/** data entry node → {table, aliases} for its fields. */
function dataEntrySource(dataEntryNode) {
  if (!dataEntryNode) {
    return { table: null, aliases: [] }
  }
  return {
    table: dataEntryTable(dataEntryNode),
    aliases: aliasesFromSql(getNodeValue(dataEntryNode).sql)
  }
}

/**
 * Resolve the {table, aliases} a field context refers to:
 *   - path under data[i]       → that entry's table
 *   - path under marks[i]      → marks[i].from.data → entry → table
 *   - path under encoding (VL) → spec.data → table
 */
function resolveFieldSource(root, path) {
  if (path[0] === "data" && typeof path[1] === "number") {
    return dataEntrySource(findNodeAtLocation(root, ["data", path[1]]))
  }
  if (path[0] === "marks" && typeof path[1] === "number") {
    const fromData = findNodeAtLocation(root, ["marks", path[1], "from", "data"])
    const name = fromData && getNodeValue(fromData)
    return dataEntrySource(dataEntryByName(root, name))
  }
  if (path[0] === "encoding") {
    // Vega-Lite: top-level `data` object
    return dataEntrySource(findNodeAtLocation(root, ["data"]))
  }
  if (path[0] === "scales") {
    // domain.field / domain.fields → find domain.data → entry
    const s = findNodeAtLocation(root, ["scales", path[1], "domain", "data"])
    const name = s && getNodeValue(s)
    return dataEntrySource(dataEntryByName(root, name))
  }
  return { table: null, aliases: [] }
}

/* ---- sql-string internals ------------------------------------------- */

/** word boundaries inside a quoted JSON string */
function wordAt(str, i) {
  let s = i
  while (s > 0 && /[\w.]/.test(str[s - 1])) {
    s--
  }
  let e = i
  while (e < str.length && /[\w.]/.test(str[e])) {
    e++
  }
  return { word: str.slice(s, e), start: s, end: e }
}

function sqlContext(root, node, offset) {
  const sql = node.value || ""
  const rel = Math.max(0, offset - node.offset - 1) // -1 for opening quote
  const { word, start, end } = wordAt(sql, rel)
  // word immediately after FROM / JOIN / UPDATE / INTO → table name
  const before = sql.slice(0, start)
  const afterKeyword = /\b(?:from|join|into|update)\s*$/i.test(before)
  // absolute offsets for the word inside the string node
  const abs = { start: node.offset + 1 + start, end: node.offset + 1 + end }
  const path = pathOf(node)
  if (afterKeyword) {
    return { kind: "table", node, range: abs, path }
  }
  const table = tableFromSql(sql)
  if (table) {
    return { kind: "field", table, node, range: abs, path }
  }
  return { kind: null, node, path }
}

/* ---- classifier ------------------------------------------------------ */

/**
 * @param root     jsonc-parser root node
 * @param offset   document offset (model.getOffsetAt(position))
 * @returns context object — `kind: null` when nothing applies
 */
export function specContext(root, offset) {
  const node = findNodeAtOffset(root, offset, true)
  if (!node || !isValueNode(node)) {
    return { kind: null }
  }
  const path = pathOf(node)
  const key = typeof path[path.length - 1] === "string"
    ? path[path.length - 1]
    : null

  // sql string internals first — it swallows word-level contexts
  if (key === "sql" && node.type === "string") {
    return sqlContext(root, node, offset)
  }

  const range = { start: node.offset, end: node.offset + node.length }

  if (node.type === "string") {
    if (TABLE_KEYS.includes(key)) {
      return { kind: "table", node, range, path }
    }
    if (FIELD_KEYS.includes(key)) {
      const src = resolveFieldSource(root, path)
      return {
        kind: "field",
        table: src.table,
        aliases: src.aliases,
        node,
        range,
        path
      }
    }
    if (DATAREF_KEYS.includes(key)) {
      const parentKey = path.length >= 2 ? path[path.length - 2] : null
      if (parentKey === "from" || parentKey === "domain") {
        const data = findNodeAtLocation(root, ["data"])
        const options =
          data && data.type === "array"
            ? data.children.map(d => getNodeValue(d).name).filter(Boolean)
            : []
        return { kind: "dataref", options, node, range, path }
      }
    }
    // array element under a field-array key ("fields": [...])
    const arrayParentKey = typeof path[path.length - 2] === "string"
      ? path[path.length - 2]
      : null
    if (
      node.parent &&
      node.parent.type === "array" &&
      FIELD_ARRAY_KEYS.includes(arrayParentKey)
    ) {
      const src = resolveFieldSource(root, path.slice(0, -1))
      return {
        kind: "field",
        table: src.table,
        aliases: src.aliases,
        node,
        range,
        path
      }
    }
    const options = enumForPath(path)
    if (options) {
      return { kind: "enum", options, node, range, path }
    }
    return { kind: null, node, path }
  }

  if (node.type === "number") {
    const slider = numericForPath(path)
    if (slider) {
      return { kind: "number", slider, node, range, path }
    }
  }

  return { kind: null, node, path }
}

/* ---- field references ----------------------------------------------- */

/** SQL keywords/functions that must not be treated as field names. */
const SQL_NON_FIELDS = new Set([
  "select", "from", "where", "as", "and", "or", "not", "group", "by",
  "order", "limit", "offset", "join", "left", "right", "inner", "outer",
  "full", "cross", "on", "in", "is", "null", "like", "ilike", "between",
  "case", "when", "then", "else", "end", "distinct", "count", "sum",
  "avg", "min", "max", "approx_count_distinct", "approx_median",
  "approx_percentile", "approx_quantile", "cast", "extract", "date_trunc",
  "sample", "union", "all", "exists", "having", "asc", "desc", "true",
  "false", "interval", "over", "partition", "filter", "within", "insert",
  "into", "values", "update", "delete", "create", "drop", "table",
  "array", "unnest", "any", "some", "coalesce", "nullif", "if"
])

/**
 * Every field reference in the document, for catalog validation:
 *   [{field, table, range:{start,end}, path}]
 *
 * Covers:
 *   - "field": "name" properties (dialect + VL encodings)
 *   - elements of "fields": [...] arrays
 *   - identifier tokens inside "sql" strings (keywords + FROM-targets
 *     skipped) — these are the refs that go stale on a table swap
 *
 * `table` is resolved per reference; it may be null when the data entry
 * has no resolvable source.
 */
export function collectFieldRefs(root) {
  const refs = []
  const seen = new Set()
  const push = (field, table, range, path, aliases = []) => {
    const k = `${range.start}:${field}`
    if (!seen.has(k)) {
      seen.add(k)
      refs.push({ field, table, range, path, aliases })
    }
  }

  const visit = node => {
    if (!node) {
      return
    }
    if (node.type === "string" && isValueNode(node)) {
      const path = pathOf(node)
      const key = typeof path[path.length - 1] === "string"
        ? path[path.length - 1]
        : null
      if (key === "sql") {
        const sql = node.value || ""
        const from = tableFromSql(sql)
        if (from) {
          // identifier words that aren't keywords, aren't the FROM
          // target, and aren't SELECT aliases defined in this statement
          const aliases = new Set(aliasesFromSql(sql))
          const re = /[A-Za-z_][\w.]*/g
          let m
          while ((m = re.exec(sql))) {
            const word = m[0]
            const before = sql.slice(0, m.index)
            if (/\b(?:from|join|into|update)\s*["'`]?$/i.test(before)) {
              continue // the table name itself
            }
            if (/\bas\s*$/i.test(before)) {
              continue // alias definition, not a column
            }
            if (/\)\s*$/i.test(before) || /\bas\s*\)\s*$/i.test(before)) {
              continue // derived-table alias: FROM (subquery) t
            }
            if (SQL_NON_FIELDS.has(word.toLowerCase())) {
              continue
            }
            // skip function names (word immediately followed by '(')
            if (sql[m.index + word.length] === "(") {
              continue
            }
            // a later reference to an alias defined above (GROUP BY xy)
            if (aliases.has(word)) {
              continue
            }
            push(
              word,
              from,
              {
                start: node.offset + 1 + m.index,
                end: node.offset + 1 + m.index + word.length
              },
              path
            )
          }
        }
      } else {
        const ctx = specContext(root, node.offset + 1)
        if (ctx && ctx.kind === "field") {
          push(node.value, ctx.table, ctx.range, path, ctx.aliases)
        }
      }
    }
    if (node.children) {
      node.children.forEach(visit)
    }
  }
  visit(root)
  return refs
}

/**
 * Walk the whole document and return every pickable context — used for
 * the "▾ pickable" decorations. For sql strings, emits table-target
 * entries only (fields inside sql stay typeahead-only).
 */
export function collectPickables(root) {
  const out = []
  const visit = node => {
    if (!node) {
      return
    }
    if (
      (node.type === "string" || node.type === "number") &&
      isValueNode(node)
    ) {
      const path = pathOf(node)
      const key = typeof path[path.length - 1] === "string"
        ? path[path.length - 1]
        : null
      if (key === "sql" && node.type === "string") {
        // mark each FROM/JOIN/INTO target inside the sql text
        const sql = node.value || ""
        const re = /\b(?:from|join|into)\s+["'`]?([A-Za-z_][\w.]*)/gi
        let m
        while ((m = re.exec(sql))) {
          const nameStart = m.index + m[0].length - m[1].length
          out.push({
            kind: "table",
            node,
            range: {
              start: node.offset + 1 + nameStart,
              end: node.offset + 1 + nameStart + m[1].length
            },
            path
          })
        }
      } else {
        const ctx = specContext(root, node.offset + 1)
        if (ctx && ctx.kind) {
          out.push(ctx)
        }
      }
    }
    if (node.children) {
      node.children.forEach(visit)
    }
  }
  visit(root)
  return out
}
