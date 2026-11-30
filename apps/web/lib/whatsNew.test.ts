// apps/web/lib/whatsNew.test.ts
import { describe, it, expect } from "vitest";
import {
  dismissWhatsNew,
  isWhatsNewDismissed,
  recordWhatsNewShown,
  shouldAutoShowWhatsNew,
  showRouteNewTags,
} from "./whatsNew";

function memoryStore() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
  };
}

describe("what's new", () => {
  it("shows on its own once a day until dismissed", () => {
    const s = memoryStore();
    expect(shouldAutoShowWhatsNew(s, "2026-11-30")).toBe(true);
    recordWhatsNewShown(s, "2026-11-30");
    expect(shouldAutoShowWhatsNew(s, "2026-11-30")).toBe(false);
    expect(shouldAutoShowWhatsNew(s, "2026-12-01")).toBe(true);
  });

  it("never shows on its own once dismissed, and the badges go too", () => {
    const s = memoryStore();
    expect(isWhatsNewDismissed(s)).toBe(false);
    dismissWhatsNew(s);
    expect(isWhatsNewDismissed(s)).toBe(true);
    expect(shouldAutoShowWhatsNew(s, "2026-12-25")).toBe(false);
  });

  it("shows again for a new version even if an older one was dismissed", () => {
    const s = memoryStore();
    s.setItem("tot.whatsNew.dismissed", "an-older-batch");
    expect(isWhatsNewDismissed(s)).toBe(false);
    expect(shouldAutoShowWhatsNew(s, "2026-11-30")).toBe(true);
  });

  it("treats missing or throwing storage as not dismissed and never throws", () => {
    const throwing = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(isWhatsNewDismissed(null)).toBe(false);
    expect(shouldAutoShowWhatsNew(throwing, "2026-11-30")).toBe(true);
    expect(() => dismissWhatsNew(throwing)).not.toThrow();
    expect(() => recordWhatsNewShown(throwing, "2026-11-30")).not.toThrow();
  });
});

describe("route New tags", () => {
  it("stay for the current version even after What's new is dismissed", () => {
    const s = memoryStore();
    dismissWhatsNew(s);
    expect(isWhatsNewDismissed(s)).toBe(true);
    expect(showRouteNewTags()).toBe(true);
  });

  it("retire when the version moves on", () => {
    expect(showRouteNewTags("2027-01-next-batch")).toBe(false);
  });
});
