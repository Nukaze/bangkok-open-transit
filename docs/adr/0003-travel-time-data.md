# ADR 0003: Travel time data, and room for fares

| Field    | Value                                                     |
| -------- | --------------------------------------------------------- |
| Status   | **Proposed**                                              |
| Date     | 2026-11-30                                                |
| Deciders | Project owner                                             |
| Scope    | Schema (`Segment`, `Line`, new `Timetable`), data, router |

## 1. Context

The route planner (SPEC 5.7) finds the fewest-stops or fewest-changes route.
The owner wants it to show an approximate travel time, and later a fare, and
wants both to become real search criteria (fastest, cheapest), not numbers
priced after the route is chosen.

The dataset has no travel time today. A research pass (2026-11-30) found:

| Line                             | What has a source                                                                            |
| -------------------------------- | -------------------------------------------------------------------------------------------- |
| BTS Sukhumvit, Silom             | Official timetable PDF (effective 1 Nov 2021) listing first and last train times per station |
| SRT Dark Red, Light Red          | Operator page: about 23 min and about 16 min end to end                                      |
| ARL                              | Government page: "no more than 30 minutes" Phaya Thai to Suvarnabhumi                        |
| BTS Gold, MRT Blue, Pink, Yellow | Service intervals only, some secondary                                                       |
| MRT Purple                       | Nothing usable                                                                               |
| Any line                         | No dwell times, no interchange walking times                                                 |

So per-segment times exist only by subtraction from the BTS timetable, and most
routes cross a line with no times at all. SPEC 9.5 already flagged the
interchange model (paid or unpaid transfer, walking time) as cheap to record now
and expensive to retrofit.

## 2. Decision

### 2.1 Timetables are their own entity

A new `Timetable` entity records one published timetable or statement, with
its own provenance and validity. Times on segments point at it instead of each
carrying a copy of the source.

```ts
Timetable {
  id: string;                 // e.g. "BTS_GREEN_2021_11_01"
  line_ids: string[];         // lines it covers
  kind: "station_times" | "end_to_end" | "service_interval";
  valid_from: string;         // the timetable's effective date
  valid_to: string | null;
  source_refs: SourceRef[];   // min 1, as everywhere
  confidence: "high" | "medium" | "low";
  note?: string;              // how values were read, known limits
}
```

`valid_from` / `valid_to` are valid time (CLAUDE.md 2.2): a newer timetable
supersedes an older one without deleting it, and time travel can use the
timetable that was in force on a date.

### 2.2 Segment run time is optional

```ts
Segment.run_time?: {
  forward_seconds?: number;   // from_station -> to_station
  reverse_seconds?: number;   // to_station -> from_station
  basis: "operator_stated" | "timetable_difference" | "measured";
  timetable: string;          // Timetable id
}
```

- **Absent means unknown.** Nothing is filled with a guess, an average speed
  or a distance conversion. A number that a source does not state, or that is
  not a stated arithmetic step from a stated source, does not go in.
- **`timetable_difference`** is the difference between consecutive departure
  times in a published timetable. It includes dwell, has whole-minute
  resolution (up to ±1 min per segment) and comes from first or last trains,
  which can run faster than daytime trains. Sums over many segments are more
  reliable than single segments. The note on the Timetable says which trains
  were read.
- Per direction, because the BTS timetable gives slightly different times each
  way.

### 2.3 Line statements

```ts
Line.journey_times?: {
  from: string; to: string;   // station ids
  seconds: number;
  bound: "typical" | "max";   // "about 23 min" vs "no more than 30 min"
  timetable: string;
}[];
Line.service_intervals?: {
  days: "weekday" | "weekend_holiday" | "daily";
  start: string; end: string; // local time, "07:00"
  seconds_min: number; seconds_max: number;
  timetable: string;
}[];
```

End-to-end statements are kept as stated. They are **not** spread across
segments: that would invent per-segment numbers no source gives.

### 2.4 Interchanges get transfer data later, in the same style

A later change may add, per pair of stations in an interchange group,
`{ paid: boolean; walk_seconds?: number; timetable or source_refs }`. No source
exists yet; measuring it ourselves counts as original work under DATA_POLICY.
This ADR only reserves the shape.

### 2.5 Fares are out of scope

Fares get their own ADR. The principles agreed now: base fares only, stored as
temporal rules per operator with sources; government subsidy or promotion
schemes are separate temporal rules, never mixed into the base fare.

### 2.6 Storage and build

- `data/source/timetables/<id>.json`, one file per Timetable, written by an
  import script that reads the published document, so the derivation is
  repeatable (the same rule as OSM geometry).
- Segment run times and line statements live in that timetable file and are
  merged onto segments and lines at build, not hand-edited into
  `data/source/segments/`.
- `network.json` carries the numbers on segments and lines plus a short
  top-level `timetables` array (id, kind, validity, source title and URL,
  confidence). This keeps provenance one hop away without repeating it per
  segment, within the 120 KB budget.

### 2.7 How the site may use it

- The router keeps its current modes. A future `fastest` mode sums run times
  plus a transfer cost; it ships only after interchange times exist.
- A travel time is **shown only when every segment on the route has a run time
  and every change has a transfer time.** Otherwise nothing is shown, never a
  partial sum. Today that means routes on BTS Sukhumvit and Silom without a
  change.
- Shown times read "approx. N min", with the timetable's effective date and a
  link to its source. Fares, when they come, read "full fare", noting that
  subsidy schemes are not included.

## 3. Consequences

- The schema change is additive and optional: existing data validates
  unchanged, no migration.
- The dataset can say honestly where time data is missing; the gaps table in
  section 1 becomes a to-do list (ask BEM, NBM, EBM, MRTA for timetables; read
  the Gold Line PDF; measure transfer walks).
- Little is visible on the site at first. That is the cost of not guessing.

## 4. Alternatives considered

| Alternative                                       | Why not                                                       |
| ------------------------------------------------- | ------------------------------------------------------------- |
| Average speed x segment length for every line     | A computed number with no source; breaks the provenance rule  |
| Spread end-to-end times over segments by distance | Invents per-segment values; hides that they are not stated    |
| `source_refs` on every segment's run time         | Repeats one PDF 90 times; payload cost for no extra truth     |
| Hand-edit run times into `data/source/segments/`  | Not repeatable from the document; source files are write-once |
