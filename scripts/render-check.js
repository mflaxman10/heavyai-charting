#!/usr/bin/env node
/* eslint-disable no-console */
// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

/**
 * Live render-check: renders every gallery example (server-dialect specs and
 * compiled vega-lite specs) through the thrift bridge against the real
 * heavydb test server and verifies each one actually renders.
 *
 * This is an on-demand gate, not a unit test — it requires the demo infra
 * up (see AGENTS.md "Demo infra"): ssh forward to maraathi:16310, the
 * pr1128-srv container, and the /tmp/vega_bridge.py bridge on :8799.
 *
 * Usage:
 *   npm run render-check                 # all specs, summary + exit code
 *   node scripts/render-check.js --only choropleth,symbol-heatmap
 *   node scripts/render-check.js --save /tmp/renders
 *   node scripts/render-check.js --strict       # warnings count as failures
 *   BRIDGE=http://localhost:8799 node scripts/render-check.js
 *
 * Exit codes: 0 = every spec rendered real content, 1 = failures,
 *             2 = infra down (invalid run — nothing was actually tested).
 *
 * Semantics that matter (all live-verified, see AGENTS.md):
 *   - A parse error kills the thrift session; the bridge reconnects, but a
 *     bad spec can also SIGSEGV the whole server (container Exited 11).
 *     After every failure we re-check liveness so a crash is reported as
 *     SERVER-CRASH, not misattributed to the next specs.
 *   - If the server is dead, remaining specs are reported as BLOCKED —
 *     an empty/crashed run is INVALID, never "N-1 pass".
 *   - Compiled VL specs need literal domains; they are resolved through
 *     domainQueries (MIN/MAX for quantitative, DISTINCT for nominal) the
 *     same way vegaChart.renderAsync does.
 *   - "Returned a PNG" is not enough: specs have rendered transparent or
 *     solid-fill images while reporting success (silently-ignored mark
 *     props, off-canvas coords). Each PNG is decoded and audited for
 *     drawn-pixel coverage and color diversity — the two metrics that
 *     caught those failures. FAIL = zero drawn pixels or a single color
 *     over >=10% of the canvas; WARN = single-color or <0.5% coverage
 *     (plausibly legit sparse/monochrome output; --strict makes it FAIL).
 */

const http = require("http")
const fs = require("fs")
const path = require("path")
const zlib = require("zlib")
const inflate = require("util").promisify(zlib.inflate)

process.env.BABEL_ENV = "test"
require("@babel/register")

const {
  vegaChartExamples
} = require("../src/vega-compat/examples/index.js")
const {
  compileVegaLite,
  domainQueries,
  fillDomains
} = require("../src/vega-compat/vl-compile.js")

// 127.0.0.1 not "localhost" — the bridge binds IPv4 only, and node may
// resolve localhost → ::1 and get ECONNREFUSED on an otherwise-live bridge.
const BRIDGE = (process.env.BRIDGE || "http://127.0.0.1:8799").replace(/\/$/, "")
const RENDER_TIMEOUT_MS = 300000 // loaded maraathi can take minutes
const QUERY_TIMEOUT_MS = 60000

const args = process.argv.slice(2)
const flag = name => {
  const i = args.indexOf(name)
  return i === -1 ? null : args[i + 1]
}
const only = flag("--only") ? flag("--only").split(",") : null
const saveDir = flag("--save")
const strict = args.includes("--strict")

const post = (urlPath, body, timeout) =>
  new Promise((res, rej) => {
    const url = new URL(BRIDGE + urlPath)
    const req = http.request(
      {
        host: url.hostname,
        port: url.port,
        path: url.pathname,
        method: "POST",
        timeout,
        headers: { "Content-Type": "application/json" }
      },
      r => {
        let d = ""
        r.on("data", c => { d += c })
        r.on("end", () => {
          try {
            res(JSON.parse(d || "{}"))
          } catch (e) {
            rej(new Error("bad bridge response: " + d.slice(0, 100)))
          }
        })
      }
    )
    req.on("timeout", () => req.destroy(new Error("timeout " + urlPath)))
    req.on("error", rej)
    req.end(JSON.stringify(body))
  })

const query = sql => post("/query", { sql }, QUERY_TIMEOUT_MS)
const render = spec =>
  post("/render", { vega: JSON.stringify(spec) }, RENDER_TIMEOUT_MS)

const LIVE_TABLES = ["r_rgb_flat", "r_dem", "r_rgb", "heavyai_countries"]

/** true = server answering queries (catalog + data). */
async function serverAlive() {
  try {
    const r = await query("SELECT COUNT(*) AS n FROM r_rgb_flat")
    return Boolean(r && r[0] && r[0].n > 0)
  } catch (e) {
    return false
  }
}

