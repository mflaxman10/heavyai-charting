// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

/**
 * vegaChart demo — spec-driven chart behind dc.enableVegaChart.
 * Talks to a tiny local bridge (/query, /render) that proxies to a live
 * heavydb test server; the bridge returns {image: <b64 png>} so the chart
 * exercises its real renderVegaAsync path.
 */

import * as dc from "../src/index.js"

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

let chart = null
let currentExample = null

function el(tag, cls, text) {
  const n = document.createElement(tag)
  if (cls) {n.className = cls}
  if (text !== undefined) {n.textContent = text}
  return n
}

function renderGallery() {
  const gallery = document.getElementById("gallery")
  gallery.innerHTML = ""
  dc.exampleLanes().forEach(lane => {
    const lh = el("div", "lane-head")
    lh.appendChild(el("span", "lane-label", lane.label))
    lh.appendChild(el("span", "lane-count", lane.count + " examples"))
    gallery.appendChild(lh)
    gallery.appendChild(el("div", "lane-blurb", lane.blurb))
    dc.exampleCategories(lane.id).forEach(cat => {
      gallery.appendChild(el("div", "cat-head", cat))
      dc.vegaChartExamples({ lane: lane.id, category: cat }).forEach(e => {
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
        gallery.appendChild(card)
      })
    })
  })
}

function loadExample(e) {
  currentExample = e
  document.getElementById("spec").value = JSON.stringify(e.spec, null, 2)
  document.getElementById("status").textContent =
    e.title + " — lane: " + e.lane + (e.requiresTable ? " · " + e.requiresTable : "")
  document.getElementById("report").textContent = ""
  document.getElementById("chart").innerHTML = ""
  // live-check it immediately so the badge shows before render
  const rep = dc.checkSpec(e.spec)
  showReport(reportText(e, rep))
}

function reportText(e, rep) {
  let t =
    "[" + (rep.dialect || "?") + "] serverCompatible=" + rep.serverCompatible + "\n"
  ;(rep.issues || []).forEach(i => {
    t += "ERR  " + i.path + "  " + i.feature + " — " + i.reason + "\n"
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
  let spec
  try {
    spec = JSON.parse(document.getElementById("spec").value)
  } catch (err) {
    showReport("JSON parse error: " + err.message)
    return
  }
  const el = document.getElementById("chart")
  el.innerHTML = ""
  chart = dc
    .vegaChart(el)
    .con(con)
    .spec(spec)
    .clientRenderer((root, spec2, rep) => {
      const div = document.createElement("div")
      div.className = "vega-chart-compat"
      div.innerHTML =
        "<b>Client-render path</b> (no vega runtime bundled in this demo — " +
        "compat report shown):<br>" +
        (rep && rep.issues || [])
          .map(i => "• " + i.path + " " + i.feature + " — " + i.reason)
          .join("<br>")
      el.appendChild(div)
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
  document.getElementById("spec").value = JSON.stringify(spec, null, 2)
  document.getElementById("status").textContent =
    "Live dialect spec vs r_rgb_flat (40k raster rows on the GPU test server) — hit Render"
  showReport(reportText({ title: "live" }, dc.checkSpec(spec)))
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
  document.getElementById("spec").value = JSON.stringify(spec, null, 2)
  document.getElementById("status").textContent =
    "VL spec on sql data — Render triggers auto MIN/MAX domain resolution, then server render"
  showReport(reportText({ title: "vl-live" }, dc.checkSpec(spec)))
}

window.addEventListener("DOMContentLoaded", () => {
  renderGallery()
  document.getElementById("renderBtn").onclick = renderCurrent
  document.getElementById("liveBtn").onclick = loadCustomLive
  document.getElementById("vlBtn").onclick = loadVlLive
})
