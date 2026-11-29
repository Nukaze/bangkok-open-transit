// apps/web/lib/whatsNew.ts
//
// Which "What's new" a visitor has already opened. Per-browser only, a
// convenience: when storage is blocked or cleared, the pill simply shows
// again, which is harmless.

/** Bump to announce a new batch; the pill then shows again for everyone. */
export const WHATS_NEW_VERSION = "2026-11-route-planner";
const KEY = "tot.whatsNew.seen";

type Store = Pick<Storage, "getItem" | "setItem">;

export function hasSeenWhatsNew(store: Store | null): boolean {
  try {
    return store?.getItem(KEY) === WHATS_NEW_VERSION;
  } catch {
    return false;
  }
}

export function markWhatsNewSeen(store: Store | null): void {
  try {
    store?.setItem(KEY, WHATS_NEW_VERSION);
  } catch {
    // Private mode or blocked storage: the pill shows again next visit.
  }
}
