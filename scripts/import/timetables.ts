// scripts/import/timetables.ts
//
// Writes data/source/timetables/*.json (ADR 0003) from published timetables
// and operator statements. The times below are transcribed by hand from the
// cited documents; this script only does the stated arithmetic (differences
// of consecutive departure times) and the mapping to segment ids, so the
// derivation is repeatable and reviewable. Run:
//   bun run scripts/import/timetables.ts
//
// Never add a number here that the cited source does not state, or that is
// not a difference of numbers it states (ADR 0003 2.2).

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import {
  SegmentSchema,
  TimetableSchema,
  type Segment,
  type SourceRef,
  type Timetable,
} from "schema";

const ACCESSED = "2026-11-30";

// --- BTS Green Line timetable, effective 1 Nov 2021 -------------------------

const BTS_GREEN_2021: SourceRef = {
  url: "https://www.bts.co.th/pdf/timetable_Green_1nov21.pdf",
  title:
    "BTS SkyTrain Service Information, effective 1 November 2021 (Bangkok Mass Transit System PCL)",
  published_at: "2021-11-01",
};

// Last train departures, in station order along the direction of travel. The
// final station of each run is the terminus and has no departure time, so
// the last segment of each line (E22-E23, S11-S12) gets no run time.
//
// Sukhumvit: "Khu Khot -> Kheha", last train to Kheha.
// Kept as a table so it reads line by line against the PDF.
// prettier-ignore
const SUKHUMVIT_LAST_TO_KHEHA: [string, string][] = [
  ["N24", "23:15"], ["N23", "23:17"], ["N22", "23:19"], ["N21", "23:21"],
  ["N20", "23:23"], ["N19", "23:25"], ["N18", "23:26"], ["N17", "23:28"],
  ["N16", "23:30"], ["N15", "23:32"], ["N14", "23:34"], ["N13", "23:36"],
  ["N12", "23:37"], ["N11", "23:39"], ["N10", "23:40"], ["N9", "23:42"],
  ["N8", "23:46"], ["N7", "23:47"], ["N5", "23:50"], ["N4", "23:51"],
  ["N3", "23:54"], ["N2", "23:56"], ["N1", "23:58"], ["CEN", "00:02"],
  ["E1", "00:03"], ["E2", "00:05"], ["E3", "00:07"], ["E4", "00:09"],
  ["E5", "00:11"], ["E6", "00:13"], ["E7", "00:14"], ["E8", "00:16"],
  ["E9", "00:18"], ["E10", "00:20"], ["E11", "00:22"], ["E12", "00:24"],
  ["E13", "00:26"], ["E14", "00:27"], ["E15", "00:30"], ["E16", "00:32"],
  ["E17", "00:35"], ["E18", "00:37"], ["E19", "00:39"], ["E20", "00:42"],
  ["E21", "00:44"], ["E22", "00:46"],
];

// Silom: "National Stadium -> Bang Wa", last train to Bang Wa.
// Kept as a table so it reads line by line against the PDF.
// prettier-ignore
const SILOM_LAST_TO_BANG_WA: [string, string][] = [
  ["W1", "00:00"], ["CEN", "00:02"], ["S1", "00:04"], ["S2", "00:07"],
  ["S3", "00:09"], ["S4", "00:11"], ["S5", "00:12"], ["S6", "00:14"],
  ["S7", "00:17"], ["S8", "00:18"], ["S9", "00:20"], ["S10", "00:22"],
  ["S11", "00:24"],
];

/** Minutes since the run's first departure, across midnight. */
function minutesAfter(start: string, time: string): number {
  const toMin = (t: string) => {
    const [h, m] = t.split(":").map(Number) as [number, number];
    return h * 60 + m;
  };
  let d = toMin(time) - toMin(start);
  if (d < 0) d += 24 * 60;
  return d;
}

function runTimesFrom(
  departures: [string, string][],
  segmentIds: Set<string>,
): NonNullable<Timetable["run_times"]> {
  const out: NonNullable<Timetable["run_times"]> = [];
  const start = departures[0]![1];
  for (let i = 1; i < departures.length; i++) {
    const [a, ta] = departures[i - 1]!;
    const [b, tb] = departures[i]!;
    const seconds = (minutesAfter(start, tb) - minutesAfter(start, ta)) * 60;
    if (seconds <= 0) {
      throw new Error(`${a} -> ${b}: departure times do not increase`);
    }
    if (segmentIds.has(`${a}__${b}`)) {
      out.push({
        segment: `${a}__${b}`,
        forward_seconds: seconds,
        basis: "timetable_difference",
      });
    } else if (segmentIds.has(`${b}__${a}`)) {
      out.push({
        segment: `${b}__${a}`,
        reverse_seconds: seconds,
        basis: "timetable_difference",
      });
    } else {
      throw new Error(`No segment between ${a} and ${b}`);
    }
  }
  return out;
}

