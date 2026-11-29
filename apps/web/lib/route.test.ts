// apps/web/lib/route.test.ts
import { describe, it, expect } from "vitest";
import { routabilityReason, routeLockedForYear, todayBangkok } from "./route";
import type { StationWithStatus } from "./types";

const station = (status: StationWithStatus["status"]): StationWithStatus =>
  ({ id: "BL15", status }) as unknown as StationWithStatus;

describe("todayBangkok", () => {
  it("rolls over to the next day after 17:00Z (UTC+7)", () => {
    expect(todayBangkok(new Date("2026-11-29T18:00:00Z"))).toBe("2026-11-30");
  });
});

describe("routeLockedForYear", () => {
  it("is unlocked for no year or the current year", () => {
    expect(routeLockedForYear(null, 2026)).toBe(false);
    expect(routeLockedForYear(2026, 2026)).toBe(false);
  });

  it("is locked for any other year", () => {
    expect(routeLockedForYear(2004, 2026)).toBe(true);
  });
});

describe("routabilityReason", () => {
  it("returns other_year first, even over suspended", () => {
    expect(routabilityReason(station("suspended"), false, 2004, 2026)).toBe(
      "other_year",
    );
  });

  it("returns suspended for a suspended station", () => {
    expect(routabilityReason(station("suspended"), false, null, 2026)).toBe(
      "suspended",
    );
  });

  it("returns not_open for an unroutable station", () => {
    expect(routabilityReason(station("operational"), false, 2026, 2026)).toBe(
      "not_open",
    );
  });

  it("returns not_in_service for a cancelled station", () => {
    expect(routabilityReason(station("cancelled"), false, 2026, 2026)).toBe(
      "not_in_service",
    );
  });

  it("returns not_open for a planned station", () => {
    expect(routabilityReason(station("planned"), false, 2026, 2026)).toBe(
      "not_open",
    );
  });

  it("returns null for a routable station", () => {
    expect(
      routabilityReason(station("operational"), true, null, 2026),
    ).toBeNull();
  });
});
