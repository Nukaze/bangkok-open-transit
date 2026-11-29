// apps/web/lib/routeAnimation.ts
//
// Which animation a new route plays: "linear" grows it from origin to
// destination; "dijkstra" first replays the search as an exploration wave.
// Remembered per browser as a convenience: with storage blocked or cleared it
// falls back to the default, which is harmless.

export type RouteAnimationStyle = "linear" | "dijkstra";

/** Linear by default: the route is complete in 1 s instead of about 2 s. */
export const DEFAULT_ROUTE_ANIMATION: RouteAnimationStyle = "linear";

const KEY = "tot.routeAnimation";

type Store = Pick<Storage, "getItem" | "setItem">;

export function readRouteAnimation(store: Store | null): RouteAnimationStyle {
  try {
    const saved = store?.getItem(KEY);
    return saved === "linear" || saved === "dijkstra"
      ? saved
      : DEFAULT_ROUTE_ANIMATION;
  } catch {
    return DEFAULT_ROUTE_ANIMATION;
  }
}

export function saveRouteAnimation(
  store: Store | null,
  style: RouteAnimationStyle,
): void {
  try {
    store?.setItem(KEY, style);
  } catch {
    // Not persisted; the pick still holds for this visit.
  }
}
