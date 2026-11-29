import { describe, it, expect } from "vitest";
import type { RouteResult } from "network-graph";
import {
  TRANSFER_SECONDS,
  estimateRoute,
  lineSpeeds,
  type EtaLine,
  type EtaSegment,
} from "./eta";

// Two timed BTS-like segments (1000 m in 120 s each way listed), one untimed
// segment on another line, and a red-line-like line with a stated time.
const segments: EtaSegment[] = [
  {
    id: "A__B",
    line: "TIMED",
    from_station: "A",
    to_station: "B",
    length_m: 1000,
    run_time: {
      forward_seconds: 120,
      basis: "timetable_difference",
      timetable: "T",
    },
  },
  {
    id: "B__C",
    line: "TIMED",
    from_station: "B",
    to_station: "C",
    length_m: 1000,
    run_time: {
      forward_seconds: 120,
      basis: "timetable_difference",
      timetable: "T",
    },
  },
  {
    id: "C__D",
    line: "UNTIMED",
    from_station: "C",
    to_station: "D",
    length_m: 3000,
  },
  {
    id: "R1__R2",
    line: "STATED",
    from_station: "R1",
    to_station: "R2",
    length_m: 6000,
  },
];
const lines: EtaLine[] = [
  { id: "TIMED" },
  { id: "UNTIMED" },
  {
    id: "STATED",
    journey_times: [
      { from: "R1", to: "R2", seconds: 600, bound: "typical", timetable: "S" },
    ],
  },
];
const byId = new Map(segments.map((s) => [s.id, s]));

describe("lineSpeeds", () => {
  const speeds = lineSpeeds(segments, lines);

  it("takes a timed line's speed from its run times", () => {
    expect(speeds.byLine.get("TIMED")).toBeCloseTo(2000 / 240, 6);
  });

  it("takes a stated line's speed from its journey time over its length", () => {
    expect(speeds.byLine.get("STATED")).toBeCloseTo(6000 / 600, 6);
  });

  it("falls back to the average of all run times for other lines", () => {
    expect(speeds.byLine.has("UNTIMED")).toBe(false);
    expect(speeds.fallback).toBeCloseTo(2000 / 240, 6);
  });
});

describe("estimateRoute", () => {
  const speeds = lineSpeeds(segments, lines);

  it("uses run times only when the whole route is timed in the ridden direction", () => {
    const r: RouteResult = {
      legs: [
        {
          line: "TIMED",
          stations: ["A", "B", "C"],
          segments: ["A__B", "B__C"],
        },
      ],
      stops: 2,
      interchanges: 0,
    };
    expect(estimateRoute(r, byId, speeds)).toEqual({
      seconds: 240,
      estimated: false,
      timetables: ["T"],
    });
  });

  it("marks the opposite direction's run time as estimated", () => {
    const r: RouteResult = {
      legs: [{ line: "TIMED", stations: ["C", "B"], segments: ["B__C"] }],
      stops: 1,
      interchanges: 0,
    };
    const eta = estimateRoute(r, byId, speeds);
    expect(eta.seconds).toBe(120);
    expect(eta.estimated).toBe(true);
  });

  it("models an untimed segment from length and speed, and adds a fixed change", () => {
    const r: RouteResult = {
      legs: [
        {
          line: "TIMED",
          stations: ["A", "B", "C"],
          segments: ["A__B", "B__C"],
        },
        { line: "UNTIMED", stations: ["C", "D"], segments: ["C__D"] },
      ],
      stops: 3,
      interchanges: 1,
    };
    const eta = estimateRoute(r, byId, speeds);
    expect(eta.seconds).toBeCloseTo(
      240 + 3000 / (2000 / 240) + TRANSFER_SECONDS,
      6,
    );
    expect(eta.estimated).toBe(true);
    expect(eta.timetables).toEqual(["T"]);
  });

  it("counts a walk-only change but no ride for a zero-segment leg", () => {
    const r: RouteResult = {
      legs: [
        { line: "TIMED", stations: ["B"], segments: [] },
        { line: "TIMED", stations: ["B", "C"], segments: ["B__C"] },
      ],
      stops: 1,
      interchanges: 1,
    };
    expect(estimateRoute(r, byId, speeds).seconds).toBe(120 + TRANSFER_SECONDS);
  });

  it("is zero for an empty route", () => {
    expect(
      estimateRoute({ legs: [], stops: 0, interchanges: 0 }, byId, speeds),
    ).toEqual({ seconds: 0, estimated: false, timetables: [] });
  });
});
