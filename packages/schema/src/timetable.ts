import { z } from "zod";
import { SourceRefSchema } from "./station";

// ADR 0003. A Timetable is one published timetable or statement, with its
// own provenance and validity. Travel times on segments and lines point at it
// by id instead of each carrying a copy of the source.

/** How a run time was obtained. Anything else is not allowed in the dataset. */
export const RunTimeBasisSchema = z.enum([
  // The operator states the station-to-station time.
  "operator_stated",
  // Difference of consecutive departure times in a published timetable:
  // includes dwell, whole-minute resolution (up to +-1 min per segment).
  "timetable_difference",
  // Our own timed rides (original work under DATA_POLICY).
  "measured",
]);
export type RunTimeBasis = z.infer<typeof RunTimeBasisSchema>;

const seconds = z.number().int().positive();

/** A segment's run time as published in network.json (merged at build). */
export const RunTimeSchema = z
  .object({
    /** from_station -> to_station */
    forward_seconds: seconds.optional(),
    /** to_station -> from_station */
    reverse_seconds: seconds.optional(),
    basis: RunTimeBasisSchema,
    timetable: z.string().min(1),
  })
  .refine(
    (r) => r.forward_seconds !== undefined || r.reverse_seconds !== undefined,
    { message: "run_time needs forward_seconds, reverse_seconds or both" },
  );
export type RunTime = z.infer<typeof RunTimeSchema>;

/** A stated time between two stations of one line, kept as stated. */
export const JourneyTimeSchema = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
  seconds,
  /** "about 23 min" is typical; "no more than 30 min" is max. */
  bound: z.enum(["typical", "max"]),
  timetable: z.string().min(1),
});
export type JourneyTime = z.infer<typeof JourneyTimeSchema>;

/** Inside a timetable file: run times keyed by segment id. */
export const TimetableRunTimeSchema = z
  .object({
    segment: z.string().regex(/^.+__.+$/, "segment must be {FROM}__{TO}"),
    forward_seconds: seconds.optional(),
    reverse_seconds: seconds.optional(),
    basis: RunTimeBasisSchema,
  })
  .refine(
    (r) => r.forward_seconds !== undefined || r.reverse_seconds !== undefined,
    { message: "a run time needs forward_seconds, reverse_seconds or both" },
  );

export const TimetableSchema = z.object({
  id: z.string().regex(/^[A-Z0-9_]+$/, "Timetable id is UPPER_SNAKE_CASE"),
  line_ids: z.array(z.string().min(1)).min(1),
  kind: z.enum(["station_times", "end_to_end", "service_interval"]),
  // Valid time (CLAUDE.md 2.2): a newer timetable supersedes an older one
  // without deleting it.
  valid_from: z.string().date(),
  valid_to: z.string().date().nullable(),
  source_refs: z.array(SourceRefSchema).min(1),
  confidence: z.enum(["high", "medium", "low"]),
  /** How values were read from the source, and their known limits. */
  note: z.string().min(1).optional(),
  run_times: z.array(TimetableRunTimeSchema).optional(),
  journey_times: z
    .array(
      JourneyTimeSchema.omit({ timetable: true }).extend({
        line: z.string().min(1),
      }),
    )
    .optional(),
});
export type Timetable = z.infer<typeof TimetableSchema>;