/** Resolve a VL example to the filled dialect spec, or null. */
async function compiledSpec(example, notes) {
  const compiled = compileVegaLite(example.spec, {})
  if (!compiled.vega) {
    notes.push("compile produced no vega: " +
      JSON.stringify((compiled.report && compiled.report.issues) || []).slice(0, 150))
    return null
  }
  const vals = {}
  for (const q of domainQueries(compiled)) {
    const rows = await query(q.sql)
    if (rows.error) {
      notes.push("domain query failed: " + String(rows.error).slice(0, 120))
      return null
    }
    vals[q.scaleName || q.scale] = q.nominal
      ? rows.map(r => r.v)
      : [rows[0].lo, rows[0].hi]
  }
  return fillDomains(compiled.vega, vals)
}

function savePng(id, image) {
  const b64 = image.startsWith("data:") ? image.split(",")[1] : image
  return fs.promises.writeFile(
    path.join(saveDir, id + ".png"),
    Buffer.from(b64, "base64")
  )
}

// --- minimal PNG decoder (no deps): enough to audit render output ---
// render_vega PNGs are 8-bit RGBA non-interlaced; RGB decodes too. Anything
// else returns {unsupported} — the render still counts, metrics are skipped.
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

const paeth = (a, b, c) => {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
}

async function decodePng(buf) {
  if (buf.length < 8 || !buf.subarray(0, 8).equals(PNG_SIG)) {
    throw new Error("not a png")
  }
  let pos = 8
  let ihdr = null
  const idat = []
  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos)
    const type = buf.toString("ascii", pos + 4, pos + 8)
    const data = buf.subarray(pos + 8, pos + 8 + len)
    if (type === "IHDR") {
      ihdr = data
    } else if (type === "IDAT") {
      idat.push(data)
    } else if (type === "IEND") {
      break
    }
    pos += 12 + len
  }
  if (!ihdr || !idat.length) {
    throw new Error("truncated png")
  }
  const width = ihdr.readUInt32BE(0)
  const height = ihdr.readUInt32BE(4)
  const bpp = ihdr[9] === 6 ? 4 : ihdr[9] === 2 ? 3 : 0
  if (ihdr[8] !== 8 || !bpp || ihdr[12] !== 0) {
    return {
      unsupported: `bitDepth=${ihdr[8]} colorType=${ihdr[9]} interlace=${ihdr[12]}`
    }
  }
  const raw = await inflate(Buffer.concat(idat))
  const stride = width * bpp
  const out = Buffer.alloc(height * stride)
  let prev = Buffer.alloc(stride)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
    const dst = out.subarray(y * stride, (y + 1) * stride)
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? dst[x - bpp] : 0
      const b = prev[x]
      const c = x >= bpp ? prev[x - bpp] : 0
      let v = line[x]
      if (filter === 1) {
        v += a
      } else if (filter === 2) {
        v += b
      } else if (filter === 3) {
        v += (a + b) >> 1
      } else if (filter === 4) {
        v += paeth(a, b, c)
      }
      dst[x] = v & 0xff
    }
    prev = dst
  }
  return { width, height, bpp, data: out }
}

/** drawn-pixel count, canvas coverage, and distinct colors among alpha>0 px. */
async function pngMetrics(image) {
  const b64 = image.startsWith("data:") ? image.split(",")[1] : image
  const png = await decodePng(Buffer.from(b64, "base64"))
  if (png.unsupported) {
    return png
  }
  const { width, height, bpp, data } = png
  let drawn = 0
  const colors = new Set()
  for (let i = 0; i < width * height; i++) {
    const off = i * bpp
    if (bpp === 3 || data[off + 3] > 0) {
      drawn++
      if (colors.size < 200000) {
        colors.add(
          bpp === 4 ? data.readUInt32BE(off) : (data.readUIntBE(off, 3) << 8) | 0xff
        )
      }
    }
  }
  return {
    drawn,
    total: width * height,
    coverage: drawn / (width * height),
    colors: colors.size
  }
}

/** "rendered" vs "rendered something real" — see header notes. */
function contentVerdict(m) {
  if (m.drawn === 0) {
    return { status: "fail", note: "zero-draw (no visible pixels)" }
  }
  const cov = `${(m.coverage * 100).toFixed(1)}% cov`
  if (m.colors === 1) {
    return m.coverage >= 0.1
      ? { status: "fail", note: `solid-fill (1 color, ${cov})` }
      : { status: "warn", note: `1 color, ${cov}` }
  }
  if (m.coverage < 0.005) {
    return { status: "warn", note: `sparse (${(m.coverage * 100).toFixed(2)}% cov)` }
  }
  return { status: "ok", note: `${cov}, ${m.colors} colors` }
}

