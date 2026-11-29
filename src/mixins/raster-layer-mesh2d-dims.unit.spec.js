// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import { expect } from "chai"
import rasterLayer from "./raster-layer"

/**
 * Regression coverage for the xDim/yDim duck-test on mesh2d layers.
 * Immerse hands in its facade dimension objects, which carry a `crossfilter`
 * property instead of the heavyai-crossfilter `getCrossfilter` method. The
 * original test required getCrossfilter, so facade dims fell through into
 * createCrossfilterDimensionProxy and were spread as a non-iterable —
 * killing the entire chart render.
 */
describe("raster-layer-mesh2d dimension setter", () => {
  const spec = {
    mark: "mesh2d",
    encoding: {
      x: { type: "quantitative", field: "lon", size: 256 },
      y: { type: "quantitative", field: "lat", size: 256 },
      color: {
        type: "quantize",
        aggregate: { type: "avg", field: "val" },
        scale: { domain: [0, 1], range: ["#000", "#fff"] }
      }
    }
  }

  function makeFacadeDimension() {
    // mirrors immerse's ImmerseCrossFilterDimension shape
    return {
      type: "dimension",
      crossfilter: { getId: () => 1 },
      value: () => ["lon"],
      filter: () => {},
      getFilter: () => [null],
      dispose: () => {}
    }
  }

  function makeHeavyaiDimension() {
    // mirrors @heavyai/crossfilter dimension shape
    return {
      type: "dimension",
      getCrossfilter: () => ({}),
      value: () => ["lon"],
      filter: () => {},
      getFilter: () => [null],
      dispose: () => {}
    }
  }

  it("accepts immerse facade dimensions without proxying", () => {
    const layer = rasterLayer("mesh2d")
    layer.setState(spec)
    const dim = makeFacadeDimension()
    expect(() => layer.xDim(dim)).to.not.throw()
    expect(layer.xDim()).to.equal(dim)
  })

  it("accepts heavyai-crossfilter dimensions without proxying", () => {
    const layer = rasterLayer("mesh2d")
    layer.setState(spec)
    const dim = makeHeavyaiDimension()
    expect(() => layer.xDim(dim)).to.not.throw()
    expect(layer.xDim()).to.equal(dim)
  })

  it("still wraps array ranges in the dimension proxy", () => {
    const layer = rasterLayer("mesh2d")
    layer.setState(spec)
    expect(() => layer.xDim([0, 100])).to.not.throw()
    const wrapped = layer.xDim()
    expect(wrapped.type).to.equal("crossfilter_dimension_proxy")
    expect(wrapped.getFilter()).to.deep.equal([[0, 100]])
  })

  it("dispose path survives real dimensions on destroy", () => {
    const layer = rasterLayer("mesh2d")
    layer.setState(spec)
    layer.xDim(makeFacadeDimension())
    layer.yDim(makeFacadeDimension())
    expect(() => layer._destroyLayer()).to.not.throw()
  })
})
