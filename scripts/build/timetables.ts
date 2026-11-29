import type { Line, Segment, Timetable } from "schema";

// ADR 0003: timetables live in data/source/timetables and are merged onto
// segments (run times) and lines (stated journey times) here, at build, so
// the source segment files stay write-once and the derivation stays
// repeatable from the published document.

function validOn(t: Timetable, date: string): boolean {
  return t.valid_from <= date && (t.valid_to === null || t.valid_to > date);
}

export function applyTimetables(
  segments: Segment[],
  lines: Line[],
  timetables: Timetable[],
  date: string,
): { segments: Segment[]; lines: Line[] } {
  // Oldest first, so a newer timetable's values overwrite an older one's.
  const current = timetables
    .filter((t) => validOn(t, date))
    .sort((a, b) => a.valid_from.localeCompare(b.valid_from));

  const segmentById = new Map(segments.map((s) => [s.id, { ...s }]));
  const lineById = new Map(lines.map((l) => [l.id, { ...l }]));

  for (const t of current) {
    for (const r of t.run_times ?? []) {
      const segment = segmentById.get(r.segment);
      if (!segment) {
        throw new Error(
          `Timetable ${t.id}: run time for unknown segment ${r.segment}`,
        );
      }
      segment.run_time = {
        ...(r.forward_seconds !== undefined && {
          forward_seconds: r.forward_seconds,
        }),
        ...(r.reverse_seconds !== undefined && {
          reverse_seconds: r.reverse_seconds,
        }),
        basis: r.basis,
        timetable: t.id,
      };
    }
    for (const j of t.journey_times ?? []) {
      const line = lineById.get(j.line);
      if (!line) {
        throw new Error(
          `Timetable ${t.id}: journey time for unknown line ${j.line}`,
        );
      }
      line.journey_times = [
        ...(line.journey_times ?? []),
        {
          from: j.from,
          to: j.to,
          seconds: j.seconds,
          bound: j.bound,
          timetable: t.id,
        },
      ];
    }
  }

  return {
    segments: segments.map((s) => segmentById.get(s.id)!),
    lines: lines.map((l) => lineById.get(l.id)!),
  };
}

/**
 * One row per timetable for network.json: enough to name and link the source
 * a time came from, without repeating the full record on every segment.
 */
export function summariseTimetables(timetables: Timetable[]) {
  return timetables.map((t) => ({
    id: t.id,
    kind: t.kind,
    line_ids: t.line_ids,
    valid_from: t.valid_from,
    valid_to: t.valid_to,
    confidence: t.confidence,
    source: { title: t.source_refs[0]!.title, url: t.source_refs[0]!.url },
  }));
}
