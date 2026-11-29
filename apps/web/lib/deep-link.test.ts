// apps/web/lib/deep-link.test.ts
import { describe, it, expect } from "vitest";
import {
  buildRouteDeepLink,
  buildStationDeepLink,
  getRouteFromUrl,
  getStationIdFromUrl,
} from "./deep-link";

describe("deep links", () => {
  it("extracts a station id from a URL with ?station=", () => {
    expect(getStationIdFromUrl("https://example.com/?station=BL15")).toBe(
      "BL15",
    );
  });

  it("returns null when there is no station param", () => {
    expect(getStationIdFromUrl("https://example.com/")).toBeNull();
  });

  it("builds a relative deep link for a station id", () => {
    expect(buildStationDeepLink("BL15")).toBe("?station=BL15");
  });
});

describe("route deep links", () => {
  it("builds a relative route link with both ends and the mode", () => {
    expect(buildRouteDeepLink("RN10", "E9", "interchanges")).toBe(
      "?from=RN10&to=E9&mode=interchanges",
    );
  });

  it("round-trips through the URL", () => {
    const url =
      "https://example.com/" + buildRouteDeepLink("RN10", "E9", "stops");
    expect(getRouteFromUrl(url)).toEqual({
      from: "RN10",
      to: "E9",
      mode: "stops",
    });
  });

  it("defaults a missing or unknown mode to fewest stops", () => {
    expect(getRouteFromUrl("https://example.com/?from=A&to=B")?.mode).toBe(
      "stops",
    );
    expect(
      getRouteFromUrl("https://example.com/?from=A&to=B&mode=cheapest")?.mode,
    ).toBe("stops");
  });

  it("needs both ends", () => {
    expect(getRouteFromUrl("https://example.com/?from=A")).toBeNull();
    expect(getRouteFromUrl("https://example.com/?to=B")).toBeNull();
    expect(getRouteFromUrl("https://example.com/?station=BL15")).toBeNull();
  });
});
