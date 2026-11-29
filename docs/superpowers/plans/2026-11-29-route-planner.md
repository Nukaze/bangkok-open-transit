# Route Planner (P1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Pick station A and B in the station panel, get the fewest-stops or fewest-interchanges route on today's network, highlighted on the map with the rest dimmed.

**Architecture:** A pure router in `packages/network-graph` builds a (station, line) node graph from today's routable stations and segments, then runs Dijkstra with a lexicographic cost tuple. `apps/web` holds route state in `HomeClient`, adds two buttons to `StationPanel`, a new `RoutePanel`, and a route layer plus dimming in `Map`.

**Tech Stack:** TypeScript strict, Bun workspaces, Vitest, Next.js static export, MapLibre GL.

**Spec:** `docs/superpowers/specs/2026-11-29-route-planner-design.md`

## Global Constraints

- Routing runs in the browser only. No API, no server call, no new runtime dependency.
- Routable station: `status` is `operational` or `trial`. Everything else is never on a route.
- "Today" is the current date in `Asia/Bangkok`, as `YYYY-MM-DD`.
- Validity windows: `from` inclusive, `to` exclusive (same as `isValidAt` / `filterAsOf`).
- Entity shapes come from `packages/schema` (`Station`, `Segment`). Router inputs are `Pick<>`s of those, never local re-declarations.
- No `any`. Prettier default config. Conventional Commits, `feat:` for code, `docs:` for docs.
- All new UI copy lives in `apps/web/lib/i18n.ts` `DICTIONARY` with `th` and `en`.
- First load budget < 300 KB compressed (`apps/web/scripts/check-bundle-size.ts` must still pass).

## Review Focus

- Year slider moved off today while a route is shown: route clears, buttons disable with the "today's network" reason. Test in Task 4 (`routeLockedForYear`).
- Picking A then picking the same station as B: no route drawn, panel says origin equals destination. Test in Task 1 (`A == B`) and Task 4 (`routeState`).
- Picking a planned or suspended station as an end: buttons disabled with reason, never a half-picked state. Test in Task 4 (`routabilityReason`).
- Station on two lines at both ends (e.g. CEN to CEN-adjacent): no leading or trailing interchange counted. Test in Task 1 (`no leading interchange`).
- Selecting another station while a route is active must not silently drop the route; the route panel stays until cleared. Covered by Task 4 state test (`selecting a station keeps the route`).

---

### Task 1: Router core

**Files:**

- Create: `packages/network-graph/src/route.ts`
- Create: `packages/network-graph/src/route.test.ts`
- Modify: `packages/network-graph/src/index.ts` (add `export * from "./route";`)

**Interfaces:**

- Produces:

  ```ts
  export type RouteStation = Pick<
    Station,
    "id" | "status" | "validity" | "interchange_group"
  >;
  export type RouteSegment = Pick<
    Segment,
    "id" | "line" | "from_station" | "to_station" | "validity"
  >;
  export type RouteMode = "stops" | "interchanges";
  export interface RouteLeg {
    line: string;
    stations: string[];
    segments: string[];
  }
  export interface RouteResult {
    legs: RouteLeg[];
    stops: number;
    interchanges: number;
  }
  export interface RouteGraph {
    /* opaque to callers */
  }
  export function buildRouteGraph(
    stations: RouteStation[],
    segments: RouteSegment[],
    date: string,
  ): RouteGraph;
  export function isRoutable(graph: RouteGraph, stationId: string): boolean;
  export function findRoute(
    graph: RouteGraph,
    fromId: string,
    toId: string,
    mode: RouteMode,
  ): RouteResult | null;
  ```

  `stations` in a leg are ordered, first and last inclusive. `segments` are the segment ids ridden, in order (used by the map). `stops` = total ride edges. `interchanges` = `legs.length - 1`.

