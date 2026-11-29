import { describe, expect, it } from "vitest";
import {
  DEFAULT_ROUTE_ANIMATION,
  readRouteAnimation,
  saveRouteAnimation,
} from "./routeAnimation";

function memoryStore(): Pick<Storage, "getItem" | "setItem"> {
  const data = new Map<string, string>();
  return {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
  };
}

const throwing: Pick<Storage, "getItem" | "setItem"> = {
  getItem: () => {
    throw new Error("blocked");
  },
  setItem: () => {
    throw new Error("blocked");
  },
};

describe("route animation preference", () => {
  it("defaults to linear", () => {
    expect(DEFAULT_ROUTE_ANIMATION).toBe("linear");
    expect(readRouteAnimation(memoryStore())).toBe("linear");
    expect(readRouteAnimation(null)).toBe("linear");
  });

  it("round-trips a saved pick", () => {
    const store = memoryStore();
    saveRouteAnimation(store, "dijkstra");
    expect(readRouteAnimation(store)).toBe("dijkstra");
    saveRouteAnimation(store, "linear");
    expect(readRouteAnimation(store)).toBe("linear");
  });

  it("ignores an unknown stored value", () => {
    const store = memoryStore();
    store.setItem("tot.routeAnimation", "bounce");
    expect(readRouteAnimation(store)).toBe("linear");
  });

  it("falls back to the default when storage is blocked", () => {
    expect(readRouteAnimation(throwing)).toBe("linear");
    expect(() => saveRouteAnimation(throwing, "dijkstra")).not.toThrow();
  });
});
