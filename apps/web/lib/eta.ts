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

export interface LineSpeeds {
  /** Metres per second, per line, where the dataset gives a basis. */
  byLine: Map<string, number>;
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
    if (t.s > 0) byLine.set(line, t.m / t.s);
  }
  for (const line of lines) {
    if (byLine.has(line.id)) continue;
    const stated = line.journey_times?.[0];
    const length = lengths.get(line.id);
    if (stated && length) byLine.set(line.id, length / stated.seconds);
  }
  return { byLine, fallback: allS > 0 ? allM / allS : 0 };
}

export interface Eta {
  seconds: number;
  /** True when any part came from the model, a reversed run time or the
   *  fixed change allowance rather than a run time in the ridden direction. */
  estimated: boolean;
  /** Timetables the sourced parts came from, for the label's link. */
  timetables: string[];
}

export function estimateRoute(
  result: RouteResult,
  segmentById: ReadonlyMap<string, EtaSegment>,
  speeds: LineSpeeds,
): Eta {
  let seconds = 0;
  let estimated = false;
  const timetables = new Set<string>();

  result.legs.forEach((leg, i) => {
    if (i > 0) {
      seconds += TRANSFER_SECONDS;
      estimated = true;
    }
    leg.segments.forEach((id, j) => {
      const seg = segmentById.get(id);
      if (!seg) return;
      const forward = leg.stations[j] === seg.from_station;
      const r = seg.run_time;
      const own = r && (forward ? r.forward_seconds : r.reverse_seconds);
      if (r && own !== undefined) {
        seconds += own;
        timetables.add(r.timetable);
        return;
      }
      estimated = true;
      if (r) {
        // The other direction's time: close, but not what was ridden.
        seconds += runSeconds(r);
        timetables.add(r.timetable);
        return;
      }
      const speed = speeds.byLine.get(seg.line) ?? speeds.fallback;
      if (speed > 0) seconds += seg.length_m / speed;
    });
  });

  return { seconds, estimated, timetables: [...timetables] };
}