- [ ] **Step 1: Write the failing tests** in `route.test.ts` with hand-built fixtures (helper `st(id, lines, opts?)`, `seg(from, to, line)` with open-ended validity from `2000-01-01`, date `2026-11-29`):

  | Test name                    | Fixture                                                       | Assertion                                                                                     |
  | ---------------------------- | ------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
  | `same line`                  | L1: A-B-C                                                     | `findRoute(g,"A","C","stops")` → 1 leg, `stations ["A","B","C"]`, `stops 2`, `interchanges 0` |
  | `reverse direction`          | same                                                          | `A`←`C` works: `stations ["C","B","A"]` (segments stored one way)                             |
  | `shared station interchange` | L1: A-X, L2: X-B (X on both lines)                            | 2 legs, `interchanges 1`, `stops 2`                                                           |
  | `group interchange`          | L1: A-P, L2: Q-B, P and Q in group `G`                        | 2 legs, leg 1 ends `P`, leg 2 starts `Q`, `interchanges 1`                                    |
  | `modes disagree`             | L1: A-B-C-D-E (4 stops); L2: A-F, L3: F-E (2 stops, 1 change) | `stops` mode → 2 legs via F; `interchanges` mode → 1 leg on L1                                |
  | `tie break in stops mode`    | two 2-stop routes, one with 1 change, one with 0              | 0-change route wins                                                                           |
  | `no leading interchange`     | X on L1 and L2, L2: X-B                                       | `findRoute(g,"X","B","stops")` → 1 leg, `interchanges 0`                                      |
  | `excludes non-routable`      | L1: A-B-C, B `status: "planned"`                              | `findRoute(g,"A","C","stops")` → `null`; `isRoutable(g,"B")` → `false`                        |
  | `excludes expired segment`   | A-B segment validity `to: "2020-01-01"`                       | `null`                                                                                        |
  | `A == B`                     | any                                                           | `{ legs: [], stops: 0, interchanges: 0 }`                                                     |
  | `unknown id`                 | any                                                           | `null`                                                                                        |
  | `deterministic`              | two equal-cost routes                                         | same result across 5 calls and across reversed input arrays                                   |

- [ ] **Step 2: Run to verify they fail**

  Run: `bunx vitest run packages/network-graph/src/route.test.ts`
  Expected: FAIL, cannot resolve `./route` exports.

- [ ] **Step 3: Implement `route.ts`**

  - Node key `${stationId}|${lineId}`. Node exists when station is routable and has a validity window for that line valid at `date`.
  - Ride edges both directions per segment valid at `date` whose two nodes exist.
  - Interchange edges between every pair of distinct-line nodes that share a station id or share a non-null `interchange_group`. Same-line pairs in one group get no edge.
  - Dijkstra with a binary heap or a sorted array (graph is ~200 nodes; a simple array scan is fine). Cost tuple `[primary, secondary]`, compared lexicographically, then by node key for determinism. Mode `stops`: primary = stops. Mode `interchanges`: primary = interchanges.
  - Multi-source: seed every node of `fromId` at cost `[0,0]`. Stop at the first popped node whose station is `toId`. Rebuild legs from predecessor links; an interchange edge starts a new leg.

- [ ] **Step 4: Run to verify pass**

  Run: `bunx vitest run packages/network-graph`
  Expected: PASS, including the existing graph, interchange, temporal tests.

- [ ] **Step 5: Typecheck and commit**

  Run: `bun run --filter=network-graph typecheck` (expected: no output, exit 0)

  ```bash
  git add packages/network-graph/src
  git commit -m "feat: add fewest-stops and fewest-interchanges router"
  ```

### Task 2: Real-network routing test

**Files:**

- Create: `scripts/build/route-network.test.ts`

**Interfaces:**

- Consumes: `buildRouteGraph`, `findRoute`, `isRoutable` from Task 1; `assembleNetwork` from `scripts/build/assemble.ts`; source + overrides loading mirrored from `scripts/build/interchange-groups.test.ts`.

- [ ] **Step 1: Write the tests.** Load source stations/lines/segments, apply overrides, `assembleNetwork`, build the graph at `2026-11-29`.

  - `every routable pair has a route`: for every ordered pair of routable stations, `findRoute(..., "stops")` is not `null`.
  - `Mo Chit to Chatuchak Park is a walk-only change`: `findRoute(g, "N8", "BL13", "interchanges")` → `legs.length 2`, `stops 0`, `interchanges 1` (a zero-stop leg on each side; RoutePanel renders it as just "Change at").
  - `Siam is one change between BTS lines`: `findRoute(g, "N1", "S1", "stops")` (Ratchathewi to Ratchadamri) → `interchanges 1`, leg 1 ends at `CEN`, leg 2 starts at `CEN`.
  - `no route touches a non-routable station`: for 50 deterministic sample pairs, every station in every leg has `isRoutable === true`.

- [ ] **Step 2: Run**

  Run: `bunx vitest run scripts/build/route-network.test.ts`
  Expected: PASS. If `every routable pair` fails, the failing pair names a real data gap: stop and report it, do not patch data in this branch (data changes go in a separate `data:` PR).

- [ ] **Step 3: Commit**

  ```bash
  git add scripts/build/route-network.test.ts
  git commit -m "test: route over the real network as of today"
  ```

### Task 3: Web data plumbing and helpers

**Files:**

- Modify: `apps/web/app/page.tsx` (read `segments` from `network.json`, pass slim `RouteSegment[]` to `HomeClient`: `id, line, from_station, to_station, validity` only, no geometry)
- Create: `apps/web/lib/route.ts`
- Create: `apps/web/lib/route.test.ts`
- Modify: `apps/web/lib/i18n.ts`

