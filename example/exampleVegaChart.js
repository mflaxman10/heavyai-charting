// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

/**
 * vegaChart demo — spec-driven chart behind dc.enableVegaChart.
 * Talks to a tiny local bridge (/query, /render) that proxies to a live
 * heavydb test server; the bridge returns {image: <b64 png>} so the chart
 * exercises its real renderVegaAsync path.
 */

import * as dc from "../src/index.js"
import * as vegaEmbed from "vega-embed"

const BRIDGE = "" // same origin

// Minimal connector shim implementing the two methods vegaChart calls.
const con = {
  renderVegaAsync(widgetid, vegaJson, opts) {
    return fetch(BRIDGE + "/render", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ widgetid, vega: vegaJson })
    }).then(r => {
      if (!r.ok) {
        return r.text().then(t => {
          throw new Error(t || ("HTTP " + r.status))
        })
      }
      return r.json()
    })
  },
  queryAsync(sql) {
    return fetch(BRIDGE + "/query", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sql })
    }).then(r => {
      if (!r.ok) {
        return r.text().then(t => {
          throw new Error(t || ("HTTP " + r.status))
        })
      }
      return r.json()
    })
  }
}

dc.enableVegaChart(true)

// live table/column catalog for the editor's pull-downs + type-ahead.
// ?mockcatalog — canned catalog for offline dev (no heavydb needed).
const MOCK_CATALOG = {
  tables: () =>
    Promise.resolve([
      "r_rgb_flat",
      "r_rgb",
      "r_dem",
      "heavyai_us_states",
      "heavyai_countries"
    ]),
  fields: t =>
    Promise.resolve(
      t === "r_rgb_flat"
        ? [
            { name: "rowid", type: "BIGINT" },
            { name: "x", type: "DOUBLE" },
            { name: "y", type: "DOUBLE" },
            { name: "band_1", type: "SMALLINT" },
            { name: "band_2", type: "SMALLINT" },
            { name: "band_3", type: "SMALLINT" }
          ]
        : t === "r_dem"
          ? [
              { name: "x", type: "DOUBLE" },
              { name: "y", type: "DOUBLE" },
              { name: "band_1", type: "FLOAT" }
            ]
          : t === "r_rgb"
            ? [
                { name: "x", type: "DOUBLE" },
                { name: "y", type: "DOUBLE" },
                { name: "packed_color", type: "INTEGER" }
              ]
            : t === "heavyai_countries"
              ? [
                  { name: "NAME", type: "TEXT" },
                  { name: "GDP_MD", type: "INTEGER" },
                  { name: "POP_EST", type: "DOUBLE" },
                  { name: "geom", type: "GEOMETRY" }
                ]
              : [
                  { name: "id", type: "TEXT" },
                  { name: "abbr", type: "TEXT" },
                  { name: "name", type: "TEXT" },
                  { name: "geom", type: "GEOMETRY" }
                ]
    )
}
const catalog = /mockcatalog/.test(location.search)
  ? MOCK_CATALOG
  : {
  tables() {
    return con
      .queryAsync(
        "SELECT table_name FROM information_schema.tables ORDER BY table_name"
      )
      .then(rows => rows.map(r => r.table_name))
  },
  fields(table) {
    const t = table.replace(/'/g, "''")
    return con
      .queryAsync(
        `SELECT column_name, data_type FROM information_schema.columns ` +
          `WHERE table_name = '${t}' ORDER BY column_name`
      )
      .then(rows => rows.map(r => ({ name: r.column_name, type: r.data_type })))
  }
}

let chart = null
let currentExample = null
let specEditor = null

function el(tag, cls, text) {
  const n = document.createElement(tag)
  if (cls) {n.className = cls}
  if (text !== undefined) {n.textContent = text}
  return n
}

function renderExampleCard(e, host) {
  const card = el("div", "card")
  const titleRow = el("div", "card-title")
  titleRow.textContent = e.title + " "
  titleRow.appendChild(el("span", "badge badge-" + e.lane, e.lane))
  card.appendChild(titleRow)
  card.appendChild(el("div", "card-desc", e.description))
  if (e.requiresTable) {
    card.appendChild(el("div", "card-req", "needs table: " + e.requiresTable))
  }
  card.onclick = () => loadExample(e)
  host.appendChild(card)
}

function renderGallery() {
  const gallery = document.getElementById("gallery")
  gallery.innerHTML = ""
  dc.exampleLanes().forEach(lane => {
    const cats = dc.exampleCategories(lane.id)
    const state = { active: cats[0] || null, search: "" }

    const lh = el("div", "lane-head")
    lh.appendChild(el("span", "lane-label", lane.label))
    const search = el("input", "lane-search")
    search.type = "text"
    search.placeholder = "filter…"
    lh.appendChild(search)
    gallery.appendChild(lh)
    gallery.appendChild(el("div", "lane-blurb", lane.blurb))

    const btnRow = el("div", "cat-btns")
    gallery.appendChild(btnRow)
    const cards = el("div", "cards")
    gallery.appendChild(cards)

    const renderCards = () => {
      cards.innerHTML = ""
      if (state.search) {
        // search spans all groups
        dc
          .vegaChartExamples({ lane: lane.id, search: state.search })
          .forEach(e => renderExampleCard(e, cards))
      } else {
        const catHead = el("div", "cat-head", state.active || "")
        cards.appendChild(catHead)
        dc
          .vegaChartExamples({ lane: lane.id, category: state.active })
          .forEach(e => renderExampleCard(e, cards))
      }
    }

    const renderBtns = () => {
      btnRow.innerHTML = ""
      cats.forEach(cat => {
        const b = el(
          "button",
          "cat-btn" + (cat === state.active && !state.search ? " active" : ""),
          cat
        )
        b.onclick = () => {
          state.active = cat
          state.search = ""
          search.value = ""
          renderBtns()
          renderCards()
        }
        btnRow.appendChild(b)
      })
    }

    search.oninput = () => {
      state.search = search.value.trim()
      renderBtns()
      renderCards()
    }

    renderBtns()
    renderCards()
  })
}

function loadExample(e) {
  currentExample = e
  specEditor.setSpec(e.spec)
  document.getElementById("status").textContent =
    e.title + " — lane: " + e.lane + (e.requiresTable ? " · " + e.requiresTable : "")
  document.getElementById("chart").innerHTML = ""
  // editor onValidation fires on setSpec → report panel updates itself
}

function reportText(e, v) {
  // accepts either an editor validation result {spec, issues, report,
  // parseError} or a bare checkSpec() report (chart.compatReport())
  if (v && v.parseError) {
    return "JSON syntax error — see editor markers\n"
  }
  const rep = (v && v.report) || v || {}
  let t =
    "[" + (rep.dialect || "?") + "] serverCompatible=" + rep.serverCompatible + "\n"
  ;((v && v.t1 && v.t1.errors) || []).forEach(i => {
    t += "T1   " + i.path + "  " + i.message + "\n"
  })
  ;(rep.issues || []).forEach(i => {
    t += "T2   " + i.path + "  " + i.feature + " — " + i.reason + "\n"
  })
  ;(rep.warnings || []).forEach(w => {
    t += "warn " + w.path + "  " + w.feature + " — " + w.reason + "\n"
  })
  return t
}

function showReport(txt) {
  document.getElementById("report").textContent = txt
}

function renderCurrent() {
  const spec = specEditor.getSpec()
  if (!spec) {
    showReport("JSON parse error — see editor markers")
    return
  }
  const chartEl = document.getElementById("chart")
  chartEl.innerHTML = ""
  chart = dc
    .vegaChart(chartEl)
    .con(con)
    .spec(spec)
    .clientRenderer((root, spec2, rep) => {
      // path B: real client-side preview via vega-embed (vega + VL both).
      // `root` is the chart's d3 selection — .node() gives the DOM element.
      const el = root.node()
      const div = document.createElement("div")
      div.className = "vega-chart-compat"
      div.innerHTML = "<b>Client render (vega-embed)</b> — bypassed server: " +
        ((rep && rep.issues) || [])
          .map(i => i.feature)
          .join(", ")
      el.appendChild(div)
      vegaEmbed
        .default(el, spec2, { actions: false, renderer: "canvas" })
        .catch(err => {
          const pre = document.createElement("pre")
          pre.className = "vega-chart-compat"
          pre.textContent = "vega-embed failed: " + err.message
          el.appendChild(pre)
        })
    })
  chart
    .renderAsync()
    .then(() => {
      showReport(reportText(currentExample || { title: "custom" }, chart.compatReport() || {}))
    })
    .catch(err => {
      showReport("render error: " + (err && err.message ? err.message : err))
    })
}

function loadCustomLive() {
  // Working dialect spec against the live r_rgb_flat raster table —
  // sql-backed data with LITERAL domains (the Immerse convention).
  const spec = {
    width: 512,
    height: 384,
    data: [
      {
        name: "pix",
        sql: "SELECT x, y, band_1 AS c FROM r_rgb_flat"
      }
    ],
    scales: [
      {
        name: "x",
        type: "linear",
        domain: [-83.226, -83.222],
        range: "width"
      },
      {
        name: "y",
        type: "linear",
        domain: [39.8168, 39.819],
        range: "height"
      },
      {
        name: "col",
        type: "quantize",
        domain: [0, 255],
        range: ["#1a1a2e", "#e94560"]
      }
    ],
    projections: [],
    marks: [
      {
        type: "points",
        from: { data: "pix" },
        properties: {
          x: { scale: "x", field: "x" },
          y: { scale: "y", field: "y" },
          fillColor: { scale: "col", field: "c" },
          size: 8
        }
      }
    ]
  }
  specEditor.setSpec(spec)
  document.getElementById("status").textContent =
    "Live dialect spec vs r_rgb_flat (40k raster rows on the GPU test server) — hit Render"
}

function loadVlLive() {
  // VL spec on sql-backed data: the chart auto-fires MIN/MAX queries to
  // resolve the literal domains before rendering (domainQueries helper).
  const spec = {
    $schema: "https://vega.github.io/schema/vega-lite/v5.json",
    mark: "point",
    data: { sql: "SELECT x, y, band_3 AS c FROM r_rgb_flat" },
    encoding: {
      x: { field: "x", type: "quantitative" },
      y: { field: "y", type: "quantitative" },
      color: { field: "c", type: "quantitative" }
    }
  }
  specEditor.setSpec(spec)
  document.getElementById("status").textContent =
    "VL spec on sql data — Render triggers auto MIN/MAX domain resolution, then server render"
}

window.addEventListener("DOMContentLoaded", () => {
  specEditor = dc.createSpecEditor(document.getElementById("editor"), {
    catalog,
    onValidation: v => {
      showReport(reportText(currentExample || { title: "edit" }, v))
    },
    onFields: missing => {
      const btn = document.getElementById("renderBtn")
      const prompt = document.getElementById("prompt")
      if (missing && missing.length) {
        btn.disabled = true
        const names = [...new Set(missing.map(m => m.field))]
        const tables = [...new Set(missing.map(m => m.table))]
        prompt.textContent =
          `${missing.length} field reference(s) not in ` +
          `${tables.join(", ")}: ${names.join(", ")} — ` +
          `fix them (or pick a different column) before rendering.`
      } else {
        btn.disabled = false
        prompt.textContent = ""
      }
    }
  })
  window.__specEditor = specEditor
  window.__monaco = dc.monaco
  renderGallery()
  document.getElementById("renderBtn").onclick = renderCurrent
  document.getElementById("liveBtn").onclick = loadCustomLive
  document.getElementById("vlBtn").onclick = loadVlLive
})
