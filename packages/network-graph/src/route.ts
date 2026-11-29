import type { Segment, Station } from "schema";
import { filterAsOf } from "./temporal";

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

interface RouteNode {
  key: string;
  station: string;
  line: string;
}

interface RouteEdge {
  to: string;
  // Segment id for a ride edge, null for an interchange edge.
  segment: string | null;
}

export interface RouteGraph {
  readonly nodes: Map<string, RouteNode>;
  readonly edges: Map<string, RouteEdge[]>;
  readonly nodesByStation: Map<string, string[]>;
}

export type Cost = [number, number];

const nodeKey = (station: string, line: string) => `${station}|${line}`;

// Trial service carries passengers, so it is routable; planned or suspended
// stations are not.
const ROUTABLE_STATUSES = new Set<RouteStation["status"]>([
  "operational",
  "trial",
]);

export function buildRouteGraph(
  stations: RouteStation[],
  segments: RouteSegment[],
  date: string,
): RouteGraph {
  const nodes = new Map<string, RouteNode>();
  const nodesByStation = new Map<string, string[]>();
  const edges = new Map<string, RouteEdge[]>();
  const groups = new Map<string, string[]>();

  for (const station of stations) {
    if (!ROUTABLE_STATUSES.has(station.status)) continue;
    // filterAsOf filters entities, so wrap each window to reuse its date rule.
    const windows = filterAsOf(
      station.validity.map((w) => ({ ...w, validity: [w] })),
      date,
    );
    for (const window of windows) {
      const key = nodeKey(station.id, window.line);
      if (nodes.has(key)) continue;
      nodes.set(key, { key, station: station.id, line: window.line });
      edges.set(key, []);
      const list = nodesByStation.get(station.id) ?? [];
      list.push(key);
      nodesByStation.set(station.id, list);
      if (station.interchange_group) {
        const members = groups.get(station.interchange_group) ?? [];
        members.push(key);
        groups.set(station.interchange_group, members);
      }
    }
  }

  const seen = new Set<string>();
  const connect = (a: string, b: string, segment: string | null) => {
    const id = `${a}>${b}`;
    if (seen.has(id)) return;
    seen.add(id);
    edges.get(a)!.push({ to: b, segment });
  };

  for (const segment of filterAsOf(segments, date)) {
    const a = nodeKey(segment.from_station, segment.line);
    const b = nodeKey(segment.to_station, segment.line);
    if (!nodes.has(a) || !nodes.has(b)) continue;
    connect(a, b, segment.id);
    connect(b, a, segment.id);
  }

  // A station on two lines and a group of stations share the same rule: any
  // two nodes on different lines are linked. Same-line pairs get no edge, and
  // `seen` dedupes a pair reachable by both routes.
  const linkAll = (keys: string[]) => {
    for (const a of keys) {
      for (const b of keys) {
        if (a !== b && nodes.get(a)!.line !== nodes.get(b)!.line)
          connect(a, b, null);
      }
    }
  };
  for (const keys of nodesByStation.values()) linkAll(keys);
  for (const keys of groups.values()) linkAll(keys);

  return { nodes, edges, nodesByStation };
}

export function isRoutable(graph: RouteGraph, stationId: string): boolean {
  return graph.nodesByStation.has(stationId);
}

const compare = (a: Cost, b: Cost) => a[0] - b[0] || a[1] - b[1];

/**
 * One node fixed by the search, in the order Dijkstra settled it. Each entry
 * is final when recorded, so the entries form the shortest-path tree grown so
 * far: `parent` always appears earlier in the trace.
 */
export interface SettledNode {
  station: string;
  line: string;
  /** Segment ridden into this node; null for a seed or an interchange walk. */
  segment: string | null;
  /** Station of the node this one was reached from; null for a seed. */
  parent: string | null;
  cost: Cost;
}

export interface RouteExploration {
  result: RouteResult | null;
  settled: SettledNode[];
}