**Interfaces:**

- Consumes: Task 1 types and functions.
- Produces:
  ```ts
  export function todayBangkok(now?: Date): string; // YYYY-MM-DD in Asia/Bangkok
  export type RouteBlock = "not_open" | "suspended" | "other_year" | null;
  export function routabilityReason(
    station: StationWithStatus,
    routable: boolean,
    selectedYear: number | null,
    currentYear: number,
  ): RouteBlock;
  export function routeLockedForYear(
    selectedYear: number | null,
    currentYear: number,
  ): boolean;
  ```
  `routeLockedForYear` is true when `selectedYear !== null && selectedYear !== currentYear`. `routabilityReason` returns `other_year` first when locked, then `suspended` for `status === "suspended"`, then `not_open` when not routable, else `null`.
- i18n keys (exact copy):
  - `route_from_here`: th "เริ่มจากที่นี่", en "Route from here"
  - `route_to_here`: th "ไปที่นี่", en "Route to here"
  - `route_mode_stops`: th "ผ่านสถานีน้อยสุด", en "Fewest stops"
  - `route_mode_interchanges`: th "เปลี่ยนสายน้อยสุด", en "Fewest changes"
  - `route_summary`: th "{stops} สถานี · เปลี่ยนสาย {changes} ครั้ง", en "{stops} stops · {changes} changes"
  - `route_change_at`: th "เปลี่ยนสายที่ {station}", en "Change at {station}"
  - `route_ride`: th "นั่ง {line} {stops} สถานี", en "Ride {line} for {stops} stops"
  - `route_swap`: th "สลับต้นทางปลายทาง", en "Swap"
  - `route_clear`: th "ล้างเส้นทาง", en "Clear route"
  - `route_pick_destination`: th "เลือกสถานีปลายทาง", en "Pick a destination"
  - `route_pick_origin`: th "เลือกสถานีต้นทาง", en "Pick an origin"
  - `route_same_station`: th "ต้นทางและปลายทางเป็นสถานีเดียวกัน", en "Origin and destination are the same station"
  - `route_none`: th "ไม่พบเส้นทาง", en "No route found"
  - `route_block_not_open`: th "ยังไม่เปิดให้บริการ", en "Not open yet"
  - `route_block_suspended`: th "งดให้บริการชั่วคราว", en "Suspended"
  - `route_block_other_year`: th "หาเส้นทางได้เฉพาะเครือข่ายปัจจุบัน", en "Routing uses today's network"

- [ ] **Step 1: Write `route.test.ts`**: `todayBangkok(new Date("2026-11-29T18:00:00Z"))` → `"2026-11-30"`; `routeLockedForYear(null, 2026)` false, `(2026, 2026)` false, `(2004, 2026)` true; `routabilityReason` returns each of the four values for a matching input, `other_year` winning over `suspended`.
- [ ] **Step 2: Run, expect FAIL** (`bunx vitest run apps/web/lib/route.test.ts`).
- [ ] **Step 3: Implement** `route.ts` helpers, i18n keys, and the `page.tsx` slim segment prop (`segments: RouteSegment[]` on `HomeClient`, unused until Task 4; add it to the props type now).
- [ ] **Step 4: Run, expect PASS**, plus `bunx vitest run apps/web` (existing i18n tests may assert key parity between languages; both filled).
- [ ] **Step 5: Commit** `feat: route helpers, copy and slim segment data for the web app`

### Task 4: Route state, station panel buttons, route panel

**Files:**

- Create: `apps/web/lib/routeState.ts`
- Create: `apps/web/lib/routeState.test.ts`
- Create: `apps/web/components/RoutePanel.tsx`
- Modify: `apps/web/components/StationPanel.tsx` (props `onRouteFrom`, `onRouteTo`, `routeBlock: RouteBlock`)
- Modify: `apps/web/components/HomeClient.tsx`

**Interfaces:**

- Consumes: Task 1 `findRoute`, `buildRouteGraph`, `isRoutable`; Task 3 helpers.
- Produces:

  ```ts
  export interface RouteState {
    from: string | null;
    to: string | null;
    mode: RouteMode;
  }
  export type RouteAction =
    | { type: "from"; id: string }
    | { type: "to"; id: string }
    | { type: "swap" }
    | { type: "mode"; mode: RouteMode }
    | { type: "clear" };
  export function routeReducer(
    state: RouteState,
    action: RouteAction,
  ): RouteState;
  export const INITIAL_ROUTE: RouteState; // { from: null, to: null, mode: "stops" }
  export function isRouteActive(state: RouteState): boolean; // from !== null || to !== null
  ```

  `Map` (Task 5) consumes from `HomeClient`: `route: { segmentIds: string[]; stationIds: string[]; interchangeIds: string[]; endpointIds: string[] } | null`.

