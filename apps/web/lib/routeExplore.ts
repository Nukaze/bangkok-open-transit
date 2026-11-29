// apps/web/lib/routeExplore.ts
//
// Features for the route "exploration wave": before the route draws in, the
// map replays the part of the network Dijkstra settled while looking for it.
// Pure, so the ordering is tested here and Map.tsx only moves a threshold.

import type { Feature, LineString, Point } from "geojson";
import type { SettledNode } from "network-graph";

/** Step for one node in the settle trace, spaced evenly over 0..1. */
function stepOf(index: number, count: number): number {
  return count <= 1 ? 1 : index / (count - 1);
}

/**
 * One feature per settled ride segment and per settled station, each tagged
 * with `step` (0..1): when, across the wave, it should appear. Features come
 * out in step order with ids 0..n-1, so the map can reveal them with
 * `setFeatureState` by walking a single index forward.
 *
 * Paced by settle index, not by cost: in fewest-changes mode a ride costs 0
 * on the primary axis, so pacing by cost would flood whole lines in one frame
 * and then stall. A station settled on several lines (`station|line` nodes)
 * appears once, at its first settle.
 */
export function buildExploreFeatures(
  settled: readonly SettledNode[],
  segments: ReadonlyMap<string, Feature<LineString>>,
  stations: ReadonlyMap<string, Feature<Point>>,
): Feature<Point | LineString>[] {
  const features: Feature<Point | LineString>[] = [];
  const seenSegments = new Set<string>();
  const seenStations = new Set<string>();
  // Station dots take the color of the line they were first reached on.
  const colorOf = new Map<string, unknown>();

  settled.forEach((node, i) => {
    const step = stepOf(i, settled.length);
    if (node.segment !== null && !seenSegments.has(node.segment)) {
      seenSegments.add(node.segment);
      const segment = segments.get(node.segment);
      if (segment) {
        colorOf.set(node.station, segment.properties?.color);
        features.push({
          ...segment,
          id: features.length,
          properties: { ...segment.properties, step },
        });
      }
    }
    if (!seenStations.has(node.station)) {
      seenStations.add(node.station);
      const station = stations.get(node.station);
      if (station) {
        const color = colorOf.get(node.station);
        features.push({
          ...station,
          id: features.length,
          properties: {
            ...station.properties,
            step,
            ...(typeof color === "string" ? { explore_color: color } : {}),
          },
        });
      }
    }
  });
  return features;
}
