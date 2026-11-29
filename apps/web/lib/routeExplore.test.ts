import { describe, expect, it } from "vitest";
import type { Feature, LineString, Point } from "geojson";
import type { SettledNode } from "network-graph";
import { buildExploreFeatures } from "./routeExplore";

const point = (id: string, x: number): Feature<Point> => ({
  type: "Feature",
  properties: { id },
  geometry: { type: "Point", coordinates: [x, 13.75] },
});
const line = (id: string, color: string): Feature<LineString> => ({
  type: "Feature",
  properties: { id, color },
  geometry: {
    type: "LineString",
    coordinates: [
      [100.5, 13.75],
      [100.51, 13.75],
    ],
  },
});

const stations = new Map([
  ["A", point("A", 100.5)],
  ["B", point("B", 100.51)],
  ["C", point("C", 100.52)],
]);
const segments = new Map([
  ["A__B", line("A__B", "#ff0000")],
  ["B__C", line("B__C", "#ff0000")],
]);

const node = (
  station: string,
  line: string,
  segment: string | null,
  parent: string | null,
): SettledNode => ({ station, line, segment, parent, cost: [0, 0] });

const ids = (fs: Feature[]) => fs.map((f) => f.properties?.id as string);
const steps = (fs: Feature[]) => fs.map((f) => f.properties?.step as number);

describe("buildExploreFeatures", () => {
  it("orders features by settle and spaces steps over 0..1", () => {
    const fs = buildExploreFeatures(
      [
        node("A", "L1", null, null),
        node("B", "L1", "A__B", "A"),
        node("C", "L1", "B__C", "B"),
      ],
      segments,
      stations,
    );
    expect(ids(fs)).toEqual(["A", "A__B", "B", "B__C", "C"]);
    expect(steps(fs)).toEqual([0, 0.5, 0.5, 1, 1]);
    // Feature ids are the reveal order, for `setFeatureState`.
    expect(fs.map((f) => f.id)).toEqual([0, 1, 2, 3, 4]);
  });

  it("shows a station settled on two lines once, at its first settle", () => {
    const fs = buildExploreFeatures(
      [
        node("A", "L1", null, null),
        node("A", "L2", null, null),
        node("B", "L1", "A__B", "A"),
      ],
      segments,
      stations,
    );
    expect(ids(fs)).toEqual(["A", "A__B", "B"]);
    expect(fs[0]?.properties?.step).toBe(0);
  });

  it("gives a station reached by ride the line's color", () => {
    const fs = buildExploreFeatures(
      [node("A", "L1", null, null), node("B", "L1", "A__B", "A")],
      segments,
      stations,
    );
    const b = fs.find((f) => f.properties?.id === "B");
    expect(b?.properties?.explore_color).toBe("#ff0000");
    const a = fs.find((f) => f.properties?.id === "A");
    expect(a?.properties?.explore_color).toBeUndefined();
  });

  it("skips ids with no geometry and copes with one node", () => {
    expect(
      ids(
        buildExploreFeatures(
          [node("Z", "L1", "Y__Z", "Y")],
          segments,
          stations,
        ),
      ),
    ).toEqual([]);
    const one = buildExploreFeatures(
      [node("A", "L1", null, null)],
      segments,
      stations,
    );
    expect(steps(one)).toEqual([1]);
  });

  it("does not mutate the source features", () => {
    buildExploreFeatures(
      [node("A", "L1", null, null), node("B", "L1", "A__B", "A")],
      segments,
      stations,
    );
    expect(segments.get("A__B")?.properties).toEqual({
      id: "A__B",
      color: "#ff0000",
    });
  });
});
