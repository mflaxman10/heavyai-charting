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

// ---------------------------------------------------------------------------
// Basemap underlay (Immerse-style picker). The server renders marks with a
// transparent background, so a slippy-map tile layer can sit under the PNG.
// Keyless tile providers only.
const BASEMAPS = {
  none: null,
  satellite: {
    label: "Satellite",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    maxZ: 18,
    attr: "Esri, Maxar, Earthstar Geographics"
  },
  streets: {
    label: "Streets",
    url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    maxZ: 19,
    attr: "© OpenStreetMap contributors"
  },
  // CARTO's free raster tiles went key-required (burns "API KEY REQUIRED"
  // into every tile); Esri's canvas basemaps are the keyless equivalent.
  // Coverage tops out ~z15 — past that the server returns "Map data not
  // yet available" placeholder tiles, so maxZ must stay low.
  light: {
    label: "Light",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}",
    maxZ: 15,
    attr: "Esri, HERE, Garmin, © OpenStreetMap contributors"
  },
  dark: {
    label: "Dark",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}",
    maxZ: 15,
    attr: "Esri, HERE, Garmin, © OpenStreetMap contributors"
  }
}
let basemapChoice = "none"

const MERC_R = 6378137
const MERC_C = 2 * Math.PI * MERC_R
const DEG = 180 / Math.PI
const mercToLon = m => (m / MERC_R) * DEG
const mercToLat = m => (2 * Math.atan(Math.exp(m / MERC_R)) - Math.PI / 2) * DEG

/**
 * Geo extent of the rendered canvas, {lonMin,latMin,lonMax,latMax} degrees,
 * or null for non-geo specs. Conventions verified on the live server:
 *  - projections[].bounds are lon/lat DEGREES
 *  - x/y scale domains are either lon/lat degrees or conv_4326_900913
 *    METERS — told apart by magnitude.
 * Assumes the plot area is the full canvas (no axes/margins), which is the
 * convention every gallery spec follows.
 */
function specGeoExtent(spec) {
  if (!spec) {return null}
  const p = (spec.projections || []).find(p => p.bounds && p.bounds.x)
  if (p) {
    return {
      lonMin: p.bounds.x[0], lonMax: p.bounds.x[1],
      latMin: p.bounds.y[0], latMax: p.bounds.y[1]
    }
  }
  const scales = spec.scales || []
  const sx = scales.find(s => s.name === "x") || scales.find(s => s.range === "width")
  const sy = scales.find(s => s.name === "y") || scales.find(s => s.range === "height")
  if (!sx || !sy || !Array.isArray(sx.domain) || !Array.isArray(sy.domain)) {
    return null
  }
  let [x0, x1] = sx.domain
  let [y0, y1] = sy.domain
  if (Math.max(Math.abs(x0), Math.abs(x1), Math.abs(y0), Math.abs(y1)) > 400) {
    [x0, x1] = [mercToLon(x0), mercToLon(x1)]
    ;[y0, y1] = [mercToLat(y0), mercToLat(y1)]
  }
  if (!(x1 > x0 && y1 > y0)) {return null}
  return { lonMin: x0, lonMax: x1, latMin: y0, latMax: y1 }
}

/** Basemap canvas sized WxH covering ext, tiles drawn at sub-pixel offsets. */
function buildBasemap(ext, w, h, style) {
  // zoom: tile resolution ≈ canvas resolution
  const spanMx = ((ext.lonMax - ext.lonMin) / 360) * MERC_C
  const z = Math.max(
    0,
    Math.min(style.maxZ, Math.round(Math.log2((MERC_C / 256) / (spanMx / w))))
  )
  const N = 256 * 2 ** z
  const px = lon => ((lon + 180) / 360) * N
  const py = lat => {
    const s = Math.sin((lat * Math.PI) / 180)
    return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * N
  }
  const px0 = px(ext.lonMin)
  const px1 = px(ext.lonMax)
  const py0 = py(ext.latMax) // canvas top = north
  const py1 = py(ext.latMin)
  const tx0 = Math.floor(px0 / 256)
  const tx1 = Math.floor(px1 / 256)
  const ty0 = Math.floor(py0 / 256)
  const ty1 = Math.floor(py1 / 256)
  if ((tx1 - tx0 + 1) * (ty1 - ty0 + 1) > 256) {
    return Promise.resolve(null)
  }
  const sx = w / (px1 - px0)
  const sy = h / (py1 - py0)
  const canvas = document.createElement("canvas")
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext("2d")
  const jobs = []
  for (let tx = tx0; tx <= tx1; tx++) {
    for (let ty = ty0; ty <= ty1; ty++) {
      jobs.push(
        new Promise(res => {
          const img = new Image()
          img.crossOrigin = "anonymous"
          img.onload = () => {
            ctx.drawImage(
              img,
              (tx * 256 - px0) * sx,
              (ty * 256 - py0) * sy,
              256 * sx,
              256 * sy
            )
            res()
          }
          img.onerror = () => res()
          img.src = style.url
            .replace("{z}", z)
            .replace("{x}", tx)
            .replace("{y}", ty)
        })
      )
    }
  }
  return Promise.all(jobs).then(() => canvas)
}

/** Composite basemap under the last server-rendered PNG. */
function applyBasemap() {
  const chartEl = document.getElementById("chart")
  const img = chartEl.querySelector("img.vega-chart-image")
  const style = BASEMAPS[basemapChoice]
  const attr = document.getElementById("basemapAttr")
  if (!img || !style) {
    attr.hidden = true
    return
  }
  const rendered = chart && chart.lastRenderedSpec()
  const ext =
    specGeoExtent(rendered && JSON.parse(rendered)) ||
    (currentExample && currentExample.geoExtent)
  if (!ext) {
    attr.hidden = true
    document.getElementById("prompt").textContent =
      "basemap skipped — spec has no geo extent (needs projections bounds or x/y scale domains)"
    return
  }
  const w = img.width
  const h = img.height
  buildBasemap(ext, w, h, style).then(base => {
    if (!base || !img.isConnected) {return}
    base.className = "basemap-composite"
    base.getContext("2d").drawImage(img, 0, 0, w, h)
    img.replaceWith(base)
    attr.textContent = style.attr
    attr.hidden = false
  })
}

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
      applyBasemap()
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

  // Immerse-style basemap picker: corner button → style flyout. Re-applies
  // to the current render without a round-trip.
  const bmBtn = document.getElementById("basemapBtn")
  const bmMenu = document.getElementById("basemapMenu")
  Object.keys(BASEMAPS).forEach(k => {
    const b = el("button", k === basemapChoice ? "sel" : "", BASEMAPS[k] ? BASEMAPS[k].label : "None")
    b.dataset.bm = k
    b.onclick = () => {
      basemapChoice = k
      bmBtn.textContent = "Basemap: " + (BASEMAPS[k] ? BASEMAPS[k].label : "none")
      bmMenu.querySelectorAll("button").forEach(x =>
        x.classList.toggle("sel", x.dataset.bm === k)
      )
      bmMenu.hidden = true
      // re-render so the composite rebuilds from a clean PNG
      renderCurrent()
    }
    bmMenu.appendChild(b)
  })
  bmBtn.onclick = e => {
    e.stopPropagation()
    bmMenu.hidden = !bmMenu.hidden
  }
  document.addEventListener("click", () => { bmMenu.hidden = true })
})
