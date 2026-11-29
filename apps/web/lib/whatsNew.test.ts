// apps/web/lib/whatsNew.test.ts
import { describe, it, expect } from "vitest";
import {
  WHATS_NEW_VERSION,
  hasSeenWhatsNew,
  markWhatsNewSeen,
} from "./whatsNew";

function memoryStore() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
  };
}

describe("what's new seen flag", () => {
  it("is unseen until marked, then seen", () => {
    const s = memoryStore();
    expect(hasSeenWhatsNew(s)).toBe(false);
    markWhatsNewSeen(s);
    expect(hasSeenWhatsNew(s)).toBe(true);
  });

  it("shows again when the version changes", () => {
    const s = memoryStore();
    s.setItem("tot.whatsNew.seen", "an-older-batch");
    expect(hasSeenWhatsNew(s)).toBe(false);
    expect(WHATS_NEW_VERSION).not.toBe("an-older-batch");
  });

  it("treats missing or throwing storage as unseen and never throws", () => {
    const throwing = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(hasSeenWhatsNew(null)).toBe(false);
    expect(hasSeenWhatsNew(throwing)).toBe(false);
    expect(() => markWhatsNewSeen(throwing)).not.toThrow();
  });
});