- [ ] **Step 1: Write `routeState.test.ts`**: `from` then `to` sets both; `swap` exchanges them; `mode` keeps ends; `clear` returns `from: null, to: null` but keeps `mode`; setting `from` to the current `to` is allowed (panel shows `route_same_station`). Extract the sheet-body choice into `sheetBody(query: string, route: RouteState, selectedId: string | null): "search" | "route" | "station" | "default"` in `routeState.ts` and test `selecting a station keeps the route`: `sheetBody("", {from:"A",to:"B",mode:"stops"}, "C")` → `"route"`; with no route → `"station"`; non-empty query → `"search"`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement**
  - `routeReducer` per the interface.
  - `HomeClient`: `useReducer(routeReducer, INITIAL_ROUTE)`; `routeGraph = useMemo(() => buildRouteGraph(stations, segments, todayBangkok()), [stations, segments])`; `route = useMemo(findRoute(...))` when both ends set and not locked. A `useEffect` dispatches `clear` when `routeLockedForYear` turns true.
  - Sheet body priority: search results, then `RoutePanel` while `isRouteActive`, then `StationPanel`, then default. Clicking a station on the map while a route is active and one end is empty fills that end; when both ends are set it opens nothing new (route panel stays). Clear returns to the previous station panel.
  - `StationPanel`: two buttons under the station header; disabled with the `route_block_*` text when `routeBlock !== null`; for `other_year` also show the existing `back_to_today` action wired to `setSelectedYear(null)`.
  - `RoutePanel`: from/to names (via `names()`), swap, mode toggle (two-button segmented control), `route_summary`, step list (`route_ride` per leg with `LineLogo`, `route_change_at` between legs), `route_clear`, and the `route_pick_*` / `route_same_station` / `route_none` states.
- [ ] **Step 4: Run** `bunx vitest run apps/web` and `bun run --filter=web typecheck`. Expected PASS, exit 0.
- [ ] **Step 5: Commit** `feat: pick origin and destination, show the route steps`

### Task 5: Map route layer and dimming

**Files:**

- Modify: `apps/web/components/Map.tsx`
- Modify: `apps/web/components/HomeClient.tsx` (pass `route` prop, `fitBounds` via existing `focus` pattern or a new `routeBounds` prop)

**Interfaces:**

- Consumes: the `route` prop shape from Task 4.

- [ ] **Step 1: Implement**
  - New source `route` (FeatureCollection) built from `networkGeoJson` features whose `id` is in `segmentIds` (LineStrings) or `stationIds` (Points), with a `role` property: `endpoint`, `interchange` or `via`.
  - Layers above `segments`/`stations`, below `station-selection`: `route-line` (feature `color`, width about 2x the base segment width), `route-stops` (circles; endpoint and interchange larger).
  - While `route` is non-null: `segments` line opacity and `stations`/label opacities drop to a dim value; restored when `route` is null. Re-apply after theme `setStyle` the same way existing layers are re-added (follow `addNetworkLayers` and the style-load guard that fixed `Style is not done loading`).
  - Fit the map to the route's bounding box with padding that clears the bottom sheet on phone.
- [ ] **Step 2: Verify in the browser**: `bun run --filter=web dev`, open the dev URL it prints, route `N8` → `S1`: route drawn, rest dimmed, both themes, phone width (375 px) sheet does not cover the route after fit. Move the year slider to 2004: route clears, buttons show the today-only reason.
- [ ] **Step 3: Commit** `feat: highlight the route on the map and dim the rest`

### Task 6: Docs and full verification

**Files:**

- Modify: `docs/FEATURES.md` (4.2 "Route planner" row: Status `Shipped`, notes "Fewest stops or fewest changes on today's network (SPEC 5.7 P1). Time-travel routing (P2) next", code `RoutePanel.tsx`, `network-graph/src/route.ts`; bump "Last reviewed" line)
- Modify: `README.md` (Roadmap Phase 5 row: route planner P1 shipped)
- Modify: `SPEC.md` (5.7 table: P1 status shipped)

- [ ] **Step 1: Edit the three docs.**
- [ ] **Step 2: Full CI-equivalent run**
      Run, in order: `bun run lint`, `bun run typecheck`, `bun run test`, `bun run data:build`, `bun run data:validate`, `bun run --filter=web build`, `bun run --filter=web check-bundle-size`.
      Expected: every command exits 0; bundle check reports under budget.
- [ ] **Step 3: Commit** `docs: mark route planner P1 shipped`
- [ ] **Step 4: Push and open PR** to `main` from `feat/route-planner` (`git push -u origin feat/route-planner`, `gh pr create`), then wait for the user's review. Do not merge.
