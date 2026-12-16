// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

/**
 * Spec editor — Monaco wrapper wiring vega-compat validation into editor
 * squiggles (megaplan P2).
 *
 *   - JSON syntax errors            → Error markers at the exact offset
 *   - validateSpec() issues (T1)    → Error markers at the JSON-pointer path
 *   - checkSpec() issues (T2)       → Error markers; warnings → Warning markers
 *
 * Pointer paths ("/scales/0/domain") resolve to ranges via jsonc-parser's
 * AST; unresolved paths mark the deepest resolvable ancestor.
 *
 * Uses `edcore.main` + a monarch JSON tokenizer registered as the
 * `vega-spec` language — no language-service worker needed. All squiggles
 * come from vega-compat's own T1/T2 validation.
 *
 *   const ed = createSpecEditor(el, { value, onValidation, catalog })
 *   ed.setSpec(obj) / ed.getSpec() / ed.getText() / ed.dispose()
 *
 * Interactive affordances:
 *   - every classified token gets a dotted underline + ▾ affordance —
 *     click it: enums/table/field/dataref open a filterable pick-list,
 *     numbers open a slider (bounds from value-hints.js)
 *   - Ctrl+Space / typing inside a token triggers context type-ahead
 *   - `options.catalog = {tables(), fields(table)}` supplies live
 *     table/column names (async; absent → those pickers just offer
 *     nothing extra)
 */

import * as monaco from "monaco-editor/esm/vs/editor/edcore.main"
import { parse as parseJson, parseTree } from "jsonc-parser"
import { locate } from "./json-pointer"
import {
  specContext,
  collectPickables,
  collectFieldRefs
} from "./spec-context"

const LANG_ID = "vega-spec"

