// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

/**
 * vegaChart — experimental spec-driven chart (feature-flagged).
 *
 * Renders a user-supplied spec via the dual-path router:
 *   - heavydb-dialect spec  → server render_vega (GPU) → PNG <img>
 *   - Vega-Lite spec        → compileVegaLite → server path when the spec
 *                             is inside the compilable subset
 *   - full Vega / out-of-subset → client renderer hook (see .clientRenderer)
 *
 * Enable with dc.enableVegaChart(true) before constructing; otherwise the
 * factory throws. Specs are validated with vega-compat checkSpec/compile —
 * a spec heavydb can't render routes to the client path or surfaces a
 * compat report on the root element when no client renderer is set.
 *
 * Minimal usage:
 *   dc.enableVegaChart(true)
 *   const chart = dc.vegaChart("#el", group)
 *     .con(connector)
 *     .spec(vlSpec)
 *     .width(640).height(480)
 *   chart.renderAsync()
 */

import d3 from "d3"
import baseMixin from "../mixins/base-mixin"
import asyncMixin from "../mixins/async-mixin"
import { isVegaChartEnabled } from "../constants/feature-flags"
import { checkSpec } from "../vega-compat/capability"
import {
  compileVegaLite,
  domainQueries,
  fillDomains
} from "../vega-compat/vl-compile"