export function findRoute(
  graph: RouteGraph,
  fromId: string,
  toId: string,
  mode: RouteMode,
): RouteResult | null {
  return search(graph, fromId, toId, mode, null);
}

/**
 * Same search as `findRoute`, plus every node it settled on the way, so the
 * map can replay how far the search had to look before it found the route.
 */
export function exploreRoute(
  graph: RouteGraph,
  fromId: string,
  toId: string,
  mode: RouteMode,
): RouteExploration {
  const settled: SettledNode[] = [];
  const result = search(graph, fromId, toId, mode, settled);
  return { result, settled };
}

function search(
  graph: RouteGraph,
  fromId: string,
  toId: string,
  mode: RouteMode,
  trace: SettledNode[] | null,
): RouteResult | null {
  if (!isRoutable(graph, fromId) || !isRoutable(graph, toId)) return null;
  if (fromId === toId) return { legs: [], stops: 0, interchanges: 0 };

  // The mode picks which count is minimised first; the other breaks ties.
  const rideCost: Cost = mode === "stops" ? [1, 0] : [0, 1];
  const changeCost: Cost = mode === "stops" ? [0, 1] : [1, 0];

  const dist = new Map<string, Cost>();
  const prev = new Map<string, { from: string; segment: string | null }>();
  const done = new Set<string>();
  for (const key of graph.nodesByStation.get(fromId)!) dist.set(key, [0, 0]);

  // Linear-scan Dijkstra: the graph is a few hundred nodes. Ties on cost go to
  // the smaller node key so the result does not depend on input order.
  for (;;) {
    let current: string | null = null;
    for (const [key, cost] of dist) {
      if (done.has(key)) continue;
      if (current === null) {
        current = key;
        continue;
      }
      const c = compare(cost, dist.get(current)!);
      if (c < 0 || (c === 0 && key < current)) current = key;
    }
    if (current === null) return null;
    done.add(current);
    const node = graph.nodes.get(current)!;
    const base = dist.get(current)!;
    // Recorded on settle, not on relax: a relaxed edge can still be
    // superseded, a settled one cannot.
    if (trace) {
      const via = prev.get(current);
      trace.push({
        station: node.station,
        line: node.line,
        segment: via?.segment ?? null,
        parent: via ? graph.nodes.get(via.from)!.station : null,
        cost: [base[0], base[1]],
      });
    }
    if (node.station === toId) return buildResult(graph, prev, current);

    for (const edge of graph.edges.get(current)!) {
      if (done.has(edge.to)) continue;
      const step = edge.segment === null ? changeCost : rideCost;
      const next: Cost = [base[0] + step[0], base[1] + step[1]];
      const known = dist.get(edge.to);
      if (!known || compare(next, known) < 0) {
        dist.set(edge.to, next);
        prev.set(edge.to, { from: current, segment: edge.segment });
      }
    }
  }
}

function buildResult(
  graph: RouteGraph,
  prev: Map<string, { from: string; segment: string | null }>,
  last: string,
): RouteResult {
  // Walk predecessor links back to a seed, keeping the edge used to enter
  // each node, then replay forwards.
  const path: { key: string; via: string | null | undefined }[] = [];
  for (let key: string | undefined = last; key; key = prev.get(key)?.from) {
    path.push({ key, via: prev.get(key)?.segment });
  }
  path.reverse();

  const legs: RouteLeg[] = [];
  let stops = 0;
  for (const { key, via } of path) {
    const node = graph.nodes.get(key)!;
    // Seed (via undefined) or interchange edge (via null) opens a new leg.
    if (via === undefined || via === null) {
      legs.push({ line: node.line, stations: [node.station], segments: [] });
      continue;
    }
    const leg = legs[legs.length - 1]!;
    leg.stations.push(node.station);
    leg.segments.push(via);
    stops++;
  }
  return { legs, stops, interchanges: legs.length - 1 };
}
