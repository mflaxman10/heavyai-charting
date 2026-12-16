# AGENTS.md — heavyai-charting

## Vega-compat demo infrastructure (maraathi)

- **Infra runs under launchd — self-healing, no manual restarts**:
  - `com.heavy.maraathi-tunnel` — ssh `-N -L 16310:localhost:16310`
    (KeepAlive respawns on exit; ServerAlive kills stale connections in ~45s)
  - `com.heavy.vega-bridge` — `scripts/vega_bridge.py` under
    `/tmp/pyh-venv/bin/python` on 127.0.0.1:8799 (KeepAlive respawns)
  - plists: `scripts/launchagents/`, installed copies in
    `~/Library/LaunchAgents/`. Logs: `/tmp/maraathi-tunnel.{out,err}`,
    `/tmp/vega_bridge.log`. Stop/start:
    `launchctl bootout|bootstrap gui/$(id -u) <plist>`
- **Bridge**: `scripts/vega_bridge.py` on 127.0.0.1:8799 — statics +
  `POST /query` + `POST /render` → pyheavydb thrift at 127.0.0.1:16310.
  `POST /render` body: `{"vega": "<spec JSON string>"}` (string, not object).
  Self-heals thrift sessions: lazy connect, drop+reconnect+retry per request
  (3 attempts). Binds IPv4 only — node resolves `localhost`→`::1` first, so
  use `http://127.0.0.1:8799` from node.
- **DB**: `heavyai` / `admin` / `HyperInteractive`.
- **Server container on maraathi**: `pr1128-srv` (docker), ports 16310/16311/16312,
  data bind-mounted from `/tmp/pr-s3io-data`. Renders via
  `con._client.render_vega(session, 1, vega, 0, nonce)`.
- **A bad render spec can SIGSEGV the server (exit 11)** — recovery:
  `docker restart pr1128-srv` + ~1 min warmup, verify with `SELECT COUNT(*)`.
  Each render *error* also kills the shared thrift session — the bridge
  reconnects, but sweep results after a FAIL may be collateral.
- **Host flaps under load**: sshd-starvation signature = TCP accepts :2234,
  no banner. The LaunchAgent tunnel now recovers on its own once sshd
  answers again.
- **Live-render sweep**: `npm run render-check` (`scripts/render-check.js`) —
  posts every gallery spec (dialect + compiled VL with resolved domains) to
  bridge `/render`. Preflight voids the run if bridge/server/tables are down
  (exit 2); a render that crashes heavydb is reported SERVER-CRASH and the
  rest BLOCKED. Returned PNGs are decoded and audited for content — FAIL on
  zero drawn pixels or a single color over >=10% of the canvas (the
  zero-draw/solid-fill failure modes of silently-ignored mark props);
  WARN on single-color or <0.5% coverage (`--strict` escalates WARN to
  FAIL). Flags: `--only id,id`, `--save <dir>` writes PNGs,
  `BRIDGE=` env overrides the endpoint.

## Live tables on the demo server (verified via information_schema)

| table | key columns | notes |
|---|---|---|
| `r_rgb_flat` | x, y DOUBLE; band_1..3 SMALLINT | 40k rows; x∈[-83.225,-83.223], y∈[39.817,39.819] |
| `r_dem` | x, y DOUBLE; band_1 FLOAT | elevation 285.8–287.5 m, same extent, 40k rows |
| `r_rgb` | x, y DOUBLE; packed_color INTEGER | packed variant |
| `heavyai_us_states` | id, abbr, name TEXT; geom MULTIPOLYGON 4326 | bundled sample |
| `heavyai_countries` | NAME, GDP_MD INT, POP_EST DOUBLE; geom | bundled sample |

- `rowid` is **virtual** — not in `SELECT *`, not in information_schema;
  must be projected explicitly (`SELECT *, rowid AS pop`).
- `information_schema.columns` in this DB has **no `ordinal_position`**.

## Server-verified dialect facts (render_vega, this build)

All learned from live error messages — treat as ground truth over docs/code:

- **`data[].source` is dead**: parses as a string, but every catalog lookup
  fails (`Failed to find DataTable '…'`, incl. qualified/case variants).
  Always emit `sql` data entries. The checker flags `source` as an error.
