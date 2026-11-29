import { describe, it, expect } from "vitest";
import type { Line, Segment, Timetable } from "schema";
import { applyTimetables, summariseTimetables } from "./timetables";

const ref = { url: "https://example.com/t.pdf", title: "Example timetable" };

function seg(id: string, line = "L"): Segment {
  const [from_station, to_station] = id.split("__") as [string, string];
  return {
    id,
    line,
    from_station,
    to_station,
    geometry: null,
    geometry_source: "straight",
    osm_way_refs: [],
    validity: [{ from: "2000-01-01", to: null }],
    milestones: [],
    confidence: "high",
    last_verified_at: "2026-01-01",
  };
}

function line(id = "L"): Line {
  return {
    id,
    operator: "X",
    name_th: "สาย",
    name_en: "Line",
    color_hex: "#000000",
    milestones: [],
    confidence: "high",
    last_verified_at: "2026-01-01",
  };
}

function tt(over: Partial<Timetable> & Pick<Timetable, "id">): Timetable {
  return {
    line_ids: ["L"],
    kind: "station_times",
    valid_from: "2021-11-01",
    valid_to: null,
    source_refs: [ref],
    confidence: "medium",
    ...over,
  };
}

describe("applyTimetables", () => {
  it("puts run times on their segments with the timetable id", () => {
    const { segments } = applyTimetables(
      [seg("A__B"), seg("B__C")],
      [line()],
      [
        tt({
          id: "T1",
          run_times: [
            {
              segment: "A__B",
              forward_seconds: 120,
              basis: "timetable_difference",
            },
          ],
        }),
      ],
      "2026-11-30",
    );
    expect(segments[0]!.run_time).toEqual({
      forward_seconds: 120,
      basis: "timetable_difference",
      timetable: "T1",
    });
    expect(segments[1]!.run_time).toBeUndefined();
  });

  it("ignores a timetable that is not valid on the date", () => {
    const { segments } = applyTimetables(
      [seg("A__B")],
      [line()],
      [
        tt({
          id: "OLD",
          valid_to: "2022-01-01",
          run_times: [
            { segment: "A__B", forward_seconds: 60, basis: "measured" },
          ],
        }),
      ],
      "2026-11-30",
    );
    expect(segments[0]!.run_time).toBeUndefined();
  });

  it("lets the newer timetable win for the same segment", () => {
    const { segments } = applyTimetables(
      [seg("A__B")],
      [line()],
      [
        tt({
          id: "NEW",
          valid_from: "2024-01-01",
          run_times: [
            { segment: "A__B", forward_seconds: 90, basis: "measured" },
          ],
        }),
        tt({
          id: "OLDER",
          valid_from: "2021-01-01",
          run_times: [
            { segment: "A__B", forward_seconds: 60, basis: "measured" },
          ],
        }),
      ],
      "2026-11-30",
    );
    expect(segments[0]!.run_time?.timetable).toBe("NEW");
  });

  it("attaches stated journey times to their line", () => {
    const { lines } = applyTimetables(
      [seg("A__B")],
      [line()],
      [
        tt({
          id: "T2",
          kind: "end_to_end",
          journey_times: [
            { line: "L", from: "A", to: "B", seconds: 1380, bound: "typical" },
          ],
        }),
      ],
      "2026-11-30",
    );
    expect(lines[0]!.journey_times).toEqual([
      { from: "A", to: "B", seconds: 1380, bound: "typical", timetable: "T2" },
    ]);
  });

  it("refuses a run time for a segment that does not exist", () => {
    expect(() =>
      applyTimetables(
        [seg("A__B")],
        [line()],
        [
          tt({
            id: "T3",
            run_times: [
              { segment: "X__Y", forward_seconds: 60, basis: "measured" },
            ],
          }),
        ],
        "2026-11-30",
      ),
    ).toThrow(/X__Y/);
  });

  it("does not mutate its inputs", () => {
    const segments = [seg("A__B")];
    applyTimetables(
      segments,
      [line()],
      [
        tt({
          id: "T",
          run_times: [
            { segment: "A__B", forward_seconds: 1, basis: "measured" },
          ],
        }),
      ],
      "2026-11-30",
    );
    expect(segments[0]!.run_time).toBeUndefined();
  });
});

describe("summariseTimetables", () => {
  it("keeps one source line per timetable for network.json", () => {
    expect(summariseTimetables([tt({ id: "T1" })])).toEqual([
      {
        id: "T1",
        kind: "station_times",
        line_ids: ["L"],
        valid_from: "2021-11-01",
        valid_to: null,
        confidence: "medium",
        source: {
          title: "Example timetable",
          url: "https://example.com/t.pdf",
        },
      },
    ]);
  });
});
