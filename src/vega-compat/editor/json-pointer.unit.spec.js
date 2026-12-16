// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import { expect } from "chai"
import { parseTree } from "jsonc-parser"
import { pointerSegments, locate, locateInText } from "./json-pointer"

const SPEC = `{
  "width": 400,
  "signals": [
    { "name": "brush", "value": null }
  ],
  "scales": [
    { "name": "x", "type": "linear", "domain": [0, 1] }
  ],
  "marks": [
    { "type": "rect", "encode": { "hover": {} } }
  ]
}`

describe("json-pointer", () => {
  it("splits pointers into typed segments", () => {
    expect(pointerSegments("/scales/0/domain")).to.deep.equal([
      "scales",
      0,
      "domain"
    ])
    expect(pointerSegments("/")).to.deep.equal([])
    expect(pointerSegments("")).to.deep.equal([])
    expect(pointerSegments("/a~1b/c~0d")).to.deep.equal(["a/b", "c~d"])
  })

  it("locates a scalar property node by offset", () => {
    // value node: scalars carry .value; the marker spans "400"
    const node = locateInText(SPEC, "/width")
    expect(node.value).to.equal(400)
    expect(SPEC.slice(node.offset, node.offset + node.length)).to.equal("400")
  })

  it("locates nested array-indexed paths", () => {
    const node = locateInText(SPEC, "/scales/0/domain")
    expect(node.type).to.equal("array")
    expect(node.children.map(c => c.value)).to.deep.equal([0, 1])
    const encode = locateInText(SPEC, "/marks/0/encode/hover")
    expect(encode.type).to.equal("object")
  })

  it("falls back to the nearest ancestor for missing paths", () => {
    const root = parseTree(SPEC)
    const node = locate(root, "/marks/0/missing/deep/path")
    expect(node.type).to.equal("object")
  })

  it("returns the root for an unreachable pointer", () => {
    const root = parseTree(SPEC)
    expect(locate(root, "")).to.equal(root)
  })

  it("handles pointer into signals the way T2 marks them", () => {
    // checkSpec emits "/signals" for the signals feature — the marker must
    // span the whole signals array, not just the key
    const node = locateInText(SPEC, "/signals")
    expect(node.type).to.equal("array")
    expect(node.children).to.have.length(1)
  })
})
