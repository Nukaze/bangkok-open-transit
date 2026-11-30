// apps/web/lib/whatsNew.ts
//
// When the "What's new" sheet shows on its own, and whether the "new" badges
// still show. Per-browser only, a convenience: with storage blocked or
// cleared the sheet simply shows again, which is harmless.
//
// - Shown on its own at most once per Bangkok calendar day.
// - "Don't show again" dismisses it, and the round "New" badge, for this
//   version.
// - The "New" tags on the station card's From / To buttons ignore that: they
//   point at the feature itself, so they stay for everyone until the version
//   moves on.

/** Bump to announce a new batch: everything shows again for everyone. */
export const WHATS_NEW_VERSION = "2026-11-route-planner";
const DISMISSED_KEY = "tot.whatsNew.dismissed";

/** The batch that introduced the route planner, which the From / To tags
 *  announce. Bumping `WHATS_NEW_VERSION` retires them. */
const ROUTE_TAGS_VERSION = "2026-11-route-planner";

/** Whether the From / To buttons carry their "New" tag. Not stored per
 *  browser: dismissing What's new does not hide it. */
export function showRouteNewTags(version: string = WHATS_NEW_VERSION): boolean {
  return version === ROUTE_TAGS_VERSION;
}
const SHOWN_ON_KEY = "tot.whatsNew.shownOn";

type Store = Pick<Storage, "getItem" | "setItem">;

function read(store: Store | null, key: string): string | null {
  try {
    return store?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function write(store: Store | null, key: string, value: string): void {
  try {
    store?.setItem(key, value);
  } catch {
    // Private mode or blocked storage: it shows again next visit.
  }
}

export function isWhatsNewDismissed(store: Store | null): boolean {
  return read(store, DISMISSED_KEY) === WHATS_NEW_VERSION;
}

export function dismissWhatsNew(store: Store | null): void {
  write(store, DISMISSED_KEY, WHATS_NEW_VERSION);
}

/** `today` is a Bangkok YYYY-MM-DD date. */
export function shouldAutoShowWhatsNew(
  store: Store | null,
  today: string,
): boolean {
  if (isWhatsNewDismissed(store)) return false;
  return read(store, SHOWN_ON_KEY) !== `${WHATS_NEW_VERSION}|${today}`;
}

export function recordWhatsNewShown(store: Store | null, today: string): void {
  write(store, SHOWN_ON_KEY, `${WHATS_NEW_VERSION}|${today}`);
}
