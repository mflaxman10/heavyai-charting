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
 *   heavyai_us_states   — US state polygons: id, abbr, name, geom
 *   heavyai_countries   — world polygons: NAME, GDP_MD, POP_EST, geom
 *                         (polys format detects the geometry column)
 *   r_dem               — DEM as a point table: x, y, band_1 FLOAT
 *                         (elevation). No raster-typed columns exist
 *                         on the demo server, so raster_mesh2d has no
 *                         runnable example.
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
    "Directional glyphs with velocity-encoded pennants — a genuinely exotic mark type. Raster bands stand in for speed/direction measures.",
  requiresTable: "r_rgb_flat (x, y, band_2, band_3)",
  spec: {
    width: W,
    height: H,
    data: [
      {
        name: "wind",
        sql:
          "SELECT x, y, band_2 AS speed, band_3 AS direction FROM r_rgb_flat"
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
          speed: { field: "speed" },
          direction: { field: "direction" },
          fillColor: { scale: "vel", field: "speed" },
          size: 10,
          quantizeDirection: 1
        }
      }
    ]
  }
}

export const choropleth = {
  id: "choropleth",
  lane: "server",
  category: "geo",
  title: "World population choropleth",
  description:
    "Filled country polygons colored by POP_EST with a quantize ramp — the polys format detects the geometry column itself. Mercator projection.",
  requiresTable: "heavyai_countries (POP_EST, geom)",
  spec: {
    width: W,
    height: H,
    data: [
      {
        name: "countries",
        format: "polys",
        sql: "SELECT * FROM heavyai_countries"
      }
    ],
    scales: [
      {
        name: "pop",
        type: "quantize",
        domain: [0, 1400000000],
        range: ["#f7fbff", "#08306b"]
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
        from: { data: "countries" },
        projection: "merc",
        properties: {
          x: { field: "x" },
          y: { field: "y" },
          fillColor: { scale: "pop", field: "POP_EST" },
          strokeColor: "white",
          strokeWidth: 0.5
        }
      }
    ]
  }
}

export const lineNetwork = {
  id: "layered-overlay",
  lane: "server",
  category: "geo",
  title: "Layered geo + points",
  description:
    "Two marks composited server-side — country borders under the raster point cloud. Lines-format data needs a real LINESTRING column (none on this server — the coords form crashes it, a live-discovered bug).",
  requiresTable: "heavyai_countries + r_rgb_flat",
  spec: {
    width: W,
    height: H,
    data: [
      {
        name: "countries",
        format: "polys",
        sql: "SELECT * FROM heavyai_countries"
      },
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
    projections: [
      {
        name: "merc",
        type: "mercator",
        bounds: { x: X_DOMAIN, y: Y_DOMAIN }
      }
    ],
    marks: [
      {
        type: "polys",
        from: { data: "countries" },
        projection: "merc",
        properties: {
          x: { field: "x" },
          y: { field: "y" },
          fillColor: "rgba(40,40,60,0.8)",
          strokeColor: "rgba(255,255,255,0.35)",
          strokeWidth: 0.5
        }
      },
      {
        type: "points",
        from: { data: "pix" },
        properties: {
          x: { scale: "x", field: "x" },
          y: { scale: "y", field: "y" },
          fillColor: { scale: "col", field: "c" },
          size: 3
        }
      }
    ]
  }
}

export const terrainSection = {
  id: "dem-elevation",
  lane: "server",
  category: "weather & field",
  title: "DEM elevation field",
  description:
    "Terrain as an elevation-colored point cloud — r_dem carries elevation in band_1 (FLOAT, ~286 m over this tile). A mesh2d raster render needs a raster-typed column, which no demo table has.",
  requiresTable: "r_dem (x, y, band_1)",
  spec: {
    width: W,
    height: H,
    data: [
      {
        name: "dem",
        sql: "SELECT x, y, band_1 AS elev FROM r_dem"
      }
    ],
    scales: [
      { name: "x", type: "linear", domain: X_DOMAIN, range: "width" },
      { name: "y", type: "linear", domain: Y_DOMAIN, range: "height" },
      {
        name: "elev",
        type: "quantize",
        domain: [285, 288],
        range: ["#0d0887", "#f0f921"]
      }
    ],
    projections: [],
    marks: [
      {
        type: "points",
        from: { data: "dem" },
        properties: {
          x: { scale: "x", field: "x" },
          y: { scale: "y", field: "y" },
          fillColor: { scale: "elev", field: "elev" },
          size: 4
        }
      }
    ]
  }
}

export const multifieldDomain = {
  id: "multifield-domain",
  lane: "server",
  category: "point clouds",
  title: "Shared-band color domain",
  description:
    "One quantize scale spans band_1-colored points — the shared [0,255] band range gives a common color basis. (Server-side {fields:[a,b]} multi-column domains need source-table data, which fails catalog lookup on this build.)",
  requiresTable: "r_rgb_flat (x, y, band_1)",
  spec: {
    width: W,
    height: H,
    data: [
      {
        name: "obs",
        sql: "SELECT x, y, band_1, band_2 FROM r_rgb_flat"
      }
    ],
    scales: [
      { name: "x", type: "linear", domain: X_DOMAIN, range: "width" },
      { name: "y", type: "linear", domain: Y_DOMAIN, range: "height" },
      {
        name: "shared",
        type: "quantize",
        domain: [0, 255],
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
          xc: { scale: "x", field: "x" },
          yc: { scale: "y", field: "y" },
          shape: "wedge",
          angle: { field: "heading_deg" },
          angleUnit: "degrees",
          fillColor: "#22a7f0",
          width: 14,
          height: 14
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
