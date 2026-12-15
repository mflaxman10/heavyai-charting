// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

/**
 * Lane 1 — GPU server-rendered examples (heavydb dialect specs).
 * Every spec here must pass checkSpec + validateSpec; the conformance
 * spec enforces it. `requiresTable` names the source table a user must
 * supply to render for real.
 */

const W = 512
const H = 384

export const packedScatter = {
  id: "packed-scatter",
  lane: "server",
  category: "point clouds",
  title: "Packed-field scatter",
  description:
    "Millions of points with scale-bound color — the signature big-data scatter. Literal domains come from MIN/MAX SQL.",
  requiresTable: "points_table (x, y, value columns)",
  spec: {
    width: W,
    height: H,
    data: [
      {
        name: "pix",
        sql: "SELECT x, y, value AS c FROM points_table"
      }
    ],
    scales: [
      { name: "x", type: "linear", domain: [-180, 180], range: "width" },
      { name: "y", type: "linear", domain: [-90, 90], range: "height" },
      {
        name: "col",
        type: "quantize",
        domain: [0, 100],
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
          size: 4
        }
      }
    ]
  }
}

export const densityHeat = {
  id: "density-heat",
  lane: "server",
  category: "point clouds",
  title: "Accumulator density heat",
  description:
    "Color encodes overlapping-point density — the accumulator blend no client library reproduces. Tune minDensityCnt/maxDensityCnt.",
  requiresTable: "events_table (x, y)",
  spec: {
    width: W,
    height: H,
    data: [
      {
        name: "events",
        sql: "SELECT x, y FROM events_table"
      }
    ],
    scales: [
      { name: "x", type: "linear", domain: [-180, 180], range: "width" },
      { name: "y", type: "linear", domain: [-90, 90], range: "height" },
      {
        name: "heat",
        type: "quantize",
        domain: [0, 1],
        range: ["rgba(13,8,135,0.0)", "rgba(240,249,33,1.0)"],
        accumulator: "density",
        minDensityCnt: 0,
        maxDensityCnt: 25
      }
    ],
    projections: [],
    marks: [
      {
        type: "points",
        from: { data: "events" },
        properties: {
          x: { scale: "x", field: "x" },
          y: { scale: "y", field: "y" },
          fillColor: { scale: "heat", field: "x" },
          size: 3
        }
      }
    ]
  }
}

export const symbolHeatmap = {
  id: "symbol-heatmap",
  lane: "server",
  category: "point clouds",
  title: "Packed-symbol heatmap",
  description:
    "Square symbol marks over packed xy bins — the Immerse heatmap. The query emits rect_pixel_bin-packed coordinates.",
  requiresTable: "tweets_table (lon, lat)",
  spec: {
    width: W,
    height: H,
    data: [
      {
        name: "heat_query",
        sql:
          "SELECT rect_pixel_bin_packed(conv_4326_900913_x(lon), -180, 180, conv_4326_900913_y(lat), -85, 85, 1, 1, 0, 0, 512, 384) AS xy, " +
          "count(*) AS color FROM tweets_table GROUP BY xy"
      }
    ],
    scales: [
      {
        name: "heat_color",
        type: "quantize",
        domain: [0, 25],
        range: [
          "rgba(13,8,135,0.2)",
          "rgba(247,228,37,0.2)",
          "rgba(240,249,33,0.2)"
        ],
        default: "rgba(13,8,135,0.2)",
        nullValue: "rgba(13,8,135,0.2)"
      }
    ],
    projections: [],
    marks: [
      {
        type: "symbol",
        from: { data: "heat_query" },
        properties: {
          shape: "square",
          xc: { field: "xy" },
          yc: { field: "xy" },
          width: 1,
          height: 1,
          fillColor: { scale: "heat_color", field: "color" }
        }
      }
    ]
  }
}

export const windbarbs = {
  id: "windbarbs",
  lane: "server",
  category: "weather & field",
  title: "Wind barb field",
  description:
    "Directional glyphs with velocity-encoded pennants — a genuinely exotic mark type.",
  requiresTable: "wind_table (x, y, vel_x, vel_y)",
  spec: {
    width: W,
    height: H,
    data: [
      {
        name: "wind",
        sql: "SELECT x, y, vel_x, vel_y FROM wind_table"
      }
    ],
    scales: [
      { name: "x", type: "linear", domain: [-180, 180], range: "width" },
      { name: "y", type: "linear", domain: [-90, 90], range: "height" },
      {
        name: "vel",
        type: "quantize",
        domain: [0, 50],
        range: ["#22a7f0", "#d40215"]
      }
    ],
    projections: [],
    marks: [
      {
        type: "windbarb",
        from: { data: "wind" },
        properties: {
          x: { scale: "x", field: "x" },
          y: { scale: "y", field: "y" },
          velx: { field: "vel_x" },
          vely: { field: "vel_y" },
          fillColor: { scale: "vel", field: "vel_x" },
          size: 10
        }
      }
    ]
  }
}