const main = async () => {
  console.log(`render-check → ${BRIDGE}`)

  // --- preflight: an infra failure voids the whole run ---
  try {
    await query("SELECT 1")
  } catch (e) {
    console.log(
      `INVALID RUN: bridge unreachable at ${BRIDGE} (${e.message}).\n` +
        "Bring up: ssh forward → localhost:16310, vega_bridge.py on :8799 " +
        "(see AGENTS.md)."
    )
    process.exitCode = 2
    return
  }
  if (!(await serverAlive())) {
    console.log(
      "INVALID RUN: bridge answers but heavydb doesn't (r_rgb_flat " +
        "unreadable). Check ssh forward + docker restart pr1128-srv."
    )
    process.exitCode = 2
    return
  }
  const missing = []
  for (const t of LIVE_TABLES) {
    const r = await query(`SELECT COUNT(*) AS n FROM ${t}`)
    if (r.error || !r[0]) {
      missing.push(t)
    }
  }
  if (missing.length) {
    console.log(
      `INVALID RUN: demo tables missing on server: ${missing.join(", ")}. ` +
        "The render results would be vacuous — fix data first."
    )
    process.exitCode = 2
    return
  }
  console.log("preflight OK — bridge, server, demo tables live\n")

  if (saveDir) {
    await fs.promises.mkdir(saveDir, { recursive: true })
  }

  let pass = 0
  let fail = 0
  let warns = 0
  let blocked = 0
  const examples = []
  for (const e of vegaChartExamples({ lane: "server" })) {
    examples.push({ id: e.id, lane: "server", getSpec: async () => e.spec })
  }
  for (const e of vegaChartExamples({ lane: "compiled" })) {
    examples.push({
      id: e.id,
      lane: "compiled",
      getSpec: n => compiledSpec(e, n)
    })
  }

  let dead = false
  for (const ex of examples) {
    if (only && !only.includes(ex.id)) {
      continue
    }
    if (dead) {
      console.log(`${ex.id.padEnd(24)} BLOCKED (server down)`)
      blocked++
      continue
    }
    const notes = []
    try {
      const spec = await ex.getSpec(notes)
      if (!spec) {
        console.log(`${ex.id.padEnd(24)} FAIL  ${notes[0] || "no spec"}`)
        fail++
        continue
      }
      const r = await render(spec)
      if (r.image && r.image.length > 100) {
        if (saveDir) {
          await savePng(ex.id, r.image)
        }
        const m = await pngMetrics(r.image)
        if (m.unsupported) {
          console.log(
            `${ex.id.padEnd(24)} OK   (metrics skipped: ${m.unsupported})`
          )
          pass++
          continue
        }
        const v = contentVerdict(m)
        const label = `${m.drawn}px ${v.note}`
        if (v.status === "fail" || (strict && v.status === "warn")) {
          console.log(`${ex.id.padEnd(24)} FAIL  ${label}`)
          fail++
        } else if (v.status === "warn") {
          console.log(`${ex.id.padEnd(24)} WARN  ${label}`)
          warns++
          pass++
        } else {
          console.log(`${ex.id.padEnd(24)} OK    ${label}`)
          pass++
        }
      } else {
        const msg = r.error ? String(r.error) : JSON.stringify(r).slice(0, 120)
        // was it a spec error or did the server die on us?
        const alive = await serverAlive()
        if (!alive) {
          dead = true
          console.log(
            `${ex.id.padEnd(24)} SERVER-CRASH (render killed heavydb — ` +
              "docker restart pr1128-srv, then re-run)"
          )
          fail++
        } else {
          console.log(`${ex.id.padEnd(24)} FAIL  ${msg.slice(0, 140)}`)
          fail++
        }
      }
    } catch (err) {
      // transport error — could be session kill or server death
      const alive = await serverAlive()
      if (!alive) {
        dead = true
        console.log(
          `${ex.id.padEnd(24)} SERVER-CRASH (${err.message.slice(0, 60)} — ` +
            "docker restart pr1128-srv)"
        )
      } else {
        console.log(`${ex.id.padEnd(24)} ERROR ${err.message.slice(0, 120)}`)
      }
      fail++
    }
  }

  console.log(
    `\n${pass} rendered, ${fail} failed` +
      (warns ? `, ${warns} with warnings` : "") +
      (blocked ? `, ${blocked} blocked by server death` : "")
  )
  process.exitCode = fail ? 1 : 0
}

main()
