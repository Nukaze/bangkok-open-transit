// apps/web/lib/routeState.ts
import type { RouteMode, RouteResult, SettledNode } from "network-graph";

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
  | { type: "unset"; end: "from" | "to" }
  | { type: "clear" };

export const INITIAL_ROUTE: RouteState = {
  from: null,
  to: null,
  mode: "stops",
};

export function routeReducer(
  state: RouteState,
  action: RouteAction,
): RouteState {
  switch (action.type) {
    // from === to is allowed on purpose: the panel explains it with
    // `route_same_station` instead of the picker silently refusing a tap.
    case "from":
      return { ...state, from: action.id };
    case "to":
      return { ...state, to: action.id };
    case "swap":
      return { ...state, from: state.to, to: state.from };
    case "mode":
      return { ...state, mode: action.mode };
    // One end only, from its row's bin: the other end stays, and the next
    // map tap or search pick fills the gap (`pickEnd`).
    case "unset":
      return { ...state, [action.end]: null };
    // Mode is a preference, not part of the trip, so it survives a clear.
    case "clear":
      return { ...state, from: null, to: null };
  }
}

export function isRouteActive(state: RouteState): boolean {
  return state.from !== null || state.to !== null;
}

// A selected station does not replace the route panel: tapping stations to
// fill the two ends must not throw the half-built route away.
export function sheetBody(
  query: string,
  route: RouteState,
  selectedId: string | null,
): "search" | "route" | "station" | "default" {
  if (query.trim()) return "search";
  if (isRouteActive(route)) return "route";
  if (selectedId !== null) return "station";
  return "default";
}

export interface MapRoute {
  segmentIds: string[];
  stationIds: string[];
  interchangeIds: string[];
  endpointIds: string[];
  /** Nodes the search settled, in order; replayed as the exploration wave. */
  explored?: readonly SettledNode[];
}

export function toMapRoute(
  result: RouteResult,
  from: string,
  to: string,
): MapRoute | null {
  const { legs } = result;
  // From === To yields no legs; highlighting nothing would only dim the map.
  if (legs.length === 0) return null;
  const stationIds = new Set<string>();
  const interchangeIds = new Set<string>();
  const segmentIds: string[] = [];
  legs.forEach((leg, i) => {
    for (const id of leg.stations) stationIds.add(id);
    segmentIds.push(...leg.segments);
    // Both sides of a change are marked: an in-station walk between two
    // interchange-group stations has a different id on each side.
    const first = leg.stations.at(0);
    const last = leg.stations.at(-1);
    if (i > 0 && first !== undefined) interchangeIds.add(first);
    if (i < legs.length - 1 && last !== undefined) interchangeIds.add(last);
  });
  return {
    segmentIds,
    stationIds: [...stationIds],
    interchangeIds: [...interchangeIds],
    endpointIds: [from, to],
  };
}

// Which end a map or search pick fills while a route is being built. A
// non-routable station never becomes an end: the sheet shows the route panel,
// so the guarded StationPanel buttons are not there to stop it.
export function pickEnd(
  state: RouteState,
  id: string,
  routable: boolean,
): { action: RouteAction | null; blocked: boolean } {
  if (state.from !== null && state.to !== null) {
    return { action: null, blocked: false };
  }
  if (!routable) return { action: null, blocked: true };
  return {
    action: state.from === null ? { type: "from", id } : { type: "to", id },
    blocked: false,
  };
}
