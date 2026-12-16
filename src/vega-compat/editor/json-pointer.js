// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

/**
 * JSON-pointer → AST-node resolution for spec-editor squiggles.
 * Pure logic — no monaco import, so it's unit-testable under node.
 */

import { parseTree, findNodeAtLocation } from "jsonc-parser"

/* JSON pointer "/a/0/b" → ["a", 0, "b"] (unescapes ~0→~, ~1→/) */
export function pointerSegments(pointer) {
  if (!pointer || pointer === "/" || pointer === "") {
    return []
  }
  return pointer
    .replace(/^\//, "")
    .split("/")
    .map(seg => {
      const un = seg.replace(/~1/g, "/").replace(/~0/g, "~")
      return /^\d+$/.test(un) ? parseInt(un, 10) : un
    })
}

/**
 * Deepest node at or above the pointer path — if the pointer targets a
 * property that doesn't exist (e.g. a missing required key), falls back to
 * the nearest resolvable ancestor so the squiggle still lands somewhere
 * meaningful.
 */
export function locate(root, pointer) {
  let segs = pointerSegments(pointer)
  while (segs.length) {
    const node = findNodeAtLocation(root, segs)
    if (node) {
      return node
    }
    segs = segs.slice(0, -1)
  }
  return root
}

/** parseTree convenience — locate() directly from source text. */
export function locateInText(text, pointer) {
  const root = parseTree(text)
  return root ? locate(root, pointer) : null
}
