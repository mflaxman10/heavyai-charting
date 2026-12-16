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
 *                         (polys renders zero pixels on this build —
 *                         verified; use heavyai_countries for polys)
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

// same extent in web-mercator meters (verified via conv_4326_900913_*)
const X_MERC = [-9264600, -9264300]
const Y_MERC = [4839350, 4839660]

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
          size: 2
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
        range: ["rgba(13,8,135,0.45)", "rgba(240,249,33,1.0)"],
        accumulator: "density",
        minDensityCnt: 0,
        maxDensityCnt: 10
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
    "Square symbol marks over packed xy bins — the Immerse heatmap. Bin bounds are mercator METERS (conv_4326_900913 output), not degrees.",
  requiresTable: "r_rgb_flat (x, y)",
  // packed xc/yc pixel bins carry no scale domains — the page's basemap
  // picker uses this hint (lon/lat degrees, = X_MERC/Y_MERC converted) to
  // georeference the canvas.
  geoExtent: {
    lonMin: -83.225318, lonMax: -83.222623,
    latMin: 39.816760, latMax: 39.818899
  },
  spec: {
    width: W,
    height: H,
    data: [
      {
        name: "heat_query",
        sql:
          "SELECT rect_pixel_bin_packed(conv_4326_900913_x(x), " +
          `${X_MERC[0]}, ${X_MERC[1]}, ` +
          "conv_4326_900913_y(y), " +
          `${Y_MERC[0]}, ${Y_MERC[1]}, ` +
          "1, 1, 0, 0, 512, 384) AS xy, " +
          "band_1 AS color FROM r_rgb_flat"
      }
    ],
    scales: [
      {
        name: "heat_color",
        type: "quantize",
        domain: [0, 255],
        range: ["#0d0887", "#7e03a8", "#cc4778", "#f89540", "#f0f921"],
        default: "#0d0887",
        nullValue: "#0d0887"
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
          width: 2,
          height: 2,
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
          "SELECT x, y, band_2 AS speed, band_3 AS direction FROM r_rgb_flat WHERE MOD(rowid, 80) = 0"
      }
    ],
    scales: [
      { name: "x", type: "linear", domain: X_DOMAIN, range: "width" },
      { name: "y", type: "linear", domain: Y_DOMAIN, range: "height" },
      {
        name: "vel",
        type: "quantize",
        domain: [67, 216],
        range: ["#22a7f0", "#5ee6eb", "#ffb400", "#d40215"]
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
          // barb color binds through strokeColor — fillColor is ignored
          strokeColor: { scale: "vel", field: "speed" },
          size: 12,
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
        sql: "SELECT geom, LOG10(POP_EST + 1) AS logpop FROM heavyai_countries"
      }
    ],
    scales: [
      {
        name: "pop",
        type: "quantize",
        // log-population — raw POP_EST puts ~240/241 countries in one bin
        domain: [0, 9.2],
        range: ["#f7fbff", "#9ecae1", "#4292c6", "#08519c", "#08306b"]
      }
    ],
    projections: [
      {
        name: "merc",
        type: "mercator",
        bounds: { x: [-180, 180], y: [-60, 85] }
      }
    ],
    marks: [
      {
        type: "polys",
        from: { data: "countries" },
        transform: { projection: "merc" },
        properties: {
          x: { field: "x" },
          y: { field: "y" },
          fillColor: { scale: "pop", field: "logpop" },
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
  title: "Layered terrain + imagery",
  description:
    "Two point layers composited server-side — DEM elevation underlay beneath the RGB raster tile, both mercator-projected in SQL onto a shared meter frame. Lines-format data needs a real LINESTRING column (none on this server — the coords form crashes it, a live-discovered bug).",
  requiresTable: "r_dem + r_rgb_flat",
  spec: {
    width: W,
    height: H,
    data: [
      {
        name: "terrain",
        sql:
          "SELECT conv_4326_900913_x(x) AS mx, conv_4326_900913_y(y) AS my, band_1 AS e FROM r_dem"
      },
      {
        name: "pix",
        sql:
          "SELECT conv_4326_900913_x(x) AS mx, conv_4326_900913_y(y) AS my, band_1 AS c FROM r_rgb_flat"
      }
    ],
    scales: [
      // shared mercator-meter frame keeps the two layers pixel-aligned
      {
        name: "x",
        type: "linear",
        domain: [-9264600, -9264300],
        range: "width"
      },
      {
        name: "y",
        type: "linear",
        domain: [4839350, 4839660],
        range: "height"
      },
      {
        name: "elev",
        type: "quantize",
        domain: [285.8, 287.5],
        range: [
          "rgba(20,50,90,0.9)",
          "rgba(80,120,160,0.9)",
          "rgba(160,190,215,0.9)"
        ]
      },
      {
        name: "col",
        type: "quantize",
        domain: [0, 255],
        range: ["#1a1a2e", "#e94560", "#ffd166"]
      }
    ],
    projections: [],
    marks: [
      {
        type: "points",
        from: { data: "terrain" },
        properties: {
          x: { scale: "x", field: "mx" },
          y: { scale: "y", field: "my" },
          fillColor: { scale: "elev", field: "e" },
          size: 4
        }
      },
      {
        type: "points",
        from: { data: "pix" },
        properties: {
          x: { scale: "x", field: "mx" },
          y: { scale: "y", field: "my" },
          fillColor: { scale: "col", field: "c" },
          size: 1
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
        domain: [285.8, 287.5],
        range: ["#0d0887", "#5c01a6", "#9c179e", "#ed7953", "#fdb42f", "#f0f921"]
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
        range: ["#f7fbff", "#9ecae1", "#4292c6", "#08519c", "#08306b"]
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
          size: 2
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
        sql:
          "SELECT x, y, band_3 AS heading_deg, band_2 AS spd FROM r_rgb_flat WHERE MOD(rowid, 60) = 0"
      }
    ],
    scales: [
      { name: "x", type: "linear", domain: X_DOMAIN, range: "width" },
      { name: "y", type: "linear", domain: Y_DOMAIN, range: "height" },
      {
        name: "dir",
        type: "quantize",
        domain: [39, 188],
        range: ["#22a7f0", "#5ee6eb", "#ffb400", "#d40215"]
      }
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
          fillColor: { scale: "dir", field: "spd" },
          width: 10,
          height: 10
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
