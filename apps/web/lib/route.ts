// apps/web/lib/route.ts
import type { StationWithStatus } from "./types";

// en-CA formats as YYYY-MM-DD. Pinned to Asia/Bangkok (same approach as
// `dataDateIso` in buildInfo.ts) because the router asks "open as of today"
// and a rider's device clock may sit in any timezone.
const BANGKOK_DATE = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Bangkok",
});

export function todayBangkok(now: Date = new Date()): string {
  return BANGKOK_DATE.format(now);
}

export type RouteBlock =
  "not_open" | "not_in_service" | "suspended" | "other_year" | null;

// The router only knows today's network, so any other selected year locks it.
export function routeLockedForYear(
  selectedYear: number | null,
  currentYear: number,
): boolean {
  return selectedYear !== null && selectedYear !== currentYear;
}

// Order matters: a year lock explains every station at once, so it wins over
// the per-station reasons; "suspended" is more specific than "not_open".
export function routabilityReason(
  station: StationWithStatus,
  routable: boolean,
  selectedYear: number | null,
  currentYear: number,
): RouteBlock {
  if (routeLockedForYear(selectedYear, currentYear)) return "other_year";
  if (station.status === "suspended") return "suspended";
  // A cancelled station will never open, so "not open yet" would mislead.
  if (station.status === "cancelled") return "not_in_service";
  if (!routable) return "not_open";
  return null;
}