// --- Operator and government statements --------------------------------------

const SRTET_FARE_TIMETABLE: SourceRef = {
  url: "https://www.srtet.co.th/th/fare-timetable",
  title: "SRT Electrified Train - fare and timetable (เวลาเดินทางโดยประมาณ)",
  published_at: null,
};

const ARL_GOV_GUIDE: SourceRef = {
  url: "https://www.thailand.go.th/event-detail/001_01_107-2",
  title:
    "THAILAND.GO.TH - Where can the Airport Rail Link from Suvarnabhumi Airport take me?",
  published_at: null,
};

function main() {
  const segDir = new URL("../../data/source/segments/", import.meta.url);
  const segments: Segment[] = readdirSync(segDir)
    .filter((f) => f.endsWith(".json"))
    .map((f) =>
      SegmentSchema.parse(
        JSON.parse(readFileSync(new URL(f, segDir), "utf-8")),
      ),
    );
  const ids = new Set(segments.map((s) => s.id));

  const timetables: Timetable[] = [
    {
      id: "BTS_GREEN_2021_11_01",
      line_ids: ["BTS_SUKHUMVIT", "BTS_SILOM"],
      kind: "station_times",
      valid_from: "2021-11-01",
      valid_to: null,
      source_refs: [{ ...BTS_GREEN_2021 }],
      confidence: "medium",
      note: "Run times are differences between consecutive last-train departure times (Sukhumvit: Khu Khot to Kheha; Silom: National Stadium to Bang Wa), one direction only. They include dwell, have whole-minute resolution (up to +-1 min per segment), and come from the last train, which can run faster than daytime trains. Sums over many segments are more reliable than single segments. The last segment of each run (to the terminus) has no departure time and so no run time.",
      run_times: [
        ...runTimesFrom(SUKHUMVIT_LAST_TO_KHEHA, ids),
        ...runTimesFrom(SILOM_LAST_TO_BANG_WA, ids),
      ],
    },
    {
      id: "SRTET_RED_LINES_STATED",
      line_ids: ["SRT_DARKRED", "SRT_LIGHTRED"],
      kind: "end_to_end",
      // The page carries no effective date; it is known to state these
      // times on the access date.
      valid_from: ACCESSED,
      valid_to: null,
      source_refs: [{ ...SRTET_FARE_TIMETABLE }],
      confidence: "high",
      note: `Operator's "approximate travel time" per route, read on ${ACCESSED}. The page also states 24 minutes on a route whose direction could not be read reliably from the page, so it is not recorded.`,
      journey_times: [
        {
          line: "SRT_DARKRED",
          from: "RN01",
          to: "RN10",
          seconds: 23 * 60,
          bound: "typical",
        },
        {
          line: "SRT_LIGHTRED",
          from: "RN01",
          to: "RW06",
          seconds: 16 * 60,
          bound: "typical",
        },
      ],
    },
    {
      id: "ARL_GOV_GUIDE_STATED",
      line_ids: ["ARL_AIRPORT"],
      kind: "end_to_end",
      valid_from: ACCESSED,
      valid_to: null,
      source_refs: [{ ...ARL_GOV_GUIDE }],
      confidence: "medium",
      note: `"takes no more than 30 minutes", read on ${ACCESSED}: an upper bound between the ends of the line, not a typical time.`,
      journey_times: [
        {
          line: "ARL_AIRPORT",
          from: "A1",
          to: "A8",
          seconds: 30 * 60,
          bound: "max",
        },
      ],
    },
  ];

  const outDir = new URL("../../data/source/timetables/", import.meta.url);
  mkdirSync(outDir, { recursive: true });
  for (const t of timetables) {
    const parsed = TimetableSchema.parse(t);
    writeFileSync(
      new URL(`${parsed.id}.json`, outDir),
      JSON.stringify(parsed, null, 2) + "\n",
    );
    console.log(
      `Wrote ${parsed.id} (${parsed.run_times?.length ?? 0} run times, ${parsed.journey_times?.length ?? 0} journey times)`,
    );
  }
}

main();