- **`{domain:{data,field}}` refs are dead** (depend on `source`): all scale
  domains must be literals — resolve via `MIN/MAX` SQL for quantitative and
  `SELECT DISTINCT … LIMIT 500` for TEXT/nominal (`Aggregate on TEXT` fails).
- **Mandatory mark props** (`"<prop>" mark property must exist`):
  `points` → `size` + `fillColor`; `windbarb` → `speed` + `direction`
  (field-bound, NOT velx/vely; set `quantizeDirection` explicitly — PR #1023
  crash on unfixed binaries); `polys` → `x` + `y` (refs to vertex streams,
  geom column auto-detected); `symbol` → `width`+`height` unless both
  `x` and `x2` bound (`size` alone rejected).
- **Scale `interpolator` values**: `InterpolateRGB, InterpolateHsl,
  InterpolateHslLong, InterpolateLab, InterpolateHcl, InterpolateHclLong` —
  mixed case. Client `InterpolateType` emits `rgb`/`hsl` — rejected here.
- **`format:"lines"` requires a real LINESTRING column**; the `{coords:…}`
  object form **segfaults the server**. No `ST_MakeLine` on this build;
  `ST_GeomFromText` is literal-only → lines marks can't be produced from
  live data.
- **`format:"lonLat"` unsupported** (rejected at `/data/0/format`).
- **`SELECT *` on geo tables breaks points/symbol renders** — GEOMETRY column
  lands in the vertex buffer (`QueryLayoutBuffer … does not align`). Select
  explicit columns; `SELECT *` is fine only for `polys` marks.
- **Scale ranges are channel-typed**: a color palette bound to
  size/width/opacity → "Cannot convert a color … to a numeric value".
- **`mark.projection` is silently ignored** — projections bind via
  `mark.transform.projection`. Without it, polys render in raw degrees
  (tiny speck at origin).
- **`transform.projection` only affects `polys` marks** — points/symbol
  ignore it (draw nothing). For geo point/symbol marks, project in SQL
  (`conv_4326_900913_x/y`) and scale-bind x/y with meter-domain scales;
  sharing the meter frame keeps layers pixel-aligned.
- **polys `x`/`y` props are vertex-stream refs** — `{field:"x"/"y"}`
  only, never scale-bound (`evalQuantitativeScale` shader fails).
- **`heavyai_us_states` polys render zero pixels** (table-level issue,
  literal fillColor too); use `heavyai_countries` for polys.
- **windbarb color is `strokeColor`**, not `fillColor` (barbs are strokes;
  fillColor draws black).
- **`rect_pixel_bin_packed` bounds must be mercator METERS** matching
  `conv_4326_900913_*` output — degree bounds clamp every row to one bin.
  `GROUP BY <alias>` on the packed expression can kill the thrift session;
  use `GROUP BY 1`.
- **Color strings must be 6-digit hex / named / rgba()** — 3-digit
  shorthand `"#444"` is rejected.
- **`IS NULL` predicates are unreliable on this build** (`geom IS NULL`
  and band `IS NULL` counts return all-true on populated data).
- Every render **error** kills the shared thrift session; a bad spec can
  **SIGSEGV the server** (exit 11) → `docker restart pr1128-srv` + ~1 min
  warmup. After host flaps, restart ssh forwards — established ones don't heal.
- Full error text lives in `docker logs pr1128-srv` (validator enums included).

## Verify

- Unit: `npx mocha --require @babel/register --require ./test/config.js
  --require ./test/register-babel.js "src/vega-compat/**/*.unit.spec.js"
  "src/vega-compat/*.unit.spec.js"`
- Lint: `npx eslint src/vega-compat src/charts/vega-chart.js` (warnings are
  pre-existing style; errors must be 0)
- Demo bundle: `npx webpack --config ./vegachart.webpack.js`
  (`npm run build:example` is broken repo-wide — `script-loader` not in deps,
  pre-existing, unrelated).
- Live sweep: `npm run render-check` (bridge + tunnel + pr1128-srv must be
  up; see "Demo infrastructure" above).
