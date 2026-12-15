// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

/* eslint-disable */
/**
 * Minimal DOM shim for running DOM-dependent unit specs standalone
 * (without test/setup-unit-tests.js, which requires the full jsdom
 * bootstrap). Only installs globals when they aren't already present —
 * under the normal suite this file is a no-op.
 *
 * IMPORTANT: must be imported BEFORE anything that captures `document`
 * at module scope (d3 does this at import time).
 */
import { JSDOM } from "jsdom"

if (typeof global.document === "undefined") {
  const dom = new JSDOM("<!doctype html><html><body></body></html>")
  global.window = dom.window
  global.document = dom.window.document
  if (typeof global.navigator === "undefined") {
    global.navigator = { userAgent: "node.js" }
  }
}