export const choropleth = {
  id: "choropleth",
  lane: "server",
  category: "geo",
  title: "Geo choropleth",
  description:
    "Filled polygons with a quantize color ramp — counties, states, or any polygon table. Mercator projection.",
  requiresTable: "counties (heavyai_geo, pop)",
  spec: {
    width: W,
    height: H,
    data: [
      {
        name: "counties",
        format: "polys",
        sql: "SELECT heavyai_geo as poly, pop FROM counties"
      }
    ],
    scales: [
      {
        name: "pop",
        type: "quantize",
        domain: [0, 1e6],
        range: ["#f7fbff", "#08306b"],
        interpolator: "rgb"
      }
    ],
    projections: [
      {
        name: "merc",
        type: "mercator",
        bounds: { x: [-180, 180], y: [-85, 85] }
      }
    ],
    marks: [
      {
        type: "polys",
        from: { data: "counties" },
        projection: "merc",
        properties: {
          fillColor: { scale: "pop", field: "pop" },
          strokeColor: "white",
          strokeWidth: 0.5
        }
      }
    ]
  }
}

export const lineNetwork = {
  id: "line-network",
  lane: "server",
  category: "geo",
  title: "Line network",
  description:
    "Endpoint-paired linework — flight routes, migration flows, or any x1/y1 → x2/y2 table.",
  requiresTable: "flights (x1, y1, x2, y2, carrier)",
  spec: {
    width: W,
    height: H,
    data: [
      {
        name: "lines",
        format: {
          type: "lines",
          coords: { x: ["x1", "x2"], y: ["y1", "y2"] }
        },
        sql: "SELECT x1, y1, x2, y2, carrier AS color, rowid FROM flights"
      }
    ],
    scales: [
      { name: "x", type: "linear", domain: [-180, 180], range: "width" },
      { name: "y", type: "linear", domain: [-90, 90], range: "height" },
      {
        name: "carrier",
        type: "ordinal",
        domain: ["AA", "UA", "DL", "WN"],
        range: ["#22a7f0", "#ff9e00", "#45d4e8", "#d40215"]
      }
    ],
    projections: [],
    marks: [
      {
        type: "lines",
        from: { data: "lines" },
        properties: {
          x: { scale: "x" },
          y: { scale: "y" },
          strokeColor: { scale: "carrier", field: "color" },
          strokeWidth: 0.5,
          opacity: 0.6
        }
      }
    ]
  }
}

export const terrainSection = {
  id: "terrain-section",
  lane: "server",
  category: "weather & field",
  title: "Terrain mesh2d",
  description:
    "Raster-mesh surface over a DEM tile — the raster_mesh2d format drives the 3D-ish terrain path.",
  requiresTable: "dem_raster (raster tile column)",
  spec: {
    width: W,
    height: H,
    data: [
      {
        name: "dem",
        format: "raster_mesh2d",
        sql: "SELECT raster FROM dem_raster"
      }
    ],
    scales: [
      {
        name: "elev",
        type: "quantize",
        domain: [0, 4000],
        range: ["#0d0887", "#f0f921"]
      }
    ],
    projections: [],
    marks: [
      {
        type: "mesh2d",
        from: { data: "dem" },
        properties: {
          fillColor: { scale: "elev", field: "elevation" }
        }
      }
    ]
  }
}

export const multifieldDomain = {
  id: "multifield-domain",
  lane: "server",
  category: "point clouds",
  title: "Multi-field scale domain",
  description:
    "One color scale spanning several columns — {fields: [a, b]} gives a shared range across series.",
  requiresTable: "observations (x, y, series_a, series_b)",
  spec: {
    width: W,
    height: H,
    data: [
      {
        name: "obs",
        sql: "SELECT x, y, series_a, series_b FROM observations"
      }
    ],
    scales: [
      { name: "x", type: "linear", domain: [0, 100], range: "width" },
      { name: "y", type: "linear", domain: [0, 100], range: "height" },
      {
        name: "shared",
        type: "quantize",
        domain: { data: "obs", fields: ["series_a", "series_b"] },
        range: ["#f7fbff", "#08306b"]
      }
    ],
    projections: [],
    marks: [
      {
        type: "points",
        from: { data: "obs" },
        properties: {
          x: { scale: "x", field: "x" },
          y: { scale: "y", field: "y" },
          fillColor: { scale: "shared", field: "series_a" },
          size: 5
        }
      }
    ]
  }
}

export const wedgeHeading = {
  id: "wedge-heading",
  lane: "server",
  category: "weather & field",
  title: "Heading wedges",
  description:
    "Wedge symbol with field-driven angle — moving-map heading glyphs over a scatter layer.",
  requiresTable: "tracks (x, y, heading_deg)",
  spec: {
    width: W,
    height: H,
    data: [
      {
        name: "tracks",
        sql: "SELECT x, y, heading_deg FROM tracks"
      }
    ],
    scales: [
      { name: "x", type: "linear", domain: [-180, 180], range: "width" },
      { name: "y", type: "linear", domain: [-90, 90], range: "height" }
    ],
    projections: [],
    marks: [
      {
        type: "symbol",
        from: { data: "tracks" },
        properties: {
          x: { scale: "x", field: "x" },
          y: { scale: "y", field: "y" },
          shape: "wedge",
          angle: { field: "heading_deg" },
          angleUnit: "degrees",
          fillColor: "#22a7f0",
          size: 12
        }
      }
    ]
  }
}

export const SERVER_EXAMPLES = [
  packedScatter,
  densityHeat,
  symbolHeatmap,
  windbarbs,
  choropleth,
  lineNetwork,
  terrainSection,
  multifieldDomain,
  wedgeHeading
]
