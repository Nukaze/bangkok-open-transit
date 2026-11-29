// apps/web/lib/routeState.test.ts
import { describe, it, expect } from "vitest";
import type { RouteResult } from "network-graph";
import {
  INITIAL_ROUTE,
  isRouteActive,
  pickEnd,
  routeReducer,
  sheetBody,
  toMapRoute,
} from "./routeState";

describe("routeReducer", () => {
  it("sets both ends with from then to", () => {
    const s = routeReducer(
      routeReducer(INITIAL_ROUTE, { type: "from", id: "A" }),
      { type: "to", id: "B" },
    );
    expect(s).toEqual({ from: "A", to: "B", mode: "stops" });
  });

  it("swaps the ends", () => {
    const s = routeReducer(
      { from: "A", to: "B", mode: "stops" },
      { type: "swap" },
    );
    expect(s).toEqual({ from: "B", to: "A", mode: "stops" });
  });

  it("changes mode and keeps the ends", () => {
    const s = routeReducer(
      { from: "A", to: "B", mode: "stops" },
      { type: "mode", mode: "interchanges" },
    );
    expect(s).toEqual({ from: "A", to: "B", mode: "interchanges" });
  });

  it("clear drops the ends but keeps the mode", () => {
    const s = routeReducer(
      { from: "A", to: "B", mode: "interchanges" },
      { type: "clear" },
    );
    expect(s).toEqual({ from: null, to: null, mode: "interchanges" });
  });

  it("unset clears one end and keeps the other and the mode", () => {
    const s = routeReducer(
      { from: "A", to: "B", mode: "interchanges" },
      { type: "unset", end: "to" },
    );
    expect(s).toEqual({ from: "A", to: null, mode: "interchanges" });
    const t = routeReducer(s, { type: "unset", end: "from" });
    expect(t).toEqual({ from: null, to: null, mode: "interchanges" });
    expect(isRouteActive(t)).toBe(false);
  });

  it("an unset end is refilled by the next pick", () => {
    const s = routeReducer(
      { from: "A", to: "B", mode: "stops" },
      { type: "unset", end: "from" },
    );
    expect(pickEnd(s, "C", true).action).toEqual({ type: "from", id: "C" });
  });

  it("allows from to equal to (the panel explains it)", () => {
    const s = routeReducer(
      { from: null, to: "B", mode: "stops" },
      { type: "from", id: "B" },
    );
    expect(s.from).toBe("B");
    expect(s.to).toBe("B");
  });
});

describe("isRouteActive", () => {
  it("is active once either end is set", () => {
    expect(isRouteActive(INITIAL_ROUTE)).toBe(false);
    expect(isRouteActive({ ...INITIAL_ROUTE, from: "A" })).toBe(true);
    expect(isRouteActive({ ...INITIAL_ROUTE, to: "A" })).toBe(true);
  });
});

describe("sheetBody", () => {
  const active = { from: "A", to: "B", mode: "stops" as const };

  it("selecting a station keeps the route", () => {
    expect(sheetBody("", active, "C")).toBe("route");
  });

  it("shows the station when no route is active", () => {
    expect(sheetBody("", INITIAL_ROUTE, "C")).toBe("station");
  });

  it("shows the default sheet with nothing selected", () => {
    expect(sheetBody("", INITIAL_ROUTE, null)).toBe("default");
  });

  it("search wins over everything", () => {
    expect(sheetBody("siam", active, "C")).toBe("search");
  });

  it("treats a whitespace query as empty", () => {
    expect(sheetBody("   ", INITIAL_ROUTE, null)).toBe("default");
  });
});

describe("toMapRoute", () => {
  const result: RouteResult = {
    legs: [
      { line: "L1", stations: ["A", "B", "C"], segments: ["A__B", "B__C"] },
      { line: "L2", stations: ["C2", "D"], segments: ["C2__D"] },
      { line: "L3", stations: ["D2"], segments: [] },
    ],
    stops: 3,
    interchanges: 2,
  };

  it("collects segments in order and endpoints as [from, to]", () => {
    const m = toMapRoute(result, "A", "D2")!;
    expect(m.segmentIds).toEqual(["A__B", "B__C", "C2__D"]);
    expect(m.endpointIds).toEqual(["A", "D2"]);
  });

  it("collects all leg stations, deduped", () => {
    const m = toMapRoute(result, "A", "D2")!;
    expect(m.stationIds).toEqual(["A", "B", "C", "C2", "D", "D2"]);
  });

  it("marks both sides of every change, deduped", () => {
    const m = toMapRoute(result, "A", "D2")!;
    expect(m.interchangeIds).toEqual(["C", "C2", "D", "D2"]);
  });

  it("has no interchanges for a single leg", () => {
    const m = toMapRoute(
      { legs: result.legs.slice(0, 1), stops: 2, interchanges: 0 },
      "A",
      "C",
    )!;
    expect(m.interchangeIds).toEqual([]);
  });

  it("returns null when there are no legs (from === to)", () => {
    expect(toMapRoute({ legs: [], stops: 0, interchanges: 0 }, "A", "A")).toBe(
      null,
    );
  });
});

describe("pickEnd", () => {
  it("fills the empty origin with a routable station", () => {
    expect(pickEnd({ from: null, to: "B", mode: "stops" }, "A", true)).toEqual({
      action: { type: "from", id: "A" },
      blocked: false,
    });
  });

  it("fills the empty destination when the origin is set", () => {
    expect(pickEnd({ from: "A", to: null, mode: "stops" }, "B", true)).toEqual({
      action: { type: "to", id: "B" },
      blocked: false,
    });
  });

  it("refuses a non-routable station and reports it blocked", () => {
    expect(pickEnd({ from: "A", to: null, mode: "stops" }, "X", false)).toEqual(
      { action: null, blocked: true },
    );
  });

  it("does nothing when both ends are set", () => {
    expect(pickEnd({ from: "A", to: "B", mode: "stops" }, "C", true)).toEqual({
      action: null,
      blocked: false,
    });
    expect(pickEnd({ from: "A", to: "B", mode: "stops" }, "C", false)).toEqual({
      action: null,
      blocked: false,
    });
  });
});
