# Reference route planner (SPEC 5.7, step P1) - design

Status: approved in conversation 2026-11-29. Scope: P1 only, current network.

## Intent

Let a user pick an origin station A and a destination station B, then see the
route highlighted on the map with the rest of the network dimmed. The user
chooses between two optimisation modes: **fewest stops** and **fewest
interchanges**.

Why: it is the most requested kind of interaction on a transit map, and it
proves the dataset's graph (lines, segments, interchange groups) is complete
and correct. It is a reference planner (SPEC 5.7), not a production journey
planner (SPEC 5 non-goal).

## Goals

- Pick A and B from the station panel.
- Two modes: fewest stops, fewest interchanges. Toggle without re-picking.
- Highlight the route, dim everything else, mark interchange stations.
- Step list in the panel: board line X at A, ride N stops, change to line Y at
  station S, ..., arrive at B.
- Works on the phone bottom sheet and on desktop.

## Non-goals (this iteration)

- Time-travel routing (P2). Routing uses today's network only.
- Travel time, fares, walking time (P3, P4). No numbers in minutes or baht.
- Alternative routes list. One best route per mode.
- Origin/destination search boxes (a separate route mode). Can be added later
  and reuse the same route panel.
- `?from=&to=` permalinks.

## Anti-goals

- A route that passes through a station that is not open today.
- A route shown on top of a map that displays a different year.
- Any server call. Routing stays in the browser; the public plane stays static
  (CLAUDE.md 2.4).
- Growing `network.json` (no precomputed routes).

## Constraints

- Graph logic lives in `packages/network-graph` and has Vitest tests
  (CLAUDE.md 6, testing priority 2).
- Types come from `packages/schema`; no local entity shapes.
- Performance budget: first load < 300 KB compressed. The router is a small
  pure function; no new dependency.
- `status` is derived at build time; the client reads it, never recomputes it.

## Data facts relied on (verified against `apps/web/public/network.json`)

- 192 stations, 187 segments, 10 lines.
- Segments are stored one direction (`from_station` -> `to_station`); routing
  treats them as undirected.
- 16 interchange groups after `data/overrides` merge, all members
  `operational`. 13 link two stations; `SIAM` (CEN), `TAO_POON` (BL10) are
  one station served by two lines. `RN01` is also served by two lines and
  sits in `BANG_SUE` with BL11.
- A station's lines come from `validity[].line`.

## Approaches considered

| Approach                                                 | Verdict                                                                  |
| -------------------------------------------------------- | ------------------------------------------------------------------------ |
| Node = (station, line), Dijkstra with lexicographic cost | **Chosen.** SPEC 5.7 model; interchanges are explicit, costed edges      |
| Precompute all pairs at build time                       | Rejected: ~36,864 pairs bloat the payload, breaks budget and time travel |
| Node = station only, BFS                                 | Rejected: cannot count interchanges correctly                            |

UI entry point, chosen by the user: buttons in `StationPanel` ("Route from
here" / "Route to here"). Rejected for now: a separate route mode with two
search boxes (more new UI, clashes with the existing search on phone).

## Design

### Graph (`packages/network-graph/src/route.ts`)

- **Current network filter.** A station is routable when `status` is
  `operational` or `trial`. A (station, line) node exists when the station is
  routable and has a validity window for that line valid today. A segment is
  an edge when its own validity is valid today and both end nodes exist.
  `suspended` and everything not yet open are excluded.
- **Nodes:** `${stationId}|${lineId}`.
- **Ride edge:** between the two (station, line) nodes of a segment, both
  directions. Cost `(stops: 1, interchanges: 0)`.
- **Interchange edge:** between every pair of nodes that are either the same
  station on different lines, or different stations in the same
  `interchange_group`. Cost `(stops: 0, interchanges: 1)`.
  A walk between two stations of the same line in one group (none today) is
  not an interchange; skip it.
- **Search:** Dijkstra over cost tuples compared lexicographically.
  - fewest stops: `(stops, interchanges)`
  - fewest interchanges: `(interchanges, stops)`
- Multi-source / multi-target: start from every node of A, finish at the
  first node of B popped. Leading and trailing interchange edges are therefore
  never counted.
- Ties after both keys: deterministic (stable ordering by node id), so tests
  are not flaky.
- **Output:** `RouteResult = { legs: Leg[]; stops: number; interchanges: number }`
  where a `Leg` is `{ line: string; stations: string[] }` (ordered, first and
  last inclusive) and the walk between legs is implied by consecutive legs. No
  route found returns `null`.
- **API:** `buildRouteGraph(stations, segments, date)` once, then
  `findRoute(graph, fromId, toId, mode)`. `date` is today in Asia/Bangkok, so
  P2 later only passes another date.

### Tests (`route.test.ts`)

Small fixture networks plus one test against the real `network.json`:

- same line, A to B: one leg, 0 interchanges
- same station shared by two lines (CEN): change counts as 1 interchange
- cross-station group (Asok E4 to Sukhumvit BL22) counts as 1 interchange
- the two modes disagree on a fixture built to make them disagree
- excluded stations (planned, suspended) are never on a route
- A == B, unknown id, disconnected network: defined results (empty / null)
- real data: every pair of routable stations has a route (network is
  connected today); asserts the dataset, not just the code

### Web (`apps/web`)

- **State in `HomeClient`:** `routeFrom`, `routeTo` (station ids),
  `routeMode` (`stops` default). Route computed with `useMemo` from the graph,
  which is built once from today's network.
- **StationPanel:** two buttons. Disabled with a reason when the station is
  not routable ("Not open yet" / "Suspended"). Picking the second end opens
  the route panel.
- **RoutePanel (new):** from and to, swap button, mode toggle, totals
  (N stops, M interchanges), step list, clear button. Replaces the station
  panel in the sheet body while a route is active.
- **Map:** new GeoJSON source and line layer for the route segments (line
  colors, thicker), circles for A, B and interchange stations. Base
  `segments`, `stations` and label layers dim via paint opacity while a route
  is active; restored on clear. Map fits bounds to the route.
- **Year slider:** when the selected year is not today (`selectedYear !== null`
  and not the current year), the route is cleared and the buttons are disabled
  with "Routing uses today's network" plus a back-to-today action.
- **Line filter:** the route ignores the line filter; routing is about the
  real network, the filter is a display preference. The route layer draws
  even over hidden lines. (Builder's call, revisit if it feels wrong.)
- **i18n:** all new copy in the Thai/English dictionary.
- **FEATURES.md:** move "Route planner" from Idea to Shipped (P1, current
  network only) in the same PR.

## Left to the builder

- Exact visual styling of the route layer and dim level, matching both themes.
- Component split inside `RoutePanel`.
- Wording of step list copy, within the i18n system.
- Whether the step list collapses intermediate stations.

## Next steps (not this PR)

- P2: pass the slider date into `buildRouteGraph`, remove the year lock.
- Origin/destination search mode reusing `RoutePanel`.
- `?from=&to=&mode=` permalinks.
