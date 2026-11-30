// apps/web/components/HomeClient.tsx
"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from "react";
import dynamic from "next/dynamic";
import {
  buildRouteGraph,
  exploreRoute,
  findRoute,
  isRoutable,
  type RouteSegment,
} from "network-graph";
import { StationPanel } from "./StationPanel";
import { RoutePanel } from "./RoutePanel";
import { LineFilter } from "./LineFilter";
import { StationSearchField, StationSearchResults } from "./StationSearch";
import { ThemeSegmented, ThemeToggle } from "./ThemeToggle";
import { Sheet, type Detent } from "./Sheet";
import { t, type Lang } from "../lib/i18n";
import { LANG_KEY, LangContext, startingLang } from "../lib/lang";
import { LanguagePicker } from "./LanguagePicker";
import { VisitCounter } from "./VisitCounter";
import { MobileBrand } from "./MobileBrand";
import { BuildInfo } from "./BuildInfo";
import { GITHUB_REPO_URL } from "../lib/buildInfo";
import { YearSelector } from "./YearSelector";
import { SelectionRingColorPicker } from "./SelectionRingColorPicker";
import { NearestStationChip } from "./NearestStationChip";
import { nearestStations } from "../lib/nearest-station";
import {
  buildRouteDeepLink,
  buildStationDeepLink,
  getRouteFromUrl,
  getStationIdFromUrl,
} from "../lib/deep-link";
import { isValidAt } from "../lib/asOf";
import {
  type RouteBlock,
  routabilityReason,
  routeLockedForYear,
  todayBangkok,
} from "../lib/route";
import { estimateRoute, lineSpeeds, type EtaSegment } from "../lib/eta";
import {
  INITIAL_ROUTE,
  isRouteActive,
  pickEnd,
  routeReducer,
  sheetBody,
  toMapRoute,
} from "../lib/routeState";
import {
  buildPrefixLineIndex,
  lineColorIndex,
  pickLabelledStations,
  resolveStationLabel,
} from "../lib/stationLabel";
import {
  DEFAULT_ROUTE_ANIMATION,
  readRouteAnimation,
  saveRouteAnimation,
  type RouteAnimationStyle,
} from "../lib/routeAnimation";
import { StationLabelsToggle } from "./StationLabelsToggle";
import { SwitchRow } from "./SwitchRow";
import { WhatsNew } from "./WhatsNew";
import {
  dismissWhatsNew,
  isWhatsNewDismissed,
  showRouteNewTags,
  recordWhatsNewShown,
  shouldAutoShowWhatsNew,
} from "../lib/whatsNew";
import type { Line } from "schema";
import type { FeatureCollection, Point, LineString } from "geojson";
import type { StationWithStatus } from "../lib/types";
import type { MapFocus, MapTheme } from "./Map";

// `maplibre-gl` and friends (pmtiles, @protomaps/basemaps) are ~270KB gzipped
// on their own - CLAUDE.md 7's "First load, compressed: < 300 KB" budget
// can't absorb them in the initial bundle. `next/dynamic` with `ssr: false`
// moves `Map.tsx` (and everything it imports) into a separate chunk that
// downloads after hydration instead of blocking First Contentful Paint. The
// `.then` resolves the named `Map` export to the default export shape
// `next/dynamic` requires.
const NetworkMap = dynamic(
  () => import("./Map").then((mod) => ({ default: mod.Map })),
  {
    ssr: false,
    loading: () => <div className="map-canvas" />,
  },
);

// Visible sheet share on phones when collapsed: the grabber and the search
// field, so the map gets nearly the whole screen. Everything else is a swipe
// up away.
const PEEK_SHARE = 0.15;
// With nothing open the sheet is either out of the way or fully up; a
// station or route card also gets the half detent, where its details and
// the map share the screen.
const DETENTS_BROWSING: readonly Detent[] = ["full", "peek"];
const DETENTS_CARD: readonly Detent[] = ["full", "half", "peek"];

/** network.json's short timetable list (ADR 0003 2.6). */
export interface TimetableSummary {
  id: string;
  kind: string;
  line_ids: string[];
  valid_from: string;
  valid_to: string | null;
  confidence: string;
  source: { title: string; url: string };
}

