// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

/**
 * Lane 1 — GPU server-rendered examples (heavydb dialect specs).
 * Every spec here must pass checkSpec + validateSpec; the conformance
 * spec enforces it. `requiresTable` names the source table a user must
 * supply to render for real.
 *
 * All examples target the live demo schema so they render out of the box:
 *   r_rgb_flat          — flattened RGB raster, 40k rows:
 *                         x/y DOUBLE (lon/lat degrees, x∈[-83.225,-83.223],
 *                         y∈[39.817,39.819]), band_1/band_2/band_3 SMALLINT
 *   heavyai_us_states   — US state polygons (polys format detects the
 *                         geometry column; rowid always exists)
 *   r_dem               — raster DEM tile (raster_mesh2d)
 */

const W = 512
const H = 384

// r_rgb_flat extent, widened a hair so edge pixels aren't clipped
const X_DOMAIN = [-83.226, -83.222]
const Y_DOMAIN = [39.816, 39.82]

export const packedScatter = {
  id: "packed-scatter",
  lane: "server",
  category: "point clouds",
  title: "Packed-field scatter",
  description:
    "40k raster pixels with scale-bound band color — the signature big-data scatter. Literal domains match the table extent.",
  requiresTable: "r_rgb_flat (x, y, band_1/2/3)",
  spec: {
    width: W,
    height: H,
    data: [
      {
        name: "pix",
        sql: "SELECT x, y, band_1 AS c FROM r_rgb_flat"
      }
    ],
    scales: [
      { name: "x", type: "linear", domain: X_DOMAIN, range: "width" },
      { name: "y", type: "linear", domain: Y_DOMAIN, range: "height" },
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
  requiresTable: "r_rgb_flat (x, y)",
  spec: {
    width: W,
    height: H,
    data: [
      {
        name: "events",
        sql: "SELECT x, y FROM r_rgb_flat"
      }
    ],
    scales: [
      { name: "x", type: "linear", domain: X_DOMAIN, range: "width" },
      { name: "y", type: "linear", domain: Y_DOMAIN, range: "height" },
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
  requiresTable: "r_rgb_flat (x, y)",
  spec: {
    width: W,
    height: H,
    data: [
      {
        name: "heat_query",
        sql:
          "SELECT rect_pixel_bin_packed(conv_4326_900913_x(x), -83.226, -83.222, conv_4326_900913_y(y), 39.816, 39.82, 1, 1, 0, 0, 512, 384) AS xy, " +
          "count(*) AS color FROM r_rgb_flat GROUP BY xy"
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
    "Directional glyphs with velocity-encoded pennants — a genuinely exotic mark type. Raster bands stand in for velocity components.",
  requiresTable: "r_rgb_flat (x, y, band_2, band_3)",
  spec: {
    width: W,
    height: H,
    data: [
      {
        name: "wind",
        sql: "SELECT x, y, band_2 AS vel_x, band_3 AS vel_y FROM r_rgb_flat"
      }
    ],
    scales: [
      { name: "x", type: "linear", domain: X_DOMAIN, range: "width" },
      { name: "y", type: "linear", domain: Y_DOMAIN, range: "height" },
      {
        name: "vel",
        type: "quantize",
        domain: [0, 255],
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
    "Filled US state polygons with a quantize ramp — the polys format detects the geometry column itself. Mercator projection.",
  requiresTable: "heavyai_us_states (polygon geometry)",
  spec: {
    width: W,
    height: H,
    data: [
      {
        name: "states",
        format: "polys",
        sql: "SELECT *, rowid AS pop FROM heavyai_us_states"
      }
    ],
    scales: [
      {
        name: "pop",
        type: "quantize",
        domain: [0, 60],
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
        from: { data: "states" },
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
    "Endpoint-paired linework — short segments radiating from each raster pixel via the lines coord format.",
  requiresTable: "r_rgb_flat (x, y, band_1)",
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
        sql:
          "SELECT x AS x1, y AS y1, x + 0.0004 AS x2, y + 0.00025 AS y2, " +
          "band_1 AS color, rowid FROM r_rgb_flat"
      }
    ],
    scales: [
      { name: "x", type: "linear", domain: X_DOMAIN, range: "width" },
      { name: "y", type: "linear", domain: Y_DOMAIN, range: "height" },
      {
        name: "carrier",
        type: "quantize",
        domain: [0, 255],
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
    "Raster-mesh surface over the DEM tile — the raster_mesh2d format drives the 3D-ish terrain path and detects the raster column itself.",
  requiresTable: "r_dem (raster tile column)",
  spec: {
    width: W,
    height: H,
    data: [
      {
        name: "dem",
        format: "raster_mesh2d",
        sql: "SELECT * FROM r_dem"
      }
    ],
    scales: [],
    projections: [],
    marks: [
      {
        type: "mesh2d",
        from: { data: "dem" },
        properties: {
          fillColor: "#8ab3d6"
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
    "One color scale spanning several columns — {fields: [a, b]} gives a shared range across series. Source-table data makes the domain ref legal.",
  requiresTable: "r_rgb_flat (x, y, band_1, band_2)",
  spec: {
    width: W,
    height: H,
    data: [
      {
        name: "obs",
        source: "r_rgb_flat"
      }
    ],
    scales: [
      { name: "x", type: "linear", domain: X_DOMAIN, range: "width" },
      { name: "y", type: "linear", domain: Y_DOMAIN, range: "height" },
      {
        name: "shared",
        type: "quantize",
        domain: { data: "obs", fields: ["band_1", "band_2"] },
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
          fillColor: { scale: "shared", field: "band_1" },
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
    "Wedge symbol with field-driven angle — moving-map heading glyphs; band values stand in for heading degrees.",
  requiresTable: "r_rgb_flat (x, y, band_3)",
  spec: {
    width: W,
    height: H,
    data: [
      {
        name: "tracks",
        sql: "SELECT x, y, band_3 AS heading_deg FROM r_rgb_flat"
      }
    ],
    scales: [
      { name: "x", type: "linear", domain: X_DOMAIN, range: "width" },
      { name: "y", type: "linear", domain: Y_DOMAIN, range: "height" }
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