monaco.languages.register({
  id: LANG_ID,
  extensions: [".vegaspec"],
  aliases: ["Vega Spec", "JSON"]
})
monaco.languages.setMonarchTokensProvider(LANG_ID, {
  defaultToken: "",
  tokenizer: {
    root: [
      [/\/\/.*/, "comment"],
      [/\/\*/, "comment", "@comment"],
      [/"(?:[^"\\]|\\.)*"(?=\s*:)/, "key"],
      [/"(?:[^"\\]|\\.)*"?/, "string"],
      [/\b(?:true|false|null)\b/, "keyword"],
      [/-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/, "number"],
      [/[{}[\]]/, "@brackets"],
      [/[:,]/, "delimiter"],
      [/\s+/, "white"]
    ],
    comment: [
      [/[^/*]+/, "comment"],
      [/\*\//, "comment", "@pop"],
      [/[/*]/, "comment"]
    ]
  }
})
monaco.languages.setLanguageConfiguration(LANG_ID, {
  brackets: [
    ["{", "}"],
    ["[", "]"]
  ],
  autoClosingPairs: [
    { open: "{", close: "}" },
    { open: "[", close: "]" },
    { open: '"', close: '"' }
  ]
})
import { validateSpec } from "../schema"
import { checkSpec } from "../capability"

const OWNER = "vega-compat"
const DEFAULT_DEBOUNCE_MS = 300

/* ---- injected CSS ---------------------------------------------------- */

const CSS = `
.vega-pickable { border-bottom: 1px dotted #45b1e8; cursor: pointer; }
.vega-pickable-caret { color: #45b1e8; font-size: 10px; margin-left: 2px;
  cursor: pointer; user-select: none; }
.vega-picker { background: #fff; border: 1px solid #999; border-radius: 4px;
  box-shadow: 0 4px 12px rgba(0,0,0,.25); min-width: 220px; max-width: 340px;
  font-family: sans-serif; font-size: 12px; z-index: 50; }
.vega-picker input[type=text], .vega-picker input[type=number] {
  width: 100%; box-sizing: border-box; border: none; border-bottom: 1px solid #ddd;
  padding: 6px 8px; font-size: 12px; outline: none; }
.vega-picker ul { list-style: none; margin: 0; padding: 0; max-height: 180px;
  overflow: auto; }
.vega-picker li { padding: 4px 10px; cursor: pointer; white-space: nowrap;
  overflow: hidden; text-overflow: ellipsis; }
.vega-picker li.active, .vega-picker li:hover { background: #e8f3fb; }
.vega-picker li .pk-type { color: #999; margin-left: 6px; font-size: 10px; }
.vega-field-missing { text-decoration: line-through #c0392b;
  text-decoration-thickness: 2px; color: #a33 !important; }
.vega-slider { padding: 8px 10px; display: flex; align-items: center; gap: 8px; }
.vega-slider input[type=range] { width: 160px; }
.vega-slider input[type=number] { width: 64px; border: 1px solid #ddd;
  padding: 2px 4px; font-size: 12px; }
`

function ensureStyles() {
  if (
    typeof document !== "undefined" &&
    !document.getElementById("vega-spec-editor-css")
  ) {
    const s = document.createElement("style")
    s.id = "vega-spec-editor-css"
    s.textContent = CSS
    document.head.appendChild(s)
  }
}

/* ---- interactive pickers --------------------------------------------- */

/**
 * Replace the document range a context covers with a new value, and
 * advance ctx.range.end so repeated applies (slider drags) replace the
 * latest text instead of appending at a stale offset.
 * String nodes → JSON-quoted replacement; numbers → literal; sql-inner
 * word ranges → raw text (already inside the quotes).
 */
function applyContextEdit(model, ctx, value) {
  const nodeLen = ctx.node ? ctx.node.length : 0
  const isInner =
    ctx.range &&
    ctx.node &&
    (ctx.range.start !== ctx.node.offset ||
      ctx.range.end !== ctx.node.offset + nodeLen)
  const text =
    ctx.node && ctx.node.type === "number"
      ? String(value)
      : isInner
      ? String(value)
      : JSON.stringify(String(value))
  const range = monaco.Range.fromPositions(
    model.getPositionAt(ctx.range.start),
    model.getPositionAt(ctx.range.end)
  )
  const oldText = model.getValueInRange(range)
  model.pushEditOperations([], [{ range, text }], () => null)
  ctx.range.end += text.length - oldText.length
  if (ctx.node) {
    ctx.node.length += text.length - oldText.length
  }
}

/** fetch the item list for a context (catalog-backed kinds are async) */
async function itemsForContext(ctx, catalog) {
  if (!ctx || !ctx.kind) {
    return []
  }
  if (ctx.kind === "enum" || ctx.kind === "dataref") {
    return (ctx.options || []).map(v => ({ label: v }))
  }
  if (ctx.kind === "table") {
    const tables = catalog && (await catalog.tables())
    return (tables || []).map(t => ({ label: t }))
  }
  if (ctx.kind === "field") {
    if (!ctx.table || !catalog) {
      return []
    }
    const cols = await catalog.fields(ctx.table)
    return (cols || []).map(c => ({
      label: typeof c === "string" ? c : c.name,
      detail: typeof c === "string" ? "" : c.type
    }))
  }
  return []
}

/** floating list picker (enum / table / field / dataref) */
function makeListPicker(editor, model, ctx, position, catalog, onClose) {
  const domNode = document.createElement("div")
  domNode.className = "vega-picker"
  const input = document.createElement("input")
  input.type = "text"
  input.placeholder = "filter…"
  const ul = document.createElement("ul")
  domNode.appendChild(input)
  domNode.appendChild(ul)

  let items = []
  let active = 0
  const close = () => onClose()
  const apply = item => {
    if (item) {
      applyContextEdit(model, ctx, item.label)
    }
    close()
    editor.focus()
  }
  const render = () => {
    const q = input.value.toLowerCase()
    const shown = items.filter(i => i.label.toLowerCase().includes(q))
    active = Math.min(active, Math.max(0, shown.length - 1))
    ul.innerHTML = ""
    shown.slice(0, 60).forEach((item, i) => {
      const li = document.createElement("li")
      li.textContent = item.label
      if (item.detail) {
        const d = document.createElement("span")
        d.className = "pk-type"
        d.textContent = item.detail
        li.appendChild(d)
      }
      if (i === active) {
        li.className = "active"
      }
      li.onmousedown = e => {
        e.preventDefault()
        apply(item)
      }
      ul.appendChild(li)
    })
    return shown
  }
  let shown = []
  input.oninput = () => {
    shown = render()
  }
  input.onkeydown = e => {
    if (e.key === "ArrowDown") {
      active++
      e.preventDefault()
      render()
    } else if (e.key === "ArrowUp") {
      active--
      e.preventDefault()
      render()
    } else if (e.key === "Enter") {
      apply((shown.length ? shown : items)[Math.max(0, active)])
    } else if (e.key === "Escape") {
      close()
      editor.focus()
    }
  }
  itemsForContext(ctx, catalog).then(list => {
    items = list
    shown = render()
  })

  const widget = {
    getId: () => "vega.picker",
    getDomNode: () => domNode,
    getPosition: () => ({
      position,
      preference: [
        monaco.editor.ContentWidgetPositionPreference.BELOW,
        monaco.editor.ContentWidgetPositionPreference.ABOVE
      ]
    })
  }
  return { widget, focus: () => input.focus() }
}

/** floating slider for numeric contexts — live-updates the document */
function makeSliderPicker(editor, model, ctx, position, onClose) {
  const { min, max, step } = ctx.slider
  const domNode = document.createElement("div")
  domNode.className = "vega-picker vega-slider"
  const range = document.createElement("input")
  range.type = "range"
  range.min = String(min)
  range.max = String(max)
  range.step = String(step)
  const num = document.createElement("input")
  num.type = "number"
  num.min = String(min)
  num.max = String(max)
  num.step = String(step)
  domNode.appendChild(range)
  domNode.appendChild(num)

  const current = ctx.node && typeof ctx.node.value === "number"
    ? ctx.node.value
    : min
  range.value = String(Math.min(max, Math.max(min, current)))
  num.value = String(current)

  const close = () => onClose()
  const apply = v => {
    const n = Number(v)
    if (!isNaN(n)) {
      num.value = String(n)
      range.value = String(Math.min(max, Math.max(min, n)))
      applyContextEdit(model, ctx, n)
    }
  }
  range.oninput = () => apply(range.value)
  num.onchange = () => apply(num.value)
  domNode.onkeydown = e => {
    if (e.key === "Escape") {
      close()
      editor.focus()
    }
  }

  const widget = {
    getId: () => "vega.slider",
    getDomNode: () => domNode,
    getPosition: () => ({
      position,
      preference: [
        monaco.editor.ContentWidgetPositionPreference.BELOW,
        monaco.editor.ContentWidgetPositionPreference.ABOVE
      ]
    })
  }
  return { widget, focus: () => range.focus() }
}

/** position → pickable ctx lookup for click + hover */
function pickableAt(pickables, model, position, tolerance = 0) {
  const offset = model.getOffsetAt(position)
  return pickables.find(
    p => offset >= p.range.start - 0 && offset <= p.range.end + tolerance
  )
}

/**
 * Install the interactive layer on an editor:
 *   - "▾" pickable decorations on every classified token (the visual
 *     affordance that a pull-down exists)
 *   - click → list picker (enum/table/field/dataref) or slider (number)
 *   - type-ahead via the completion provider (Ctrl+Space / typing)
 *   - catalog: {tables(): Promise<string[]>, fields(t): Promise<[{name,type}]>}
 */
const MISSING_OWNER = "vega-catalog"

function installInteractions(editor, model, options) {
  const catalog = options.catalog
  const pickableDecos = editor.createDecorationsCollection()
  const missingDecos = editor.createDecorationsCollection()
  const fieldCache = new Map() // table → Promise<Set<colname>>
  let pickables = []
  let openWidget = null
  const closeWidget = () => {
    if (openWidget) {
      editor.removeContentWidget(openWidget)
      openWidget = null
    }
  }

  const refresh = () => {
    const root = parseTree(model.getValue())
    pickables = root ? collectPickables(root) : []
    pickableDecos.set(
      pickables.map(p => ({
        range: monaco.Range.fromPositions(
          model.getPositionAt(p.range.start),
          model.getPositionAt(p.range.end)
        ),
        options: {
          inlineClassName: "vega-pickable",
          after: { content: "▾", inlineClassName: "vega-pickable-caret" },
          hoverMessage:
            p.kind === "number"
              ? "▾ click for slider — or type a value"
              : "▾ click for choices — type-ahead available"
        }
      }))
    )
  }

  const open = (ctx, pos) => {
    closeWidget()
    const made =
      ctx.kind === "number"
        ? makeSliderPicker(editor, model, ctx, pos, closeWidget)
        : makeListPicker(editor, model, ctx, pos, catalog, closeWidget)
    openWidget = made.widget
    editor.addContentWidget(made.widget)
    made.focus()
  }

  const sub = editor.onMouseDown(e => {
    const pos = e.target.position
    if (!pos) {
      return
    }
    // exact hit, or a click on the ▾ affordance glyph just past the token
    const p =
      pickableAt(pickables, model, pos) || pickableAt(pickables, model, pos, 2)
    if (p) {
      open(p, pos)
    } else {
      closeWidget()
    }
  })

  const comp = monaco.languages.registerCompletionItemProvider(LANG_ID, {
    triggerCharacters: ['"'],
    async provideCompletionItems(m, position) {
      const root = parseTree(m.getValue())
      const ctx = specContext(root, m.getOffsetAt(position))
      if (!ctx || !ctx.kind || ctx.kind === "number") {
        return { suggestions: [] }
      }
      const items = await itemsForContext(ctx, catalog)
      const word = m.getWordUntilPosition(position)
      const range = new monaco.Range(
        position.lineNumber,
        word.startColumn,
        position.lineNumber,
        word.endColumn
      )
      return {
        suggestions: items.map(i => ({
          label: i.label,
          kind:
            ctx.kind === "table"
              ? monaco.languages.CompletionItemKind.Module
              : ctx.kind === "field"
              ? monaco.languages.CompletionItemKind.Field
              : monaco.languages.CompletionItemKind.Value,
          detail: i.detail || ctx.kind,
          insertText: i.label,
          range
        }))
      }
    }
  })

  /* ---- catalog field validation ------------------------------------- */
  // fields whose names aren't columns of their resolved table get a
  // strike-through + an Error marker; onFields(missing) lets the host
  // disable render and count the problems.

  const fieldSet = table => {
    if (!fieldCache.has(table)) {
      fieldCache.set(
        table,
        Promise.resolve(catalog.fields(table))
          .then(
            cols =>
              new Set(cols.map(c => (typeof c === "string" ? c : c.name)))
          )
          .catch(() => null) // catalog offline → no strikes, no error
      )
    }
    return fieldCache.get(table)
  }

  const validateFields = async () => {
    if (!catalog || !catalog.fields) {
      missingDecos.set([])
      if (options.onFields) {
        options.onFields([])
      }
      return
    }
    const root = parseTree(model.getValue())
    if (!root) {
      return
    }
    const refs = collectFieldRefs(root)
    const tables = [...new Set(refs.map(r => r.table).filter(Boolean))]
    const sets = {}
    await Promise.all(
      tables.map(async t => {
        sets[t] = await fieldSet(t)
      })
    )
    const missing = refs.filter(r => {
      if (!r.table || !sets[r.table]) {
        return false
      }
      const last = String(r.field).split(".").pop()
      const aliases = new Set(r.aliases || [])
      return (
        !sets[r.table].has(r.field) &&
        !sets[r.table].has(last) &&
        !aliases.has(r.field) &&
        !aliases.has(last)
      )
    })
    missingDecos.set(
      missing.map(m => ({
        range: monaco.Range.fromPositions(
          model.getPositionAt(m.range.start),
          model.getPositionAt(m.range.end)
        ),
        options: {
          inlineClassName: "vega-field-missing",
          hoverMessage: `'${m.field}' is not a column of '${m.table}'`
        }
      }))
    )
    monaco.editor.setModelMarkers(
      model,
      MISSING_OWNER,
      missing.map(m => {
        const s = model.getPositionAt(m.range.start)
        const e = model.getPositionAt(m.range.end)
        return {
          startLineNumber: s.lineNumber,
          startColumn: s.column,
          endLineNumber: e.lineNumber,
          endColumn: e.column,
          message: `field '${m.field}' not in table '${m.table}'`,
          severity: monaco.MarkerSeverity.Error
        }
      })
    )
    if (options.onFields) {
      options.onFields(missing)
    }
  }

  refresh()
  validateFields()
  const modelSub = model.onDidChangeContent(() => {
    refresh()
    validateFields()
  })

  return {
    refresh,
    dispose() {
      closeWidget()
      sub.dispose()
      comp.dispose()
      modelSub.dispose()
      pickableDecos.clear()
      missingDecos.clear()
      monaco.editor.setModelMarkers(model, MISSING_OWNER, [])
    }
  }
}

function nodeRange(model, node) {
  const start = model.getPositionAt(node.offset)
  const end = model.getPositionAt(node.offset + node.length)
  return {
    startLineNumber: start.lineNumber,
    startColumn: start.column,
    endLineNumber: end.lineNumber,
    endColumn: end.column
  }
}

function marker(model, root, path, message, severity) {
  const node = root ? locate(root, path) : null
  const range = node
    ? nodeRange(model, node)
    : {
        startLineNumber: 1,
        startColumn: 1,
        endLineNumber: 1,
        endColumn: 1
      }
  return { ...range, message, severity }
}

/**
 * Run T1 (structural) + T2 (capability) validation over a spec object and
 * return { markers, issues, warnings, report } — pure, testable without DOM.
 */
export function validateSpecObject(model, text) {
  const parseErrors = []
  const spec = parseJson(text, parseErrors, { allowTrailingComma: true })
  if (parseErrors.length) {
    const markers = parseErrors.map(e => {
      const pos = model.getPositionAt(e.offset)
      return {
        startLineNumber: pos.lineNumber,
        startColumn: pos.column,
        endLineNumber: pos.lineNumber,
        endColumn: pos.column + 1,
        message: `JSON syntax error: ${e.error}`,
        severity: monaco.MarkerSeverity.Error
      }
    })
    return { markers, spec: undefined }
  }
  if (spec === undefined || spec === null || typeof spec !== "object") {
    return { markers: [], spec }
  }

  const root = parseTree(text)
  const t1 = validateSpec(spec) // T1: {valid, errors: [{path,message}], warnings}
  const report = checkSpec(spec) // T2: {issues, warnings, ...}
  const markers = []
  for (const e of t1.errors) {
    markers.push(
      marker(
        model,
        root,
        e.path,
        `[schema] ${e.message}`,
        monaco.MarkerSeverity.Error
      )
    )
  }
  for (const w of t1.warnings) {
    markers.push(
      marker(
        model,
        root,
        w.path,
        `[schema] ${w.message}`,
        monaco.MarkerSeverity.Warning
      )
    )
  }
  for (const i of report.issues || []) {
    markers.push(
      marker(
        model,
        root,
        i.path,
        `[server] ${i.feature}: ${i.reason}`,
        monaco.MarkerSeverity.Error
      )
    )
  }
  for (const w of report.warnings || []) {
    markers.push(
      marker(
        model,
        root,
        w.path,
        `[server] ${w.feature}: ${w.reason}`,
        monaco.MarkerSeverity.Warning
      )
    )
  }
  return { markers, spec, t1, report }
}

/**
 * Create a Monaco spec editor on `container`.
 * options:
 *   value        — initial text (string) or spec object
 *   debounceMs   — validation debounce (default 300)
 *   onValidation — cb({spec, issues, report, parseError}) after each pass
 *   monaco       — extra monaco.editor.create() options
 */
export function createSpecEditor(container, options = {}) {
  ensureStyles()
  const initial =
    typeof options.value === "string"
      ? options.value
      : JSON.stringify(options.value || {}, null, 2)
  const model = monaco.editor.createModel(initial, LANG_ID)
  const editor = monaco.editor.create(
    container,
    Object.assign(
      {
        model,
        automaticLayout: true,
        minimap: { enabled: false },
        fontSize: 12,
        scrollBeyondLastLine: false,
        tabSize: 2,
        folding: true,
        renderWhitespace: "none",
        fixedOverflowWidgets: true
      },
      options.monaco || {}
    )
  )

  const runValidation = () => {
    const text = model.getValue()
    const { markers, spec, t1, report } = validateSpecObject(model, text)
    monaco.editor.setModelMarkers(model, OWNER, markers)
    if (options.onValidation) {
      options.onValidation({
        spec,
        t1,
        report,
        parseError: spec === undefined && text.trim().length > 0
      })
    }
  }

  let timer = null
  const sub = model.onDidChangeContent(() => {
    clearTimeout(timer)
    timer = setTimeout(runValidation, options.debounceMs || DEFAULT_DEBOUNCE_MS)
  })
  runValidation()
  const interactions = installInteractions(editor, model, options)

  return {
    editor,
    model,
    getText: () => model.getValue(),
    getSpec() {
      try {
        return JSON.parse(model.getValue())
      } catch (e) {
        return undefined
      }
    },
    setSpec(spec) {
      model.setValue(
        typeof spec === "string" ? spec : JSON.stringify(spec, null, 2)
      )
    },
    validate: runValidation,
    dispose() {
      clearTimeout(timer)
      sub.dispose()
      interactions.dispose()
      editor.dispose()
      model.dispose()
    }
  }
}

export { monaco }
