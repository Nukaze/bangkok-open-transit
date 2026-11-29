import { describe, expect, it } from "vitest";
import type { Position } from "geo-utils";
import { buildRoutePath, drawRoutePath } from "./routeDraw";

// Three stations on a straight east-west run, ~1.1 km apart at Bangkok's
// latitude, so fractions of the drawn length are easy to reason about.
const A: Position = [100.5, 13.75];
const B: Position = [100.51, 13.75];
const C: Position = [100.52, 13.75];

const lines = new Map<string, Position[]>([
  ["A__B", [A, B]],
  ["B__C", [B, C]],
]);
const stations = new Map<string, Position>([
  ["A", A],
  ["B", B],
  ["C", C],
]);

describe("buildRoutePath", () => {
  it("keeps stored direction when riding from -> to", () => {
    const path = buildRoutePath(["A__B", "B__C"], "A", lines, stations);
    expect(path.pieces.map((p) => p.coords)).toEqual([
      [A, B],
      [B, C],
    ]);
    expect(path.stationAt.get("A")).toBe(0);
    expect(path.stationAt.get("C")).toBeCloseTo(path.total, 6);
  });

  it("reverses segments ridden against their stored direction", () => {
    const path = buildRoutePath(["B__C", "A__B"], "C", lines, stations);
    expect(path.pieces.map((p) => p.coords)).toEqual([
      [C, B],
      [B, A],
    ]);
    expect(path.stationAt.get("C")).toBe(0);
    expect(path.stationAt.get("A")).toBeCloseTo(path.total, 6);
  });

  it("skips a segment with no geometry instead of throwing", () => {
    const path = buildRoutePath(["A__B", "X__Y"], "A", lines, stations);
    expect(path.pieces).toHaveLength(1);
  });

  it("is empty for a walk-only route", () => {
    const path = buildRoutePath([], "A", lines, stations);
    expect(path.pieces).toEqual([]);
    expect(path.total).toBe(0);
  });
});

describe("drawRoutePath", () => {
  const path = buildRoutePath(["A__B", "B__C"], "A", lines, stations);

  it("draws nothing at 0 and everything at 1", () => {
    expect(drawRoutePath(path, 0).pieces).toEqual([]);
    const full = drawRoutePath(path, 1);
    expect(full.pieces.map((p) => p.coords)).toEqual([
      [A, B],
      [B, C],
    ]);
    expect([...full.reached].sort()).toEqual(["A", "B", "C"]);
  });

  it("cuts the piece in progress at the drawn distance", () => {
    const half = drawRoutePath(path, 0.75);
    expect(half.pieces).toHaveLength(2);
    const tip = half.pieces[1]!.coords.at(-1)!;
    expect(tip[0]).toBeCloseTo(100.515, 4);
    expect(tip[1]).toBeCloseTo(13.75, 6);
    expect([...half.reached].sort()).toEqual(["A", "B"]);
  });

  it("clamps fractions outside 0..1", () => {
    expect(drawRoutePath(path, -1).pieces).toEqual([]);
    expect(drawRoutePath(path, 2).pieces).toHaveLength(2);
  });
});
