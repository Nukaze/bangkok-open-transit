// apps/web/lib/deep-link.ts

import type { RouteMode } from "network-graph";

export function getStationIdFromUrl(url: string): string | null {
  return new URL(url).searchParams.get("station");
}

// Relative, per PUBLIC_BASE_URL rule - no origin baked in.
export function buildStationDeepLink(stationId: string): string {
  return `?station=${encodeURIComponent(stationId)}`;
}

// Route links: `?from=<ID>&to=<ID>&mode=<mode>`. Station IDs, not codes,
// since IDs never change (CLAUDE.md 5). An unknown mode falls back to fewest
// stops, so a link made by a later version (e.g. a fastest mode) still
// opens a route here instead of nothing.
const ROUTE_MODES: readonly RouteMode[] = ["stops", "interchanges"];

export interface RouteLink {
  from: string;
  to: string;
  mode: RouteMode;
}

export function getRouteFromUrl(url: string): RouteLink | null {
  const params = new URL(url).searchParams;
  const from = params.get("from");
  const to = params.get("to");
  if (!from || !to) return null;
  const raw = params.get("mode");
  const mode = ROUTE_MODES.find((m) => m === raw) ?? "stops";
  return { from, to, mode };
}

export function buildRouteDeepLink(
  from: string,
  to: string,
  mode: RouteMode,
): string {
  const params = new URLSearchParams({ from, to, mode });
  return `?${params.toString()}`;
}