export default function vegaChart(parent, chartGroup) {
  if (!isVegaChartEnabled()) {
    throw new Error(
      "vegaChart is experimental — call dc.enableVegaChart(true) before constructing"
    )
  }

  const _chart = asyncMixin(baseMixin({}))
  _chart._mandatoryAttributes([])
  let _spec = null
  let _con = null
  let _clientRenderer = null
  let _domains = {}
  let _table = null
  let _compatReport = null
  let _lastSpecJson = null

  _chart.con = function(_) {
    if (!arguments.length) {
      return _con
    }
    _con = _
    return _chart
  }

  /**
   * The chart spec: heavydb-dialect object, Vega spec, or Vega-Lite spec
   * (object or JSON string — strings are parsed once at set time).
   */
  _chart.spec = function(_) {
    if (!arguments.length) {
      return _spec
    }
    _spec = typeof _ === "string" ? JSON.parse(_) : _
    _compatReport = null
    return _chart
  }

  /**
   * Literal scale domains to feed the compiler, e.g. {x_scale: [0, 100]}.
   * Domains left unresolved are auto-computed via MIN/MAX SQL when the
   * connector is set (see domainQueries in vega-compat).
   */
  _chart.domains = function(_) {
    if (!arguments.length) {
      return _domains
    }
    _domains = _ || {}
    return _chart
  }

  /** Default source table when the spec doesn't name one. */
  _chart.table = function(_) {
    if (!arguments.length) {
      return _table
    }
    _table = _
    return _chart
  }

  /**
   * Client-render hook for specs outside the server subset:
   *   fn(rootSelection, originalSpec, compatReport)
   * When unset, out-of-subset specs render a compat report into the root
   * element listing the features heavydb can't render.
   */
  _chart.clientRenderer = function(_) {
    if (!arguments.length) {
      return _clientRenderer
    }
    _clientRenderer = _
    return _chart
  }

  /** The compat report from the most recent render attempt. */
  _chart.compatReport = function() {
    return _compatReport
  }

  /**
   * The spec JSON actually sent to render_vega on the last successful
   * render call (compiled + domain-filled for vega-lite specs). Null
   * when the last render took the client-side path.
   */
  _chart.lastRenderedSpec = function() {
    return _lastSpecJson
  }

  function specDimension(getter, fallback) {
    try {
      const v = getter()
      return v > 0 ? v : fallback
    } catch (e) {
      return fallback
    }
  }

  function vegaSpecForRender() {
    const report = checkSpec(_spec)
    _compatReport = report

    if (report.dialect === "heavydb" && report.serverCompatible) {
      return Promise.resolve(JSON.stringify(_spec))
    }

    if (report.dialect === "vega-lite") {
      const compiled = compileVegaLite(_spec, {
        width: specDimension(() => _chart.width(), _spec.width || 640),
        height: specDimension(() => _chart.height(), _spec.height || 480),
        domains: _domains,
        table: _table
      })
      // Merge: keep dialect/summary from checkSpec, issues/warnings/notes
      // from the compile attempt.
      _compatReport = Object.assign(report, compiled.report)
      if (!compiled.vega) {
        return Promise.resolve(null)
      }
      const queries = domainQueries(compiled)
      if (!queries.length || !_con || !_con.queryAsync) {
        return Promise.resolve(JSON.stringify(compiled.vega))
      }
      // Resolve literal domains via MIN/MAX SQL, then splice them in.
      return Promise.all(
        queries.map(q =>
          _con.queryAsync(q.sql).then(rows => {
            if (q.nominal) {
              const list = (rows || []).map(r => r.v)
              return { name: q.scaleName, domain: list }
            }
            const row = rows && (rows[0] || (rows.results && rows.results[0]))
            return {
              name: q.scaleName,
              domain: row && row.lo !== null && row.lo !== undefined
                ? [row.lo, row.hi]
                : null
            }
          })
        )
      ).then(resolved => {
        const resolvedMap = {}
        for (const r of resolved) {
          if (r.domain) {
            resolvedMap[r.name] = r.domain
          }
        }
        return JSON.stringify(fillDomains(compiled.vega, resolvedMap))
      })
    }

    // Full Vega or non-compatible spec → client path.
    return Promise.resolve(null)
  }

  _chart.setDataAsync((group, callback) => {
    if (!_spec) {
      callback(new Error("vegaChart: no spec — call .spec()"))
      return
    }
    vegaSpecForRender()
      .then(specJson => {
        if (specJson === null) {
          // client-side path
          callback(null, {
            clientOnly: true,
            spec: _spec,
            report: _compatReport
          })
          return
        }
        _lastSpecJson = specJson
        if (!_con || !_con.renderVegaAsync) {
          callback(
            new Error(
              "vegaChart: .con() requires a connector with renderVegaAsync"
            )
          )
          return
        }
        _con
          .renderVegaAsync(_chart.__dcFlag__, specJson, {})
          .then(result =>
            callback(null, {
              image: result && result.image,
              nonce: result && result.nonce
            })
          )
          .catch(error => callback(error))
      })
      .catch(error => callback(error))
  })

  function renderCompatNotice(root) {
    const report = _compatReport || { issues: [] }
    root.selectAll("*").remove()
    const box = root
      .append("div")
      .attr("class", "vega-chart-compat")
      .style("padding", "8px")
      .style("font-family", "monospace")
      .style("font-size", "12px")
      .style("color", "#666")
    box
      .append("div")
      .style("font-weight", "bold")
      .text(
        `Spec uses ${report.issues.length} feature(s) heavydb can't render server-side:`
      )
    for (const issue of report.issues.slice(0, 10)) {
      box
        .append("div")
        .text(`• ${issue.path}: ${issue.feature} — ${issue.reason}`)
    }
  }

  _chart._doRender = function(data) {
    const root = _chart.root()
    if (!root) {
      return _chart
    }

    if (data && data.clientOnly) {
      if (_clientRenderer) {
        _clientRenderer(root, data.spec, data.report)
      } else {
        renderCompatNotice(root)
      }
      return _chart
    }

    if (data && data.image) {
      root.selectAll("*").remove()
      root
        .append("img")
        .attr("class", "vega-chart-image")
        .attr("src", `data:image/png;base64,${data.image}`)
        .attr(
          "width",
          specDimension(() => _chart.width(), _spec.width || 640)
        )
        .attr(
          "height",
          specDimension(() => _chart.height(), _spec.height || 480)
        )
    }
    return _chart
  }

  _chart._doRedraw = _chart._doRender

  const anchored = _chart.anchor(parent, chartGroup)
  return anchored
}
