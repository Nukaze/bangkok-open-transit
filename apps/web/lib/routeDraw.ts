// apps/web/lib/routeDraw.ts
//
// Geometry for the route "draw-in" animation: the route grows from origin to
// destination instead of appearing at once. Pure, so the stepping logic is
// tested here and Map.tsx only feeds frames to MapLibre.

import { distanceMeters, lineLengthMeters, type Position } from "geo-utils";

export interface RoutePiece {
  /** Segment id, so the map can copy that segment feature's properties. */
  id: string;
  /** Coordinates in ride order (a segment ridden to -> from is reversed). */
  coords: Position[];
}

export interface RoutePath {
  pieces: RoutePiece[];
  /** Cumulative length in metres at the end of each piece. */
  ends: number[];
  total: number;
  /** Distance along the path at which each station is reached. */
  stationAt: Map<string, number>;
}

/**
 * Orders the route's segment geometry into one continuous path from `origin`.
 *
 * Segments are stored one way (`{from}__{to}`), so a segment ridden the other
 * way is reversed. Across a walk-only change the boarding station is neither
 * end of the stored id's previous segment, so the nearer end decides.
 */
export function buildRoutePath(
  segmentIds: string[],
  origin: string,
  lines: ReadonlyMap<string, Position[]>,
  stations: ReadonlyMap<string, Position>,
): RoutePath {
  const pieces: RoutePiece[] = [];
  const ends: number[] = [];
  const stationAt = new Map<string, number>([[origin, 0]]);
  let current = origin;
  let total = 0;

  for (const id of segmentIds) {
    const stored = lines.get(id);
    const [from, to] = id.split("__");
    if (!stored || stored.length < 2 || !from || !to) continue;

    let reverse: boolean;
    if (current === from) reverse = false;
    else if (current === to) reverse = true;
    else {
      const here = stations.get(current) ?? stored[0]!;
      reverse =
        distanceMeters(here, stored.at(-1)!) < distanceMeters(here, stored[0]!);
      // The walk ends at this segment's boarding station.
      if (!stationAt.has(reverse ? to : from)) {
        stationAt.set(reverse ? to : from, total);
      }
    }

    const coords = reverse ? [...stored].reverse() : stored;
    total += lineLengthMeters(coords);
    pieces.push({ id, coords });
    ends.push(total);
    current = reverse ? from : to;
    stationAt.set(current, total);
  }

  return { pieces, ends, total, stationAt };
}

/** Point `distance` metres along `coords`, and the vertices before it. */
function cutLine(coords: Position[], distance: number): Position[] {
  const out: Position[] = [coords[0]!];
  let walked = 0;
  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1]!;
    const b = coords[i]!;
    const step = distanceMeters(a, b);
    if (walked + step >= distance) {
      const t = step === 0 ? 0 : (distance - walked) / step;
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      return out;
    }
    walked += step;
    out.push(b);
  }
  return out;
}

/**
 * The part of `path` drawn at `fraction` (0..1) of its length, and the
 * stations the tip has reached.
 */
export function drawRoutePath(
  path: RoutePath,
  fraction: number,
): { pieces: RoutePiece[]; reached: Set<string> } {
  const f = Math.min(1, Math.max(0, fraction));
  const drawn = path.total * f;
  const reached = new Set<string>();
  for (const [id, at] of path.stationAt) {
    if (at <= drawn) reached.add(id);
  }
  if (f === 0) return { pieces: [], reached };

  const pieces: RoutePiece[] = [];
  let start = 0;
  for (let i = 0; i < path.pieces.length; i++) {
    const piece = path.pieces[i]!;
    const end = path.ends[i]!;
    if (end <= drawn) {
      pieces.push(piece);
    } else {
      if (drawn > start) {
        pieces.push({
          id: piece.id,
          coords: cutLine(piece.coords, drawn - start),
        });
      }
      break;
    }
    start = end;
  }
  return { pieces, reached };
}
