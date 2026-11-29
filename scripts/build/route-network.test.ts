import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { StationSchema, LineSchema, SegmentSchema } from "schema";
import type { Station } from "schema";
import {
  buildRouteGraph,
  findRoute,
  isRoutable,
  type RouteStation,
} from "network-graph";
import { assembleNetwork } from "./assemble";

// Mirrors scripts/build/index.ts: committed source entities with
// data/overrides merged on top, then assembled so `status` is derived.
function readDir(dir: string): unknown[] {
  const url = new URL(`../../data/${dir}/`, import.meta.url);
  return readdirSync(url)
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(readFileSync(new URL(f, url), "utf-8")) as unknown);
}

const overrideById = new Map(
  readDir("overrides").map((raw) => {
    const o = raw as { id: string } & Record<string, unknown>;
    return [o.id, o] as const;
  }),
);
const withOverrides = <T extends { id: string }>(entities: T[]): T[] =>
  entities.map((e) => ({ ...e, ...(overrideById.get(e.id) ?? {}) }));

const sourceStations = withOverrides(
  readDir("source/stations").map((raw) => StationSchema.parse(raw)),
);
const lines = withOverrides(
  readDir("source/lines").map((raw) => LineSchema.parse(raw)),
);
const segments = withOverrides(
  readDir("source/segments").map((raw) => SegmentSchema.parse(raw)),
);

const { network } = assembleNetwork(sourceStations, lines, segments);
const stations = (network as { stations: (Station & RouteStation)[] }).stations;

const graph = buildRouteGraph(stations, segments, "2026-11-29");
const routableIds = stations
  .map((s) => s.id)
  .filter((id) => isRoutable(graph, id));

describe("routing over the real network", () => {
  it("has routable stations to test", () => {
    expect(routableIds.length).toBeGreaterThan(0);
  });

  it("every routable pair has a route", () => {
    const unreachable: string[] = [];
    // Unordered pairs: ordered pairs took >10 s, and ride/interchange edges
    // are bidirectional so a route exists A->B iff it exists B->A.
    for (const [i, from] of routableIds.entries()) {
      for (const to of routableIds.slice(i + 1)) {
        if (findRoute(graph, from, to, "stops") === null) {
          unreachable.push(`${from} -> ${to}`);
        }
      }
    }
    expect(unreachable).toEqual([]);
  }, 60_000);

  it("Mo Chit to Chatuchak Park is a walk-only change", () => {
    const route = findRoute(graph, "N8", "BL13", "interchanges");
    expect(route).not.toBeNull();
    expect(route!.legs).toHaveLength(2);
    expect(route!.stops).toBe(0);
    expect(route!.interchanges).toBe(1);
  });

  it("Siam is one change between BTS lines", () => {
    const route = findRoute(graph, "N1", "S1", "stops");
    expect(route).not.toBeNull();
    expect(route!.interchanges).toBe(1);
    expect(route!.legs[0]!.stations.at(-1)).toBe("CEN");
    expect(route!.legs[1]!.stations[0]).toBe("CEN");
  });

  it("no route touches a non-routable station", () => {
    // Deterministic stride sample so a failure reproduces.
    const n = routableIds.length;
    for (let i = 0; i < 50; i++) {
      const from = routableIds[(i * 7) % n]!;
      const to = routableIds[(i * 13 + 5) % n]!;
      if (from === to) continue;
      const route = findRoute(graph, from, to, "stops");
      expect(route, `${from} -> ${to}`).not.toBeNull();
      for (const leg of route!.legs) {
        for (const id of leg.stations) {
          expect(isRoutable(graph, id), `${from} -> ${to} via ${id}`).toBe(
            true,
          );
        }
      }
    }
  });
});
