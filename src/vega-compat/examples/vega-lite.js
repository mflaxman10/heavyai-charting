// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

/**
 * Lane 2 — Vega-Lite examples that compile to the server path.
 * Every spec must produce a compilable vega via compileVegaLite; the
 * conformance spec enforces it. `requiresTable` names the source table.
 */

export const scatter = {
  id: "vl-scatter",
  lane: "compiled",
  category: "scatter",
  title: "VL scatter (compiled)",
  description:
    "The simplest compiled spec — point mark, x/y quantitative encodings, source-table domains.",
  requiresTable: "flights (lon, lat)",
  spec: {
    $schema: "https://vega.github.io/schema/vega-lite/v5.json",
    mark: "point",
    data: { source: "flights" },
    encoding: {
      x: { field: "lon", type: "quantitative" },
      y: { field: "lat", type: "quantitative" }
    }
  }
}

export const coloredScatter = {
  id: "vl-colored-scatter",
  lane: "compiled",
  category: "scatter",
  title: "Color + size encodings",
  description:
    "Nominal color → ordinal scale, quantitative size → quantize. Watch the generated dialect spec alongside the VL source.",
  requiresTable: "flights (lon, lat, carrier, depdelay)",
  spec: {
    $schema: "https://vega.github.io/schema/vega-lite/v5.json",
    mark: "point",
    data: { source: "flights" },
    encoding: {
      x: { field: "lon", type: "quantitative" },
      y: { field: "lat", type: "quantitative" },
      color: { field: "carrier", type: "nominal" },
      size: { field: "depdelay", type: "quantitative" }
    }
  }
}

export const geoSymbolMap = {
  id: "vl-geo-symbol-map",
  lane: "compiled",
  category: "geo",
  title: "Symbol map",
  description:
    "Longitude/latitude channels → lonLat format + mercator. Square marks on a basemap.",
  requiresTable: "cities (lon, lat, population)",
  spec: {
    $schema: "https://vega.github.io/schema/vega-lite/v5.json",
    mark: "square",
    projection: { type: "mercator" },
    data: { source: "cities" },
    encoding: {
      longitude: { field: "lon" },
      latitude: { field: "lat" },
      size: { field: "population", type: "quantitative" },
      color: { field: "population", type: "quantitative" }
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
  requiresTable: "flights (carrier, depdelay)",
  spec: {
    $schema: "https://vega.github.io/schema/vega-lite/v5.json",
    mark: "point",
    data: { source: "flights" },
    transform: [
      { filter: { field: "depdelay", gt: 30 } },
      {
        aggregate: [
          { op: "mean", field: "depdelay", as: "avg_delay" },
          { op: "count", as: "n" }
        ],
        groupby: ["carrier"]
      }
    ],
    encoding: {
      x: { field: "carrier", type: "nominal" },
      y: { field: "avg_delay", type: "quantitative" },
      size: { field: "n", type: "quantitative" }
    }
  }
}

export const timeExtract = {
  id: "vl-time-extract",
  lane: "compiled",
  category: "transforms",
  title: "timeUnit → EXTRACT",
  description:
    "Temporal binning pushed to EXTRACT — hour-of-day delays as a line mark.",
  requiresTable: "flights (dep_timestamp, depdelay)",
  spec: {
    $schema: "https://vega.github.io/schema/vega-lite/v5.json",
    mark: "line",
    data: { source: "flights" },
    transform: [
      {
        aggregate: [{ op: "mean", field: "depdelay", as: "avg_delay" }],
        groupby: ["hour_of_day"]
      }
    ],
    encoding: {
      x: { field: "hour_of_day", type: "quantitative" },
      y: { field: "avg_delay", type: "quantitative" }
    }
  }
}

export const lineChart = {
  id: "vl-line",
  lane: "compiled",
  category: "lines",
  title: "Line chart",
  description: "Line mark over a timeseries — strokeColor for single-series.",
  requiresTable: "metrics (ts, value)",
  spec: {
    $schema: "https://vega.github.io/schema/vega-lite/v5.json",
    mark: "line",
    data: { source: "metrics" },
    encoding: {
      x: { field: "ts", type: "temporal" },
      y: { field: "value", type: "quantitative" }
    }
  }
}

export const geoChoroplethVl = {
  id: "vl-choropleth",
  lane: "compiled",
  category: "geo",
  title: "VL choropleth",
  description:
    "geoshape mark → polys + mercator + polys format. Quantize color over a measure.",
  requiresTable: "counties (heavyai_geo, pop)",
  spec: {
    $schema: "https://vega.github.io/schema/vega-lite/v5.json",
    mark: "geoshape",
    projection: { type: "mercator" },
    data: { source: "counties" },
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
  timeExtract,
  lineChart,
  geoChoroplethVl
]