export function HomeClient({
  stations,
  lines,
  segments,
  timetables,
  networkGeoJson,
}: {
  stations: StationWithStatus[];
  lines: Line[];
  segments: (RouteSegment & EtaSegment)[];
  timetables: TimetableSummary[];
  networkGeoJson: FeatureCollection<Point | LineString>;
}) {
  const [activeLineIds, setActiveLineIds] = useState(
    new Set(lines.map((l) => l.id)),
  );
  const [selectedStation, setSelectedStation] =
    useState<StationWithStatus | null>(null);
  // Per-theme, per-viewer only, no persistence (not asked for) - resets to
  // these defaults on reload. Separate colors per theme because a color that
  // reads clearly against the dark flavor's near-black land often disappears
  // (or looks wrong) against the light flavor's near-white land, and vice
  // versa - same reason `OVERLAY_COLORS` in Map.tsx varies station-dot color
  // by theme. `SelectionRingColorPicker` always edits whichever entry
  // matches the theme currently on screen.
  const [selectionRingColors, setSelectionRingColors] = useState<
    Record<MapTheme, string>
  >({
    light: "#FF0000",
    dark: "#FFFFFF",
  });
  // Starts dark rather than reading `prefers-color-scheme` during render:
  // this component is prerendered to static HTML at build time, where no
  // media query exists, so branching on it here would produce markup that
  // disagrees with the client's first paint. The effect below applies the
  // OS preference after mount, and any explicit toggle then wins.
  const [theme, setTheme] = useState<MapTheme>("dark");
  // Station code badges and name labels. On by default; per-viewer and not
  // persisted, the same as theme and ring color.
  const [showStationLabels, setShowStationLabels] = useState(true);
  // Deliberately not persisted: every visit starts with the animation on, and
  // turning it off lasts for this page only.
  const [animateRoute, setAnimateRoute] = useState(true);
  // Which animation, picked on the route card. Unlike the on/off switch it is
  // remembered: a style is a standing preference. Linear until storage is
  // read after mount, the same prerender rule as `theme`.
  const [routeAnimation, setRouteAnimation] = useState<RouteAnimationStyle>(
    DEFAULT_ROUTE_ANIMATION,
  );
  // Bumped on every pick so the map replays the shown route in that style;
  // otherwise a pick on the same route would change nothing visible.
  const [routeReplay, setRouteReplay] = useState(0);
  // Under reduced motion the map never animates, so the picker would do
  // nothing: it is hidden.
  const [reduceMotion, setReduceMotion] = useState(false);
  useEffect(() => {
    setRouteAnimation(readRouteAnimation(window.localStorage));
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduceMotion(query.matches);
    const onChange = (e: MediaQueryListEvent) => setReduceMotion(e.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  const chooseRouteAnimation = useCallback((style: RouteAnimationStyle) => {
    setRouteAnimation(style);
    saveRouteAnimation(window.localStorage, style);
    setRouteReplay((n) => n + 1);
  }, []);
  // What's new: unknown until the browser is read (no flash of the badges
  // for people who dismissed it). It opens on its own once a Bangkok day
  // until "Don't show again" is ticked, except when the page was opened
  // through a link (a station or a shared route): that visitor came for
  // something specific and the sheet would only be in the way.
  const [whatsNewDismissed, setWhatsNewDismissed] = useState<boolean | null>(
    null,
  );
  const [whatsNewOpen, setWhatsNewOpen] = useState(false);
  useEffect(() => {
    const store = window.localStorage;
    setWhatsNewDismissed(isWhatsNewDismissed(store));
    const params = new URL(window.location.href).searchParams;
    const viaLink = params.has("station") || params.has("from");
    if (!viaLink && shouldAutoShowWhatsNew(store, todayBangkok())) {
      setWhatsNewOpen(true);
    }
  }, []);
  const openWhatsNew = useCallback(() => setWhatsNewOpen(true), []);
  // "Shown today" is recorded when the sheet is closed, not when it opens:
  // if the page reloads before anyone closes it, it simply shows again.
  const closeWhatsNew = useCallback((dontShowAgain: boolean) => {
    setWhatsNewOpen(false);
    recordWhatsNewShown(window.localStorage, todayBangkok());
    if (dontShowAgain) {
      dismissWhatsNew(window.localStorage);
      setWhatsNewDismissed(true);
    }
  }, []);

  useEffect(() => {
    const query = window.matchMedia("(prefers-color-scheme: light)");
    if (query.matches) setTheme("light");
  }, []);

  // UI language: prerendered in English like `theme` above, then after
  // mount the viewer's saved pick, else the browser's preferred languages.
  // Unlike theme it is remembered: a language is a standing preference.
  const [lang, setLang] = useState<Lang>("en");
  useEffect(() => {
    setLang(startingLang());
  }, []);
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  const chooseLang = (next: Lang) => {
    setLang(next);
    try {
      localStorage.setItem(LANG_KEY, next);
    } catch {
      // Not persisted; the pick still holds for this visit.
    }
  };

  // Same prerendered-at-build-time problem as `theme` above: `output:'export'`
  // bakes whatever `new Date()` returns into the static HTML once, at build
  // time, so it can go stale for however long the site sits undeployed.
  // `selectedYear` stays `null` (meaning "unfiltered by date", the same
  // network the map showed before this feature existed) until this effect
  // resolves the visitor's actual current year after mount.
  const [selectedYear, setSelectedYear] = useState<number | null>(null);
  // One year source (Bangkok calendar) for the slider max, the back-to-today
  // target and the route lock, so they cannot disagree around New Year.
  const currentYear = useMemo(() => Number(todayBangkok().slice(0, 4)), []);
  useEffect(() => {
    setSelectedYear(currentYear);
  }, [currentYear]);

  // The earliest year any station's line membership began - the slider's
  // lower bound. Derived from data rather than hardcoded so a future earlier
  // seed (or a later one) doesn't need this component touched.
  const minYear = useMemo(
    () =>
      Math.min(
        ...stations.flatMap((s) =>
          s.validity.map((v) => Number(v.from.slice(0, 4))),
        ),
      ),
    [stations],
  );

  // Past years query as of Dec 31 (matching the existing seed snapshots'
  // convention, e.g. "seed the 2019-12-31 network snapshot"); the current
  // year queries as of today rather than a not-yet-arrived year-end.
  const selectedDate = useMemo(() => {
    if (selectedYear === null) return null;
    return selectedYear === currentYear
      ? todayBangkok()
      : `${selectedYear}-12-31`;
  }, [selectedYear, currentYear]);

  // Route planner. The router only knows today's network, so its graph is
  // built once for today (Bangkok date) and any other selected year locks it.
  const [route, dispatchRoute] = useReducer(routeReducer, INITIAL_ROUTE);
  // Why the last pick was refused (closed or planned station); transient,
  // cleared by the next successful pick or a clear.
  const [routeNote, setRouteNote] = useState<RouteBlock>(null);
  const routeLocked = routeLockedForYear(selectedYear, currentYear);
  const routeGraph = useMemo(
    () => buildRouteGraph(stations, segments, todayBangkok()),
    [stations, segments],
  );
  // `exploreRoute` is `findRoute` plus the settle trace the map replays as
  // the exploration wave; memoized so a re-render does not replay it.
  const routeSearch = useMemo(
    () =>
      route.from !== null && route.to !== null && !routeLocked
        ? exploreRoute(routeGraph, route.from, route.to, route.mode)
        : null,
    [routeGraph, route.from, route.to, route.mode, routeLocked],
  );
  const routeResult = routeSearch?.result ?? null;
  // Approximate travel time (ADR 0003 2.7): sourced run times where the
  // dataset has them, modelled from line speeds elsewhere.
  const speeds = useMemo(() => lineSpeeds(segments, lines), [segments, lines]);
  const segmentById = useMemo(
    () => new Map(segments.map((s) => [s.id, s])),
    [segments],
  );
  const eta = useMemo(
    () =>
      routeResult && routeResult.legs.length > 0
        ? estimateRoute(routeResult, segmentById, speeds)
        : null,
    [routeResult, segmentById, speeds],
  );
  const etaTimetable = useMemo(
    () =>
      eta && !eta.estimated
        ? (timetables.find((t) => t.id === eta.timetables[0]) ?? null)
        : null,
    [eta, timetables],
  );
  const mapRoute = useMemo(
    () =>
      routeSearch?.result && route.from !== null && route.to !== null
        ? (() => {
            const base = toMapRoute(routeSearch.result, route.from, route.to);
            return base && { ...base, explored: routeSearch.settled };
          })()
        : null,
    [routeSearch, route.from, route.to],
  );
  // Dragging the year away from today makes the route meaningless: drop it.
  useEffect(() => {
    if (routeLocked) {
      dispatchRoute({ type: "clear" });
      setRouteNote(null);
    }
  }, [routeLocked]);

  // Stable across re-renders as long as the `stations` prop (loaded once at
  // build time) doesn't change, so it doesn't force `Map`'s effect (which
  // depends on this callback) to tear down and recreate the map on every
  // unrelated render.
  const stationById = useMemo(
    () => new Map(stations.map((s) => [s.id, s])),
    [stations],
  );
  const lineColorById = useMemo(() => lineColorIndex(lines), [lines]);
  const prefixLine = useMemo(() => buildPrefixLineIndex(stations), [stations]);
  // Deep-link write: selecting a station - from the map or from search -
  // opens its panel and pushes a shareable `?station=` URL via
  // `buildStationDeepLink`, so a copied URL reopens the same station on load
  // (via the read-side effect below). Both selection paths route through
  // this one handler so "shareable deep links" (this task's commit message)
  // actually covers the primary interaction (clicking a station on the map),
  // not just the new search box.
  const handleSelectStation = useCallback((station: StationWithStatus) => {
    setSelectedStation(station);
    window.history.replaceState(null, "", buildStationDeepLink(station.id));
  }, []);

  // Deep-link read: on mount, check the URL for a `?station=` param (per
  // brief Step 7 - originally written against `page.tsx`, redirected here
  // since Task 15 moved all interactive state into this Client Component)
  // and open that station's panel if it exists in this build's data. Runs
  // once per `stationById` identity (stable across re-renders per the
  // `useMemo` above, so effectively "once on mount" in practice) rather than
  // on every render. Uses `setSelectedStation` directly rather than
  // `handleSelectStation` - the URL already has this param, so rewriting it
  // via `replaceState` here would be a harmless but pointless no-op.
  // Remembers which station the link opened, so the map flies to it (below).
  const deepLinkIdRef = useRef<string | null>(null);
  useEffect(() => {
    // A shared route (`?from=&to=&mode=`) opens the route card directly.
    // Both ends must exist and be open today; otherwise the link falls back
    // to the plain map rather than a half-filled or impossible route.
    const shared = getRouteFromUrl(window.location.href);
    if (
      shared &&
      stationById.has(shared.from) &&
      stationById.has(shared.to) &&
      isRoutable(routeGraph, shared.from) &&
      isRoutable(routeGraph, shared.to)
    ) {
      dispatchRoute({ type: "from", id: shared.from });
      dispatchRoute({ type: "to", id: shared.to });
      dispatchRoute({ type: "mode", mode: shared.mode });
      setDetent("half");
      return;
    }
    const stationId = getStationIdFromUrl(window.location.href);
    if (stationId) {
      const station = stationById.get(stationId);
      if (station) {
        deepLinkIdRef.current = station.id;
        setSelectedStation(station);
      }
    }
  }, [stationById, routeGraph]);

  // URL write for routes: a finished route is the shareable state, so its
  // link replaces the station one; an unfinished or cleared route hands the
  // URL back to the selected station (or the bare map). Skips the first
  // run so the read above sees the link the page was opened with.
  const urlSyncReadyRef = useRef(false);
  useEffect(() => {
    if (!urlSyncReadyRef.current) {
      urlSyncReadyRef.current = true;
      return;
    }
    const next =
      route.from && route.to
        ? buildRouteDeepLink(route.from, route.to, route.mode)
        : selectedStation
          ? buildStationDeepLink(selectedStation.id)
          : window.location.pathname;
    window.history.replaceState(null, "", next);
  }, [route.from, route.to, route.mode, selectedStation]);

  // The line filter has to branch on geometry: a station Point is visible when
  // any line it serves is active, whereas a segment LineString carries its own
  // `line` id and is visible when that one line is active. Testing every
  // feature against `visibleStationIds` (as this did before segments existed)
  // would drop every LineString, since a segment id is never a station id.
  //
  // The date filter (`selectedDate === null` means unfiltered, matching
  // pre-feature behavior) layers on top of that, per feature type: a station
  // is visible when the SAME validity window that grants it an active line
  // also covers the date (a station's line membership and its open dates
  // travel together on one window), a segment when any of its own validity
  // windows - denormalized onto the geojson feature by `assembleNetwork` -
  // covers the date.
  // Hoisted out of `filteredGeoJson` so the nearest-station lookup below
  // searches exactly the stations the map is drawing, not a second copy of
  // the filter that could drift from it.
  const visibleStations = useMemo(
    () =>
      stations.filter((s) =>
        s.validity.some(
          (v) =>
            activeLineIds.has(v.line) &&
            (selectedDate === null || isValidAt(v, selectedDate)),
        ),
      ),
    [activeLineIds, stations, selectedDate],
  );

  const filteredGeoJson = useMemo(() => {
    const visibleStationIds = new Set(visibleStations.map((s) => s.id));

    // Station labels (code badge + name) depend on the same date and line
    // filter as visibility - a code changes on renumbering, a two-line
    // station's ring and codes change with the line filter - so they are
    // resolved here, per render of the filter, and written onto the feature
    // properties the map's symbol layers read. Nothing label-related is baked
    // into network.geojson at build time; `stations` already carries it.
    const labels = new Map(
      visibleStations.map((s) => [
        s.id,
        resolveStationLabel(
          s,
          selectedDate,
          activeLineIds,
          lineColorById,
          prefixLine,
        ),
      ]),
    );
    const labelled = pickLabelledStations(
      visibleStations.map((s) => ({
        id: s.id,
        name_th: s.name_th,
        interchange_group: s.interchange_group,
        openedFrom: labels.get(s.id)?.openedFrom ?? "",
      })),
    );

    return {
      ...networkGeoJson,
      features: networkGeoJson.features.flatMap((f) => {
        if (f.geometry.type === "LineString") {
          if (!activeLineIds.has(f.properties?.line)) return [];
          if (selectedDate === null) return [f];
          const validity = (f.properties?.validity ?? []) as {
            from: string;
            to: string | null;
          }[];
          return validity.some((v) => isValidAt(v, selectedDate)) ? [f] : [];
        }
        const id = f.properties?.id as string;
        if (!visibleStationIds.has(id)) return [];
        const label = labels.get(id)!;
        return [
          {
            ...f,
            properties: {
              ...f.properties,
              status: stationById.get(id)?.status,
              // Newline-joined: a two-code station (PP16 over BL10) renders
              // as a stacked badge, the way printed Bangkok maps show it.
              codes: label.codes.join("\n"),
              ring_color: label.ringColor,
              show_name: labelled.has(id),
              // Lower places first in MapLibre symbol collision, so
              // interchanges (multi-code or multi-line) keep their badge
              // when a crowded zoom has to drop some.
              label_rank: label.codes.length > 1 || label.interchange ? 0 : 1,
            },
          },
        ];
      }),
    } as FeatureCollection<Point | LineString>;
  }, [
    visibleStations,
    stationById,
    networkGeoJson,
    selectedDate,
    activeLineIds,
    lineColorById,
    prefixLine,
  ]);

  // Device position from the map's geolocate control. Never leaves the
  // browser: the public plane is static (CLAUDE.md 2.4), so there is nowhere
  // to send it, and nothing here should start doing so.
  const [userLocation, setUserLocation] = useState<{
    lat: number;
    lon: number;
  } | null>(null);
  const [geolocateError, setGeolocateError] = useState<number | null>(null);

  const handleUserLocation = useCallback(
    (coords: { lat: number; lon: number; accuracy: number }) => {
      setUserLocation({ lat: coords.lat, lon: coords.lon });
      setGeolocateError(null);
    },
    [],
  );

  // A GPS fix answers "where can I board now", so only stations a rider can
  // actually use today count, on top of whatever the map is showing.
  // `status` is the build-time derived current state (CLAUDE.md 9).
  const nearest = useMemo(() => {
    if (!userLocation) return null;
    const boardable = visibleStations.filter(
      (s) => s.status === "operational" || s.status === "trial",
    );
    return nearestStations(userLocation, boardable, 1)[0] ?? null;
  }, [userLocation, visibleStations]);

  // Sheet state. A selected station opens the sheet halfway, the way Waymo
  // raises its trip card; focusing search opens it fully for the keyboard.
  const [detent, setDetent] = useState<Detent>("peek");
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);

  // Where the map should fly to. A fresh object per request (with `n`), so
  // picking the same station twice still re-centres on it.
  const [focus, setFocus] = useState<MapFocus | null>(null);
  const flyTo = useCallback((station: StationWithStatus) => {
    const { lon, lat } = station.coords.geo;
    setFocus((prev) => ({ lon, lat, n: (prev?.n ?? 0) + 1 }));
  }, []);

  const openStation = useCallback(
    (station: StationWithStatus, fly: boolean) => {
      setQuery("");
      searchRef.current?.blur();
      handleSelectStation(station);
      if (fly) flyTo(station);
      // Drop out of the full-height search state so the map is visible again.
      setDetent("half");
    },
    [handleSelectStation, flyTo],
  );

  // While a route is half-built, picking a station fills the empty end
  // instead of opening its panel. Returns true when it consumed the pick
  // (including the both-ends-set case, where the route panel just stays).
  // `completes` is true when the pick finished a route that exists: the map
  // fits that route itself, so the caller must not also fly to the station.
  const fillRouteEnd = useCallback(
    (id: string): { completes: boolean } | null => {
      if (!isRouteActive(route)) return null;
      const station = stationById.get(id);
      const routable = isRoutable(routeGraph, id);
      const { action, blocked } = pickEnd(route, id, routable);
      let completes = false;
      if (action) {
        dispatchRoute(action);
        setRouteNote(null);
        const other = action.type === "from" ? route.to : route.from;
        const from = action.type === "from" ? id : other;
        const to = action.type === "to" ? id : other;
        completes =
          from !== null &&
          to !== null &&
          !routeLocked &&
          findRoute(routeGraph, from, to, route.mode) !== null;
      } else if (blocked && station) {
        setRouteNote(
          routabilityReason(station, routable, selectedYear, currentYear),
        );
      }
      return { completes };
    },
    [route, routeLocked, routeGraph, stationById, selectedYear, currentYear],
  );

  // Picked from a list (search results, nearest station): the station may be
  // anywhere, so the map flies to it.
  const selectFromSheet = useCallback(
    (station: StationWithStatus) => {
      const filled = fillRouteEnd(station.id);
      if (filled) {
        setQuery("");
        searchRef.current?.blur();
        if (!filled.completes) flyTo(station);
        setDetent("half");
        return;
      }
      openStation(station, true);
    },
    [fillRouteEnd, openStation, flyTo],
  );

  // A station clicked on the map wins over an in-progress search: the body
  // shows search results whenever `query` is non-empty, so without clearing
  // it here the clicked station's details would stay hidden behind them.
  // The map doesn't move: the station is already where the user clicked.
  const selectFromMap = useCallback(
    (id: string) => {
      const station = stationById.get(id);
      if (station && fillRouteEnd(id) !== null) {
        setQuery("");
        setDetent("half");
      } else if (station) openStation(station, false);
      else setSelectedStation(null);
    },
    [stationById, openStation, fillRouteEnd],
  );

  // A shared `?station=` link: fly there once on load, like a search pick.
  // Keyed on the id the deep-link read recorded, not on the URL, because
  // every later selection writes the same `?station=` param.
  useEffect(() => {
    if (selectedStation && selectedStation.id === deepLinkIdRef.current) {
      deepLinkIdRef.current = null;
      flyTo(selectedStation);
    }
  }, [selectedStation, flyTo]);

  // Opening a station from the map (or a deep link) raises the sheet so its
  // details are visible; closing drops it back to the peek.
  useEffect(() => {
    if (selectedStation) setDetent((d) => (d === "full" ? d : "half"));
  }, [selectedStation]);

  const closeStation = useCallback(() => {
    setSelectedStation(null);
    setDetent("peek");
    window.history.replaceState(null, "", window.location.pathname);
  }, []);

  // The UI chrome follows the map theme so the two never disagree.
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  const startRoute = (type: "from" | "to") => {
    if (!selectedStation) return;
    dispatchRoute({ type, id: selectedStation.id });
    setDetent("half");
  };

  const kind = sheetBody(query, route, selectedStation?.id ?? null);
  const cardOpen = kind === "station" || kind === "route";
  // Half exists only for a card: once the card is gone (closed, cleared, or
  // any other path back to browsing), a sheet left there drops to the peek.
  useEffect(() => {
    if (kind === "default" && detent === "half") setDetent("peek");
  }, [kind, detent]);
  let body: ReactNode;
  if (kind === "search") {
    body = (
      <StationSearchResults
        stations={stations}
        lines={lines}
        query={query.trim()}
        onSelect={selectFromSheet}
      />
    );
  } else if (kind === "route") {
    body = (
      <RoutePanel
        from={route.from ? (stationById.get(route.from) ?? null) : null}
        to={route.to ? (stationById.get(route.to) ?? null) : null}
        mode={route.mode}
        result={routeResult}
        eta={eta}
        etaTimetable={etaTimetable}
        lines={lines}
        stationById={stationById}
        onSwap={() => dispatchRoute({ type: "swap" })}
        onMode={(mode) => dispatchRoute({ type: "mode", mode })}
        note={routeNote}
        onUnset={(end) => {
          dispatchRoute({ type: "unset", end });
          setRouteNote(null);
        }}
        // × closes the route the way it closes a station card: everything
        // goes, including the station the route was started from, and the
        // sheet drops back to the peek.
        onClear={() => {
          dispatchRoute({ type: "clear" });
          setRouteNote(null);
          closeStation();
        }}
        animation={
          animateRoute && !reduceMotion
            ? { style: routeAnimation, onChange: chooseRouteAnimation }
            : null
        }
      />
    );
  } else if (kind === "station" && selectedStation) {
    body = (
      <StationPanel
        station={selectedStation}
        lines={lines}
        onClose={closeStation}
        onRouteFrom={() => startRoute("from")}
        onRouteTo={() => startRoute("to")}
        routeBlock={routabilityReason(
          selectedStation,
          isRoutable(routeGraph, selectedStation.id),
          selectedYear,
          currentYear,
        )}
        onBackToToday={() => setSelectedYear(currentYear)}
        markNew={showRouteNewTags()}
      />
    );
  } else {
    body = (
      <>
        {/* Line chips come first: the peek only reaches the top group, and a
            nearest-station row above it would push the chips out of the
            collapsed sheet once a location fix (or error) arrives. */}
        <LineFilter
          lines={lines}
          activeLineIds={activeLineIds}
          onToggle={(id) =>
            setActiveLineIds((prev) => {
              const next = new Set(prev);
              next.has(id) ? next.delete(id) : next.add(id);
              return next;
            })
          }
          onShowAll={() => setActiveLineIds(new Set(lines.map((l) => l.id)))}
          onHideAll={() => setActiveLineIds(new Set())}
          onSetLines={(ids, visible) =>
            setActiveLineIds((prev) => {
              const next = new Set(prev);
              for (const id of ids) visible ? next.add(id) : next.delete(id);
              return next;
            })
          }
        />
        <NearestStationChip
          nearest={nearest}
          errorCode={geolocateError}
          onSelect={selectFromSheet}
        />
        <section className="section">
          <h2 className="section-title">{t("map_settings", lang)}</h2>
          <div className="list">
            <ThemeSegmented theme={theme} onChange={setTheme} />
            <LanguagePicker onChange={chooseLang} />
            <StationLabelsToggle
              on={showStationLabels}
              onChange={setShowStationLabels}
            />
            <SwitchRow
              label={t("route_animation", lang)}
              on={animateRoute}
              onChange={setAnimateRoute}
            />
            <button type="button" className="row" onClick={openWhatsNew}>
              <span className="row-main row-title">
                {t("whats_new_title", lang)}
              </span>
            </button>
            <SelectionRingColorPicker
              theme={theme}
              color={selectionRingColors[theme]}
              onChange={(color) =>
                setSelectionRingColors((prev) => ({ ...prev, [theme]: color }))
              }
            />
          </div>
        </section>
        {/* Last: dragging the year fades the rest of the sheet away (see
            YearSelector), so from the bottom the whole map above it shows
            the network change - and the bottom is where a thumb lands on
            a raised sheet. */}
        {selectedYear !== null && (
          <YearSelector
            year={selectedYear}
            minYear={minYear}
            maxYear={currentYear}
            onChange={setSelectedYear}
          />
        )}
        <nav className="footer-links" aria-label={t("project", lang)}>
          <a href="/download">{t("download_dataset", lang)}</a>
          <a href={GITHUB_REPO_URL} target="_blank" rel="noopener noreferrer">
            GitHub
          </a>
          {/* Right under the links it explains: data date for Download,
              build commit for GitHub. The view counter follows as its own
              group. */}
          <BuildInfo />
          <VisitCounter />
        </nav>
      </>
    );
  }

  return (
    <LangContext.Provider value={lang}>
      <NetworkMap
        networkGeoJson={filteredGeoJson}
        routeSourceGeoJson={networkGeoJson}
        onStationClick={selectFromMap}
        focus={focus}
        route={mapRoute}
        theme={theme}
        // A drawn route marks its own ends (start ring, destination pin), so
        // the selection pulse would only stack a second ring on the origin.
        selectedStationId={
          mapRoute === null ? (selectedStation?.id ?? null) : null
        }
        selectionRingColor={selectionRingColors[theme]}
        showStationLabels={showStationLabels}
        animateRoute={animateRoute}
        routeAnimation={routeAnimation}
        routeReplay={routeReplay}
        onUserLocation={handleUserLocation}
        onGeolocateError={setGeolocateError}
      />
      <MobileBrand />
      <div className="fab-stack">
        <ThemeToggle theme={theme} onChange={setTheme} />
        {whatsNewDismissed === false && (
          <button
            type="button"
            className="fab whats-new-badge"
            onClick={openWhatsNew}
            aria-label={t("whats_new_title", lang)}
          >
            {/* A word, not a sparkle: a sparkle now reads as "AI". */}
            <span className="whats-new-badge-text">
              {t("whats_new_badge", lang)}
            </span>
          </button>
        )}
      </div>
      <Sheet
        detent={detent}
        onDetentChange={setDetent}
        peekShare={PEEK_SHARE}
        detents={cardOpen ? DETENTS_CARD : DETENTS_BROWSING}
        expandKey={selectedStation?.id ?? null}
        header={
          <>
            <div className="brand">
              <span className="brand-mark" aria-hidden="true">
                {/* The favicon's mark at 512px: the .ico tops out at 32px,
                    blurry at this size on high-DPI screens. Root-relative per
                    CLAUDE.md 3 (no hardcoded domain). */}
                <img src="/route_amethyst.png" alt="" width={32} height={32} />
              </span>
              <span className="brand-name">Thai Open Transit</span>
              <span className="brand-beta">{t("beta", lang)}</span>
            </div>
            <StationSearchField
              query={query}
              onQueryChange={setQuery}
              onFocus={() => setDetent("full")}
              inputRef={searchRef}
            />
          </>
        }
      >
        {body}
      </Sheet>
      {whatsNewOpen && <WhatsNew onClose={closeWhatsNew} />}
    </LangContext.Provider>
  );
}
