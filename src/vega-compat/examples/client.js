// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

/**
 * Lane 3 — full-Vega examples for the client-render path.
 * These exercise what the dialect deliberately lacks: signals, non-mercator
 * projections, rect/text/area marks, faceting. Each must FAIL the server
 * capability check — the conformance spec asserts client routing.
 */

export const interactiveScatter = {
  id: "client-interactive-scatter",
  lane: "client",
  category: "interactive",
  title: "Brushing scatter",
  description:
    "Interval selection with signals — interactivity the static render grammar can't express.",
  spec: {
    $schema: "https://vega.github.io/schema/vega/v5.json",
    width: 400,
    height: 300,
    signals: [
      {
        name: "brush",
        value: null,
        on: [
          { events: "mousedown", update: "[x(), y()]" },
          { events: "mousemove", update: "[brush[0], [x(), y()]]" }
        ]
      }
    ],
    data: [
      {
        name: "pts",
        values: [
          { x: 1, y: 2 },
          { x: 2, y: 5 },
          { x: 3, y: 3 }
        ]
      }
    ],
    scales: [
      {
        name: "x",
        type: "linear",
        domain: { data: "pts", field: "x" },
        range: "width"
      },
      {
        name: "y",
        type: "linear",
        domain: { data: "pts", field: "y" },
        range: "height"
      }
    ],
    marks: [
      {
        type: "symbol",
        from: { data: "pts" },
        encode: {
          enter: {
            x: { scale: "x", field: "x" },
            y: { scale: "y", field: "y" },
            size: { value: 64 },
            fill: { value: "steelblue" }
          },
          hover: { fill: { value: "red" } }
        }
      }
    ]
  }
}

export const barChart = {
  id: "client-bar",
  lane: "client",
  category: "classic charts",
  title: "Bar chart",
  description:
    "The most common chart the dialect can't render — rect marks + a band scale + axes.",
  spec: {
    $schema: "https://vega.github.io/schema/vega/v5.json",
    width: 400,
    height: 200,
    padding: 5,
    data: [
      {
        name: "table",
        values: [
          { cat: "A", amt: 28 },
          { cat: "B", amt: 55 },
          { cat: "C", amt: 43 }
        ]
      }
    ],
    scales: [
      {
        name: "x",
        type: "band",
        domain: { data: "table", field: "cat" },
        range: "width",
        padding: 0.1
      },
      {
        name: "y",
        type: "linear",
        domain: { data: "table", field: "amt" },
        range: "height",
        nice: true
      }
    ],
    axes: [
      { orient: "bottom", scale: "x" },
      { orient: "left", scale: "y" }
    ],
    marks: [
      {
        type: "rect",
        from: { data: "table" },
        encode: {
          enter: {
            x: { scale: "x", field: "cat" },
            width: { scale: "x", band: 1 },
            y: { scale: "y", field: "amt" },
            y2: { scale: "y", value: 0 },
            fill: { value: "steelblue" }
          }
        }
      }
    ]
  }
}

export const albersMap = {
  id: "client-albers",
  lane: "client",
  category: "projections",
  title: "Albers USA projection",
  description:
    "Non-mercator cartography — heavydb renders mercator only; albersUsa needs the client runtime.",
  spec: {
    $schema: "https://vega.github.io/schema/vega/v5.json",
    width: 700,
    height: 450,
    data: [
      {
        name: "states",
        url: "data/us-10m.json",
        format: { type: "topojson", feature: "states" }
      }
    ],
    projections: [
      {
        name: "albers",
        type: "albersUsa"
      }
    ],
    marks: [
      {
        type: "shape",
        from: { data: "states" },
        encode: {
          enter: {
            fill: { value: "#ddd" },
            stroke: { value: "#fff" }
          }
        },
        transform: [{ type: "geoshape", projection: "albers" }]
      }
    ]
  }
}

export const labeledText = {
  id: "client-labels",
  lane: "client",
  category: "classic charts",
  title: "Labeled points",
  description: "Text marks — labels have no server-renderable equivalent.",
  spec: {
    $schema: "https://vega.github.io/schema/vega/v5.json",
    width: 400,
    height: 200,
    data: [
      {
        name: "cities",
        values: [
          { name: "NYC", x: 50, y: 80 },
          { name: "LA", x: 320, y: 120 }
        ]
      }
    ],
    marks: [
      {
        type: "text",
        from: { data: "cities" },
        encode: {
          enter: {
            x: { field: "x" },
            y: { field: "y" },
            text: { field: "name" },
            fontSize: { value: 14 }
          }
        }
      }
    ]
  }
}

export const facetedLines = {
  id: "client-facet",
  lane: "client",
  category: "composition",
  title: "Small multiples",
  description:
    "Faceted groups — subplot composition is a single-canvas dialect's hard boundary.",
  spec: {
    $schema: "https://vega.github.io/schema/vega/v5.json",
    width: 800,
    height: 300,
    data: [
      {
        name: "series",
        values: [
          { g: "a", x: 0, y: 1 },
          { g: "a", x: 1, y: 3 },
          { g: "b", x: 0, y: 2 },
          { g: "b", x: 1, y: 1 }
        ]
      }
    ],
    marks: [
      {
        type: "group",
        from: {
          facet: { name: "facet", data: "series", groupby: "g" }
        },
        encode: {
          enter: {
            x: { signal: "facet.g * 200" },
            width: { value: 180 },
            height: { value: 280 }
          }
        },
        scales: [
          {
            name: "x",
            type: "linear",
            domain: { data: "series", field: "x" },
            range: "width"
          },
          {
            name: "y",
            type: "linear",
            domain: { data: "series", field: "y" },
            range: "height"
          }
        ],
        marks: [
          {
            type: "line",
            from: { data: "facet" },
            encode: {
              enter: {
                x: { scale: "x", field: "x" },
                y: { scale: "y", field: "y" },
                stroke: { value: "steelblue" }
              }
            }
          }
        ]
      }
    ]
  }
}

export const areaChart = {
  id: "client-area",
  lane: "client",
  category: "classic charts",
  title: "Area chart",
  description:
    "Area marks with baseline — fill-between geometry is client-path.",
  spec: {
    $schema: "https://vega.github.io/schema/vega/v5.json",
    width: 400,
    height: 200,
    data: [
      {
        name: "ts",
        values: [
          { x: 0, y: 5 },
          { x: 1, y: 9 },
          { x: 2, y: 4 },
          { x: 3, y: 8 }
        ]
      }
    ],
    scales: [
      {
        name: "x",
        type: "linear",
        domain: { data: "ts", field: "x" },
        range: "width"
      },
      {
        name: "y",
        type: "linear",
        domain: { data: "ts", field: "y" },
        range: "height"
      }
    ],
    marks: [
      {
        type: "area",
        from: { data: "ts" },
        encode: {
          enter: {
            x: { scale: "x", field: "x" },
            y: { scale: "y", field: "y" },
            y2: { scale: "y", value: 0 },
            fill: { value: "#22a7f0" },
            fillOpacity: { value: 0.6 }
          }
        }
      }
    ]
  }
}

export const CLIENT_EXAMPLES = [
  interactiveScatter,
  barChart,
  albersMap,
  labeledText,
  facetedLines,
  areaChart
]
