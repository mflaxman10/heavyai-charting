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
 *   BRIDGE=http://localhost:8799 node scripts/render-check.js
 *
 * Exit codes: 0 = every spec rendered, 1 = render failures,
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
 */

const http = require("http")
const fs = require("fs")
const path = require("path")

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
        console.log(`${ex.id.padEnd(24)} OK`)
        pass++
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
      (blocked ? `, ${blocked} blocked by server death` : "")
  )
  process.exitCode = fail ? 1 : 0
}

main()
