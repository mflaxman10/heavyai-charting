# AGENTS.md — heavyai-charting

## Vega-compat demo infrastructure (maraathi)

- **Bridge**: `/tmp/vega_bridge.py` on localhost:8799 — statics + `POST /query` +
  `POST /render` → pyheavydb thrift at 127.0.0.1:16310.
  `POST /render` body: `{"vega": "<spec JSON string>"}` (string, not object).
- **SSH forward**: `ssh -i ~/.ssh/maraathi_rsa -p 2234 -N -L 16310:localhost:16310 mike@64.62.168.194`
- **DB**: `heavyai` / `admin` / `HyperInteractive`.
- **Server container on maraathi**: `pr1128-srv` (docker), ports 16310/16311/16312,
  data bind-mounted from `/tmp/pr-s3io-data`. Renders via
  `con._client.render_vega(session, 1, vega, 0, nonce)`.
- **A bad render spec can SIGSEGV the server (exit 11)** — recovery:
  `docker restart pr1128-srv` + ~1 min warmup, verify with `SELECT COUNT(*)`.
  Each render *error* also kills the shared thrift session — the bridge
  reconnects, but sweep results after a FAIL may be collateral.
- **Host flaps under load**: sshd-starvation signature = TCP accepts :2234,
  no banner. Established tunnels don't heal — restart forwards after recovery.
- **Live-render sweep**: `NODE_PATH=<repo>/node_modules node -r @babel/register
  /tmp/render_check.js` — posts every gallery spec (dialect + compiled VL with
  resolved domains) to bridge `/render`.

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
- Live sweep: `NODE_PATH=$PWD/node_modules node -r @babel/register /tmp/render_check.js`
  (bridge + tunnel + pr1128-srv must be up).
