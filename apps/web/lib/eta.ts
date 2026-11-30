// apps/web/lib/eta.ts
//
// Approximate travel time for a route (ADR 0003 2.7). The dataset carries
// only sourced times; this estimator fills the gaps at render time and says
// so. Nothing here is ever written back into the dataset.

import type { RouteResult } from "network-graph";
import type { JourneyTime, RunTime } from "schema";

/** One fixed allowance per change (walk plus wait) until the dataset has
 *  transfer times (ADR 0003 2.4). An assumption, not a measurement: real
 *  changes range from cross-platform at Siam to a street walk at Mo Chit. */
export const TRANSFER_SECONDS = 5 * 60;

export interface EtaSegment {
  id: string;
  line: string;
  from_station: string;
  to_station: string;
  /** From the segment's geometry (straight chord when untraced). */
  length_m: number;
  run_time?: RunTime;
}

export interface EtaLine {
  id: string;
  journey_times?: JourneyTime[];
}

export type SpeedSource = "timed_segments" | "stated_journey";

export interface LineSpeeds {
  /** Metres per second, per line, where the dataset gives a basis. */
  byLine: Map<string, number>;
  /** Where each `byLine` entry came from, so the UI can say so. */
  sourceByLine: Map<string, SpeedSource>;
  /** For lines with no basis: the average over every timed segment. */
  fallback: number;
}

function runSeconds(r: RunTime): number {
  return r.forward_seconds ?? r.reverse_seconds ?? 0;
}

/**
 * Average speed per line, from the dataset only:
 * - timed lines: total length of timed segments / their total run time;
 * - lines with a stated journey time: line length / that time (every stated
 *   time in the dataset today spans its whole line);
 * - anything else uses the fallback, the average over all timed segments.
 * No average speed is typed in by hand: unverified figures stay out.
 */
export function lineSpeeds(
  segments: EtaSegment[],
  lines: EtaLine[],
): LineSpeeds {
  const byLine = new Map<string, number>();
  const sourceByLine = new Map<string, SpeedSource>();
  const timed = new Map<string, { m: number; s: number }>();
  const lengths = new Map<string, number>();
  let allM = 0;
  let allS = 0;
  for (const seg of segments) {
    lengths.set(seg.line, (lengths.get(seg.line) ?? 0) + seg.length_m);
    if (!seg.run_time) continue;
    const s = runSeconds(seg.run_time);
    const t = timed.get(seg.line) ?? { m: 0, s: 0 };
    timed.set(seg.line, { m: t.m + seg.length_m, s: t.s + s });
    allM += seg.length_m;
    allS += s;
  }
  for (const [line, t] of timed) {
    if (t.s > 0) {
      byLine.set(line, t.m / t.s);
      sourceByLine.set(line, "timed_segments");
    }
  }
  for (const line of lines) {
    if (byLine.has(line.id)) continue;
    const stated = line.journey_times?.[0];
    const length = lengths.get(line.id);
    if (stated && length) {
      byLine.set(line.id, length / stated.seconds);
      sourceByLine.set(line.id, "stated_journey");
    }
  }
  return { byLine, sourceByLine, fallback: allS > 0 ? allM / allS : 0 };
}

/** Ordered strongest to weakest; a leg takes the weakest of its segments. */
export type EtaBasis =
  | "timetable" // every segment has a run time in the ridden direction
  | "timetable_reverse" // a segment used the other direction's run time
  | "line_speed" // a segment modelled from this line's own average speed
  | "network_speed"; // a segment modelled from the network fallback: no data

const BASIS_RANK: Record<EtaBasis, number> = {
  timetable: 0,
  timetable_reverse: 1,
  line_speed: 2,
  network_speed: 3,
};

export interface LegEta {
  seconds: number;
  /** The weakest basis among the leg's segments. */
  basis: EtaBasis;
  /** Timetable ids used for the sourced parts of this leg. */
  timetables: string[];
  /** km/h used for the modelled parts: line_speed and network_speed only. */
  speedKmh?: number;
  /** line_speed only: where this line's average comes from. */
  speedSource?: SpeedSource;
}

export interface Eta {
  seconds: number;
  /** True when any part came from the model, a reversed run time or the
   *  fixed change allowance rather than a run time in the ridden direction. */
  estimated: boolean;
  /** Timetables the sourced parts came from, for the label's link. */
  timetables: string[];
  /** Index-aligned with `result.legs`; null for a leg with no segments. */
  legs: (LegEta | null)[];
  /** The per-change allowance, so the UI shows what the total used. */
  changeSeconds: number;
}

interface SegmentEta {
  seconds: number;
  basis: EtaBasis;
  timetable?: string;
  speed?: number;
  speedSource?: SpeedSource;
}

// The one place a segment's time is decided; totals and per-leg values both
// come from it so they cannot drift apart.
function segmentEta(
  seg: EtaSegment,
  forward: boolean,
  speeds: LineSpeeds,
): SegmentEta {
  const r = seg.run_time;
  const own = r && (forward ? r.forward_seconds : r.reverse_seconds);
  if (r && own !== undefined) {
    return { seconds: own, basis: "timetable", timetable: r.timetable };
  }
  if (r) {
    // The other direction's time: close, but not what was ridden.
    return {
      seconds: runSeconds(r),
      basis: "timetable_reverse",
      timetable: r.timetable,
    };
  }
  const ownSpeed = speeds.byLine.get(seg.line);
  const speed = ownSpeed ?? speeds.fallback;
  return {
    seconds: speed > 0 ? seg.length_m / speed : 0,
    basis: ownSpeed === undefined ? "network_speed" : "line_speed",
    speed,
    speedSource: speeds.sourceByLine.get(seg.line),
  };
}

export function estimateRoute(
  result: RouteResult,
  segmentById: ReadonlyMap<string, EtaSegment>,
  speeds: LineSpeeds,
): Eta {
  let seconds = 0;
  let estimated = false;
  const timetables = new Set<string>();

  const legs = result.legs.map((leg, i): LegEta | null => {
    if (i > 0) {
      seconds += TRANSFER_SECONDS;
      estimated = true;
    }
    let legSeconds = 0;
    let weakest: SegmentEta | null = null;
    const legTimetables = new Set<string>();
    leg.segments.forEach((id, j) => {
      const seg = segmentById.get(id);
      if (!seg) return;
      const e = segmentEta(seg, leg.stations[j] === seg.from_station, speeds);
      legSeconds += e.seconds;
      if (e.timetable) {
        legTimetables.add(e.timetable);
        timetables.add(e.timetable);
      }
      if (!weakest || BASIS_RANK[e.basis] > BASIS_RANK[weakest.basis]) {
        weakest = e;
      }
    });
    seconds += legSeconds;
    if (!weakest) return null;
    const w: SegmentEta = weakest;
    if (w.basis !== "timetable") estimated = true;
    const modelled = w.basis === "line_speed" || w.basis === "network_speed";
    return {
      seconds: legSeconds,
      basis: w.basis,
      timetables: [...legTimetables],
      ...(modelled && w.speed !== undefined ? { speedKmh: w.speed * 3.6 } : {}),
      ...(w.basis === "line_speed" && w.speedSource
        ? { speedSource: w.speedSource }
        : {}),
    };
  });

  return {
    seconds,
    estimated,
    timetables: [...timetables],
    legs,
    changeSeconds: TRANSFER_SECONDS,
  };
}
