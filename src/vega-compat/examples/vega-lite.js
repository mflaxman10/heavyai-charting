// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

/**
 * Lane 2 — Vega-Lite examples that compile to the server path.
 * Every spec must produce a compilable vega via compileVegaLite; the
 * conformance spec enforces it. `requiresTable` names the source table.
 *
 * All examples target the live demo schema (r_rgb_flat x/y/band_1..3,
 * heavyai_us_states) so they compile and render against the real server.
 */

export const scatter = {
  id: "vl-scatter",
  lane: "compiled",
  category: "scatter",
  title: "VL scatter (compiled)",
  description:
    "The simplest compiled spec — point mark, x/y quantitative encodings, source-table domains.",
  requiresTable: "r_rgb_flat (x, y)",
  spec: {
    $schema: "https://vega.github.io/schema/vega-lite/v5.json",
    mark: "point",
    data: { source: "r_rgb_flat" },
    encoding: {
      x: { field: "x", type: "quantitative" },
      y: { field: "y", type: "quantitative" }
    }
  }
}

export const coloredScatter = {
  id: "vl-colored-scatter",
  lane: "compiled",
  category: "scatter",
  title: "Color + size encodings",
  description:
    "Band color → quantize scale, band size → quantize. Watch the generated dialect spec alongside the VL source.",
  requiresTable: "r_rgb_flat (x, y, band_1, band_2)",
  spec: {
    $schema: "https://vega.github.io/schema/vega-lite/v5.json",
    mark: "point",
    data: { source: "r_rgb_flat" },
    encoding: {
      x: { field: "x", type: "quantitative" },
      y: { field: "y", type: "quantitative" },
      color: { field: "band_1", type: "quantitative" },
      size: { field: "band_2", type: "quantitative" }
    }
  }
}

export const geoSymbolMap = {
  id: "vl-geo-symbol-map",
  lane: "compiled",
  category: "geo",
  title: "Symbol map",
  description:
    "Longitude/latitude channels → lonLat format + mercator. Square marks over the raster pixel extent.",
  requiresTable: "r_rgb_flat (x, y, band_1)",
  spec: {
    $schema: "https://vega.github.io/schema/vega-lite/v5.json",
    mark: "square",
    projection: { type: "mercator" },
    data: { source: "r_rgb_flat" },
    encoding: {
      longitude: { field: "x" },
      latitude: { field: "y" },
      size: { field: "band_1", type: "quantitative" },
      color: { field: "band_1", type: "quantitative" }
    }
  }
}

export const filteredAggregate = {
  id: "vl-filtered-aggregate",
  lane: "compiled",
  category: "transforms",
  title: "Filter + aggregate pushdown",
  description:
    "VL transforms become SQL — filter → WHERE, aggregate → GROUP BY. Open the compiled spec to see the generated query.",
  requiresTable: "r_rgb_flat (band_1, band_2, band_3)",
  spec: {
    $schema: "https://vega.github.io/schema/vega-lite/v5.json",
    mark: "point",
    data: { source: "r_rgb_flat" },
    transform: [
      { filter: { field: "band_1", gt: 100 } },
      {
        aggregate: [
          { op: "mean", field: "band_2", as: "avg_band" },
          { op: "count", as: "n" }
        ],
        groupby: ["band_3"]
      }
    ],
    encoding: {
      x: { field: "band_3", type: "quantitative" },
      y: { field: "avg_band", type: "quantitative" },
      size: { field: "n", type: "quantitative" }
    }
  }
}

export const sampleLimit = {
  id: "vl-sample",
  lane: "compiled",
  category: "transforms",
  title: "sample → LIMIT",
  description:
    "The sample transform pushes a LIMIT into the generated query — a quick look at a big table without fetching it all.",
  requiresTable: "r_rgb_flat (x, y, band_1)",
  spec: {
    $schema: "https://vega.github.io/schema/vega-lite/v5.json",
    mark: "point",
    data: { source: "r_rgb_flat" },
    transform: [{ sample: 2000 }],
    encoding: {
      x: { field: "x", type: "quantitative" },
      y: { field: "y", type: "quantitative" },
      color: { field: "band_1", type: "quantitative" }
    }
  }
}

export const countryScatter = {
  id: "vl-country-scatter",
  lane: "compiled",
  category: "point clouds",
  title: "Country GDP vs population",
  description:
    "Point marks over heavyai_countries — population vs GDP, colored by population.",
  requiresTable: "heavyai_countries (POP_EST, GDP_MD)",
  spec: {
    $schema: "https://vega.github.io/schema/vega-lite/v5.json",
    mark: "point",
    // Explicit columns — `SELECT *` would pull `geom` into the vertex
    // buffer and the server rejects the layout.
    data: { sql: "SELECT POP_EST, GDP_MD FROM heavyai_countries" },
    encoding: {
      x: { field: "POP_EST", type: "quantitative" },
      y: { field: "GDP_MD", type: "quantitative" },
      color: { field: "POP_EST", type: "quantitative" }
    }
  }
}

export const geoChoroplethVl = {
  id: "vl-choropleth",
  lane: "compiled",
  category: "geo",
  title: "VL choropleth",
  description:
    "geoshape mark → polys + mercator + polys format. Nominal name → ordinal color per state.",
  requiresTable: "heavyai_us_states (polygon geometry, name)",
  spec: {
    $schema: "https://vega.github.io/schema/vega-lite/v5.json",
    mark: "geoshape",
    projection: { type: "mercator" },
    data: { source: "heavyai_us_states" },
    encoding: {
      color: { field: "name", type: "nominal" }
    }
  }
}

export const VL_EXAMPLES = [
  scatter,
  coloredScatter,
  geoSymbolMap,
  filteredAggregate,
  sampleLimit,
  countryScatter,
  geoChoroplethVl
]
