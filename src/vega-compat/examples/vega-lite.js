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
      y: { field: "y", type: "quantitative" },
      size: { value: 2 }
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
    "The raster tile as band-colored square symbols — the geo point-map idiom.",
  requiresTable: "r_rgb_flat (x, y, band_1)",
  spec: {
    $schema: "https://vega.github.io/schema/vega-lite/v5.json",
    mark: "square",
    // No projection — transform.projection only affects polys marks;
    // symbol/points need scale-bound x/y over the degree extent.
    data: { source: "r_rgb_flat" },
    encoding: {
      x: { field: "x", type: "quantitative" },
      y: { field: "y", type: "quantitative" },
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
      color: { field: "band_3", type: "quantitative" },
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
    "The classic Gapminder chart — log population vs log GDP per country, colored by population.",
  requiresTable: "heavyai_countries (POP_EST, GDP_MD)",
  spec: {
    $schema: "https://vega.github.io/schema/vega-lite/v5.json",
    mark: "point",
    // Explicit columns — `SELECT *` would pull `geom` into the vertex
    // buffer and the server rejects the layout.
    data: {
      sql:
        "SELECT LOG10(POP_EST) AS lpop, LOG10(GDP_MD) AS lgdp FROM heavyai_countries WHERE GDP_MD > 0 AND POP_EST > 0"
    },
    encoding: {
      x: { field: "lpop", type: "quantitative" },
      y: { field: "lgdp", type: "quantitative" },
      color: { field: "lpop", type: "quantitative" }
    }
  }
}

export const geoChoroplethVl = {
  id: "vl-choropleth",
  lane: "compiled",
  category: "geo",
  title: "VL choropleth",
  description:
    "geoshape mark → polys + mercator + polys format, colored by log population (raw POP_EST puts ~240/241 countries in one bin). heavyai_us_states polys render zero pixels on this build — use countries.",
  requiresTable: "heavyai_countries (POP_EST, geom)",
  spec: {
    $schema: "https://vega.github.io/schema/vega-lite/v5.json",
    mark: "geoshape",
    projection: { type: "mercator" },
    // Explicit columns keep geom out of the mark data; the polys format
    // needs it though — so select geom + the color field only.
    data: {
      sql: "SELECT geom, LOG10(POP_EST + 1) AS pop FROM heavyai_countries"
    },
    encoding: {
      color: { field: "pop", type: "quantitative" }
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
