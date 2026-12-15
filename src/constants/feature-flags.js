// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

/**
 * Feature flags for opt-in chart types.
 *
 * Flags are module-level and off by default; the host app enables them at
 * bootstrap (e.g. behind a user setting or query param). Charts consult the
 * flag at construction — a disabled chart throws a clear error rather than
 * half-initializing.
 */

const flags = {
  vegaChart: false
}

export function setFeatureFlag(name, value) {
  if (!(name in flags)) {
    throw new Error(`Unknown feature flag '${name}'`)
  }
  flags[name] = Boolean(value)
}

export function isFeatureEnabled(name) {
  return Boolean(flags[name])
}

/** Enable/disable the experimental spec-driven vegaChart. */
export function enableVegaChart(value = true) {
  setFeatureFlag("vegaChart", value)
}

export function isVegaChartEnabled() {
  return isFeatureEnabled("vegaChart")
}
