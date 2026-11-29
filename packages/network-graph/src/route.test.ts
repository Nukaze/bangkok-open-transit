import { describe, expect, it } from "vitest";
import {
  buildRouteGraph,
  exploreRoute,
  findRoute,
  isRoutable,
  type RouteSegment,
  type RouteStation,
} from "./route";

const DATE = "2026-11-29";

function st(
  id: string,
  lines: string[],
  opts: Partial<Pick<RouteStation, "status" | "interchange_group">> = {},
): RouteStation {
  return {
    id,
    status: opts.status ?? "operational",
    interchange_group: opts.interchange_group ?? null,
    validity: lines.map((line) => ({ line, from: "2000-01-01", to: null })),
  };
}

function seg(
  from: string,
  to: string,
  line: string,
  to_date: string | null = null,
): RouteSegment {
  return {
    id: `${from}__${to}`,
    line,
    from_station: from,
    to_station: to,
    validity: [{ from: "2000-01-01", to: to_date }],
  };
}

const graphOf = (stations: RouteStation[], segments: RouteSegment[]) =>
  buildRouteGraph(stations, segments, DATE);

describe("findRoute", () => {
  const lineA = [st("A", ["L1"]), st("B", ["L1"]), st("C", ["L1"])];
  const lineSegs = [seg("A", "B", "L1"), seg("B", "C", "L1")];

  it("same line", () => {
    const r = findRoute(graphOf(lineA, lineSegs), "A", "C", "stops");
    expect(r).toEqual({
      legs: [
        { line: "L1", stations: ["A", "B", "C"], segments: ["A__B", "B__C"] },
      ],
      stops: 2,
      interchanges: 0,
    });
  });

  it("reverse direction", () => {
    const r = findRoute(graphOf(lineA, lineSegs), "C", "A", "stops");
    expect(r?.legs).toHaveLength(1);
    expect(r?.legs[0]?.stations).toEqual(["C", "B", "A"]);
    expect(r?.legs[0]?.segments).toEqual(["B__C", "A__B"]);
  });

  it("shared station interchange", () => {
    const g = graphOf(
      [st("A", ["L1"]), st("X", ["L1", "L2"]), st("B", ["L2"])],
      [seg("A", "X", "L1"), seg("X", "B", "L2")],
    );
    const r = findRoute(g, "A", "B", "stops");
    expect(r?.legs.map((l) => l.line)).toEqual(["L1", "L2"]);
    expect(r?.interchanges).toBe(1);
    expect(r?.stops).toBe(2);
  });

  it("group interchange", () => {
    const g = graphOf(
      [
        st("A", ["L1"]),
        st("P", ["L1"], { interchange_group: "G" }),
        st("Q", ["L2"], { interchange_group: "G" }),
        st("B", ["L2"]),
      ],
      [seg("A", "P", "L1"), seg("Q", "B", "L2")],
    );
    const r = findRoute(g, "A", "B", "stops");
    expect(r?.legs).toHaveLength(2);
    expect(r?.legs[0]?.stations.at(-1)).toBe("P");
    expect(r?.legs[1]?.stations[0]).toBe("Q");
    expect(r?.interchanges).toBe(1);
  });

  it("does not link two stations of one line in the same group", () => {
    const g = graphOf(
      [
        st("A", ["L1"], { interchange_group: "G" }),
        st("B", ["L1"], { interchange_group: "G" }),
      ],
      [],
    );
    expect(findRoute(g, "A", "B", "stops")).toBeNull();
  });

  describe("modes", () => {
    const stations = [
      st("A", ["L1", "L2"]),
      st("B", ["L1"]),
      st("C", ["L1"]),
      st("D", ["L1"]),
      st("E", ["L1", "L3"]),
      st("F", ["L2", "L3"]),
    ];
    const segments = [
      seg("A", "B", "L1"),
      seg("B", "C", "L1"),
      seg("C", "D", "L1"),
      seg("D", "E", "L1"),
      seg("A", "F", "L2"),
      seg("F", "E", "L3"),
    ];

    it("modes disagree", () => {
      const g = graphOf(stations, segments);
      const fewStops = findRoute(g, "A", "E", "stops");
      expect(fewStops?.legs.map((l) => l.line)).toEqual(["L2", "L3"]);
      expect(fewStops?.stops).toBe(2);
      const fewChanges = findRoute(g, "A", "E", "interchanges");
      expect(fewChanges?.legs.map((l) => l.line)).toEqual(["L1"]);
      expect(fewChanges?.stops).toBe(4);
      expect(fewChanges?.interchanges).toBe(0);
    });
  });

  it("tie break in stops mode", () => {
    // Both routes A->E cost 2 stops; via F needs a change, via D does not.
    const g = graphOf(
      [
        st("A", ["L1", "L2"]),
        st("D", ["L1"]),
        st("E", ["L1", "L3"]),
        st("F", ["L2", "L3"]),
      ],
      [
        seg("A", "F", "L2"),
        seg("F", "E", "L3"),
        seg("A", "D", "L1"),
        seg("D", "E", "L1"),
      ],
    );
    const r = findRoute(g, "A", "E", "stops");
    expect(r?.stops).toBe(2);
    expect(r?.interchanges).toBe(0);
    expect(r?.legs[0]?.stations).toEqual(["A", "D", "E"]);
  });

  it("no leading interchange", () => {
    const g = graphOf(
      [st("X", ["L1", "L2"]), st("B", ["L2"]), st("Y", ["L1"])],
      [seg("X", "Y", "L1"), seg("X", "B", "L2")],
    );
    const r = findRoute(g, "X", "B", "stops");
    expect(r?.legs).toHaveLength(1);
    expect(r?.legs[0]?.line).toBe("L2");
    expect(r?.interchanges).toBe(0);
  });

  it("excludes non-routable", () => {
    const g = graphOf(
      [
        st("A", ["L1"]),
        st("B", ["L1"], { status: "planned" }),
        st("C", ["L1"]),
      ],
      lineSegs,
    );
    expect(findRoute(g, "A", "C", "stops")).toBeNull();
    expect(isRoutable(g, "B")).toBe(false);
    expect(isRoutable(g, "A")).toBe(true);
  });

  it("excludes expired segment", () => {
    const g = graphOf(
      [st("A", ["L1"]), st("B", ["L1"])],
      [seg("A", "B", "L1", "2020-01-01")],
    );
    expect(findRoute(g, "A", "B", "stops")).toBeNull();
  });

  it("A == B", () => {
    const g = graphOf(lineA, lineSegs);
    expect(findRoute(g, "A", "A", "stops")).toEqual({
      legs: [],
      stops: 0,
      interchanges: 0,
    });
  });

  it("unknown id", () => {
    const g = graphOf(lineA, lineSegs);
    expect(findRoute(g, "A", "NOPE", "stops")).toBeNull();
    expect(findRoute(g, "NOPE", "A", "stops")).toBeNull();
    expect(isRoutable(g, "NOPE")).toBe(false);
  });

  it("deterministic", () => {
    const stations = [
      st("A", ["L1", "L2"]),
      st("M", ["L1"]),
      st("N", ["L2"]),
      st("E", ["L1", "L2"]),
    ];
    const segments = [
      seg("A", "M", "L1"),
      seg("M", "E", "L1"),
      seg("A", "N", "L2"),
      seg("N", "E", "L2"),
    ];
    const first = findRoute(graphOf(stations, segments), "A", "E", "stops");
    for (let i = 0; i < 5; i++) {
      expect(findRoute(graphOf(stations, segments), "A", "E", "stops")).toEqual(
        first,
      );
    }
    const reversed = findRoute(
      graphOf([...stations].reverse(), [...segments].reverse()),
      "A",
      "E",
      "stops",
    );
    expect(reversed).toEqual(first);
  });
});

describe("exploreRoute", () => {
  const stations = [
    st("A", ["L1", "L2"]),
    st("B", ["L1"]),
    st("C", ["L1"]),
    st("D", ["L1"]),
    st("E", ["L1", "L3"]),
    st("F", ["L2", "L3"]),
  ];
  const segments = [
    seg("A", "B", "L1"),
    seg("B", "C", "L1"),
    seg("C", "D", "L1"),
    seg("D", "E", "L1"),
    seg("A", "F", "L2"),
    seg("F", "E", "L3"),
  ];
  const g = graphOf(stations, segments);
  const cmp = (a: [number, number], b: [number, number]) =>
    a[0] - b[0] || a[1] - b[1];

  for (const mode of ["stops", "interchanges"] as const) {
    it(`returns the same result as findRoute (${mode})`, () => {
      expect(exploreRoute(g, "A", "E", mode).result).toEqual(
        findRoute(g, "A", "E", mode),
      );
    });

    it(`settles in non-decreasing cost and ends at the destination (${mode})`, () => {
      const { settled } = exploreRoute(g, "A", "E", mode);
      for (let i = 1; i < settled.length; i++) {
        expect(cmp(settled[i - 1]!.cost, settled[i]!.cost)).toBeLessThanOrEqual(
          0,
        );
      }
      expect(settled.at(-1)?.station).toBe("E");
    });

    it(`forms a tree: every parent was settled earlier (${mode})`, () => {
      const { settled } = exploreRoute(g, "A", "E", mode);
      const seen = new Set<string>();
      for (const node of settled) {
        if (node.parent === null) {
          expect(node.station).toBe("A");
          expect(node.cost).toEqual([0, 0]);
          expect(node.segment).toBeNull();
        } else {
          expect(seen.has(node.parent)).toBe(true);
        }
        seen.add(node.station);
      }
    });
  }

  it("starts with the origin's seed nodes", () => {
    const { settled } = exploreRoute(g, "A", "E", "stops");
    expect(settled.slice(0, 2).map((n) => [n.station, n.line])).toEqual([
      ["A", "L1"],
      ["A", "L2"],
    ]);
  });

  it("records the ridden segment for ride edges only", () => {
    const { settled } = exploreRoute(g, "A", "E", "stops");
    const b = settled.find((n) => n.station === "B");
    expect(b).toMatchObject({ segment: "A__B", parent: "A", line: "L1" });
    // F|L3 is entered by walking across F, so it carries no segment.
    const fL3 = settled.find((n) => n.station === "F" && n.line === "L3");
    expect(fL3).toMatchObject({ segment: null, parent: "F" });
  });

  it("is deterministic across input order", () => {
    const first = exploreRoute(g, "A", "E", "stops").settled;
    const reversed = exploreRoute(
      graphOf([...stations].reverse(), [...segments].reverse()),
      "A",
      "E",
      "stops",
    ).settled;
    expect(reversed).toEqual(first);
  });

  it("traces nothing for an unroutable or same-station query", () => {
    expect(exploreRoute(g, "A", "NOPE", "stops")).toEqual({
      result: null,
      settled: [],
    });
    expect(exploreRoute(g, "A", "A", "stops").settled).toEqual([]);
  });
});
