// apps/web/components/Map.tsx
"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
// maplibre-gl@6 ships ESM-only with no default export (verified against the
// installed package's .d.ts - Turbopack: "Export default doesn't exist");
// the brief's `import maplibregl from 'maplibre-gl'` doesn't resolve. A
// namespace import preserves every other line unchanged (maplibregl.Map,
// maplibregl.addProtocol, maplibregl.removeProtocol all exist as named
// exports).
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { Protocol } from "pmtiles";
import { layers, namedFlavor } from "@protomaps/basemaps";
import { PUBLIC_BASE_URL } from "../lib/constants";
import type { Feature, FeatureCollection, Point, LineString } from "geojson";
import { MapControls } from "./MapControls";
import type { MapRoute } from "../lib/routeState";
import { buildRoutePath, drawRoutePath } from "../lib/routeDraw";
import { buildExploreFeatures } from "../lib/routeExplore";
import type { RouteAnimationStyle } from "../lib/routeAnimation";
import type { Position } from "geo-utils";
import { DESKTOP_QUERY } from "./Sheet";

// The first-load camera, which the controls' reset button flies back to.
// Centred on N4 Sanam Pao (coords from data/source/stations/N4.json). Zoom
// follows the layout breakpoint (Sheet's DESKTOP_QUERY): a phone shows less
// map, so it starts wider. Read at call time, so reset matches the layout
// the window has now, not the one it loaded with.
function homeView(): { center: [number, number]; zoom: number } {
  const desktop = window.matchMedia(DESKTOP_QUERY).matches;
  return { center: [100.5421, 13.7726], zoom: desktop ? 11 : 10.5 };
}

export type MapTheme = "light" | "dark";

/** A camera target; `n` makes each request distinct, even to the same spot. */
export type MapFocus = { lon: number; lat: number; n: number };
// Close enough to read the station's badge and its neighbours; never zooms
// out if the user is already closer.
const FOCUS_MIN_ZOOM = 14;
// Half the desktop panel's footprint (432px wide + 16px inset each side),
// so the station lands in the middle of the map area right of it.
const FOCUS_PANEL_OFFSET_X = 232;
// The OSMF attribution guidelines allow collapsing credits "automatically
// after five seconds".
const CREDITS_FOLD_MS = 5000;

// `StyleSpecification` lives in `@maplibre/maplibre-gl-style-spec`, which is a
// transitive dependency here, not a declared one - importing it directly would
// mean depending on a package apps/web never installed. `MapOptions["style"]`
// is the same type reached through maplibre-gl's own public exports.
type MapStyle = NonNullable<maplibregl.MapOptions["style"]>;

// The network overlay sits on top of the basemap, so its colors have to move
// with the flavor: what reads against the light flavor's near-white land
// disappears into the dark flavor's near-black land, and vice versa. Kept
// adjacent to the flavor name so the two cannot drift apart.
//
// Station dots and badge rings take their own line's color (`ring_color`,
// resolved in HomeClient); `interchange` is the neutral ring for a station
// two visible lines share, where picking one line's color would misstate it.
// Badge TEXT is never line-colored: yellow (#FFD400) and gold (#A58704) on a
// white badge are unreadable, so the line color stays on the ring and the
// code uses the theme's ink.
interface OverlayColors {
  suspended: string;
  interchange: string;
  dotStroke: string;
  badgeFill: string;
  badgeText: string;
  nameTh: string;
  nameEn: string;
  halo: string;
  /** Route start ring; matches the panel's `--accent` token. */
  routeStart: string;
  /** Route destination pin; matches the panel's `--close` token. */
  routeEnd: string;
}
const OVERLAY_COLORS: Record<MapTheme, OverlayColors> = {
  light: {
    suspended: "#9ca3af",
    interchange: "#111827",
    dotStroke: "#ffffff",
    badgeFill: "#ffffff",
    badgeText: "#111827",
    nameTh: "#111827",
    nameEn: "#4b5563",
    halo: "#ffffff",
    routeStart: "#007aff",
    routeEnd: "#c2413f",
  },
  dark: {
    suspended: "#6b7280",
    interchange: "#e5e7eb",
    dotStroke: "#0f172a",
    badgeFill: "#0f172a",
    badgeText: "#f8fafc",
    nameTh: "#f1f5f9",
    nameEn: "#94a3b8",
    halo: "#0b1220",
    routeStart: "#0a84ff",
    routeEnd: "#f2787a",
  },
};

// Layers the station-labels toggle shows and hides together, with the paint
// properties that fade each one.
const LABEL_LAYER_IDS = ["station-names", "station-badges"] as const;
type PaintPropertyName = Parameters<maplibregl.Map["setPaintProperty"]>[1];
const LABEL_OPACITY_PROPS: Record<
  (typeof LABEL_LAYER_IDS)[number],
  PaintPropertyName[]
> = {
  "station-names": ["text-opacity"],
  "station-badges": ["text-opacity", "icon-opacity"],
};

// One duration for every part of the labels toggle - label fade and dot
// resize - so they read as a single motion. Matches MapLibre's own symbol
// placement fade (`fadeDuration`, 300ms by default).
const LABEL_FADE_MS = 300;
const LABEL_FADE = { duration: LABEL_FADE_MS, delay: 0 };

// Upper bound on waiting for the label layers to be placed again after they
// are switched back on (see the toggle effect). Normally ~250ms; the
// fallback covers a view with no label in it to detect, and keeps a stalled
// tile load from leaving the labels at opacity 0 forever.
const LABEL_READY_FALLBACK_MS = 600;

// While a route is shown, everything else steps back to this opacity so the
// route reads at a glance without hiding the surrounding network.
const ROUTE_DIM_OPACITY = 0.25;

// Long enough to read as the route travelling from origin to destination,
// short enough that nobody waits for it.
const ROUTE_DRAW_MS = 1000;

// Exploration wave before the draw-in: the part of the network the search
// settled lights up in settle order, then fades once the route is drawn.
// Wave + draw-in + fade stays near 2 s so nobody waits for the route.
const ROUTE_EXPLORE_MS = 700;
const ROUTE_EXPLORE_FADE_MS = 300;
// Brighter than the dimmed network, quieter than the route itself.
const ROUTE_EXPLORE_OPACITY = 0.7;

// Desktop panel footprint (432px + 16px inset each side) plus breathing room,
// and the half-raised phone sheet's share of the map height. On a phone the
// brand pill and attribution row cover the top, and the map-control row sits
// just above the sheet, so both get their own clearance or the route's ends
// land underneath them.
const ROUTE_FIT_PADDING = {
  desktopLeft: 504,
  edge: 56,
  phoneSheetShare: 0.5,
  phoneTop: 104,
  phoneAboveSheet: 84,
};

type LineOpacity = NonNullable<
  Extract<maplibregl.AddLayerObject, { type: "line" }>["paint"]
>["line-opacity"];

// Base segment opacity per SPEC 3.3 status, scaled down while a route shows.
function segmentOpacity(dim: boolean): LineOpacity {
  const base: Extract<LineOpacity, unknown[]> = [
    "match",
    ["get", "status"],
    "approved",
    0.5,
    "planned",
    0.6,
    1,
  ];
  return dim ? ["*", base, ROUTE_DIM_OPACITY] : base;
}

// The single source of truth for what label opacity is when labels are on:
// the toggle effect and the route effect both read it, so neither can
// overwrite the other with a stale value. While a route shows, its own
// stations keep full opacity and every other label dims. Labels that are off
// stay 0 and are not this function's business.
function labelOnOpacity(route: MapRoute | null): number | PaintExpression {
  if (!route) return 1;
  return [
    "case",
    ["in", ["get", "id"], ["literal", route.stationIds]],
    1,
    ROUTE_DIM_OPACITY,
  ];
}

// Features of the route layers: the route's segments as lines, its stations
// as points tagged with how prominently to draw them. `collection` is the
// unfiltered network: the route ignores the line filter, so it must still
// draw over hidden lines. `styled` is the filtered collection, used only to
// borrow each visible station's `ring_color`.
function buildRouteCollection(
  collection: FeatureCollection<Point | LineString>,
  styled: FeatureCollection<Point | LineString>,
  route: MapRoute | null,
): FeatureCollection<Point | LineString> {
  if (!route) return { type: "FeatureCollection", features: [] };
  const ringColors = new globalThis.Map<string, unknown>();
  for (const f of styled.features) {
    const id: unknown = f.properties?.id;
    if (f.geometry.type === "Point" && typeof id === "string") {
      ringColors.set(id, f.properties?.ring_color);
    }
  }
  const segments = new Set(route.segmentIds);
  const stops = new Set(route.stationIds);
  const [origin, destination] = route.endpointIds;
  const interchanges = new Set(route.interchangeIds);
  const features: Feature<Point | LineString>[] = [];
  for (const f of collection.features) {
    const id: unknown = f.properties?.id;
    if (typeof id !== "string") continue;
    if (f.geometry.type === "LineString" && segments.has(id)) {
      features.push(f);
    } else if (f.geometry.type === "Point" && stops.has(id)) {
      const role =
        id === origin
          ? "origin"
          : id === destination
            ? "destination"
            : interchanges.has(id)
              ? "interchange"
              : "via";
      // A hidden line's station has no entry, so `route-stops` falls back to
      // the interchange color via its `coalesce`.
      features.push({
        ...f,
        properties: {
          ...f.properties,
          role,
          ...(ringColors.has(id) ? { ring_color: ringColors.get(id) } : {}),
        },
      });
    }
  }
  return { type: "FeatureCollection", features };
}

// Layers that select a station when clicked (see the `load` handler).
const STATION_HIT_LAYER_IDS = ["stations", "station-badges"];

// With labels on, the dot shrinks to fit inside the code badge drawn over
// it, and the badge takes over as the click target. With labels off the dot
// is the only target, so it keeps the original, touch-friendly size.
function stationDotRadius(showStationLabels: boolean): PaintExpression {
  return showStationLabels
    ? ["interpolate", ["linear"], ["zoom"], 8, 2.5, 12, 5, 16, 7]
    : ["interpolate", ["linear"], ["zoom"], 8, 2, 12, 8, 16, 16];
}

// The selection ring follows the same toggle. With labels on it clears the
// code badge (about 18px tall, 36px wide for a four-character code) rather
// than the dot under it, so it reads around the badge instead of slicing
// through its text; a stacked two-code badge (PP16 over BL10) is twice as
// tall, so its ring scales up with it. With labels off there is no badge,
// so the ring hugs the larger dot as it always did.
function selectionRingRadius(showStationLabels: boolean): PaintExpression {
  if (!showStationLabels) {
    return ["interpolate", ["linear"], ["zoom"], 8, 8, 12, 14, 16, 22];
  }
  const stacked: PaintExpression = [
    "case",
    ["in", "\n", ["coalesce", ["get", "codes"], ""]],
    1.45,
    1,
  ];
  return [
    "interpolate",
    ["linear"],
    ["zoom"],
    8,
    ["*", 10, stacked],
    12,
    ["*", 19, stacked],
    16,
    ["*", 26, stacked],
  ];
}

function setLabelOpacityTransition(
  map: maplibregl.Map,
  transition: { duration: number; delay: number },
): void {
  for (const id of LABEL_LAYER_IDS) {
    if (!map.getLayer(id)) continue;
    for (const prop of LABEL_OPACITY_PROPS[id]) {
      map.setPaintProperty(
        id,
        `${prop}-transition` as PaintPropertyName,
        transition,
      );
    }
  }
}

// Badge images are generated on demand (see `drawBadgeImage`) under an id
// that encodes both colors, so the style can request any fill/ring pair by
// expression and the `styleimagemissing` handler can rebuild it from the id
// alone - including after a theme switch's `setStyle`, which drops every
// image added at runtime.
const BADGE_IMAGE_PREFIX = "badge|";

// Destination pin, drawn on demand like the badges: `route-pin|<fill>|<hole>`.
// The same teardrop as `RouteEndIcon` (icons.tsx), at 2x for sharp edges.
const ROUTE_PIN_PREFIX = "route-pin|";
const PIN_W = 36;
const PIN_H = 46;

function drawRoutePin(
  fill: string,
  hole: string,
): { image: ImageData; options: { pixelRatio: number } } | null {
  const canvas = document.createElement("canvas");
  canvas.width = PIN_W;
  canvas.height = PIN_H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const cx = PIN_W / 2;
  const r = 15;
  const cy = r + 2;
  ctx.beginPath();
  ctx.moveTo(cx, PIN_H - 2);
  ctx.bezierCurveTo(cx - 3, PIN_H - 12, cx - r, cy + 10, cx - r, cy);
  ctx.arc(cx, cy, r, Math.PI, 0);
  ctx.bezierCurveTo(cx + r, cy + 10, cx + 3, PIN_H - 12, cx, PIN_H - 2);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = hole;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, 5.5, 0, Math.PI * 2);
  ctx.fillStyle = hole;
  ctx.fill();
  return {
    image: ctx.getImageData(0, 0, PIN_W, PIN_H),
    options: { pixelRatio: 2 },
  };
}

// A rounded rectangle drawn at 2x and declared stretchable, so
// `icon-text-fit` grows it around a 2-character code ("A1"), a 4-character
// one ("BL15"), or a stacked two-code interchange (PP16 over BL10) without
// distorting the corners. Coordinates below are in 2x image pixels.
const BADGE_PX = 40;
const BADGE_RADIUS = 14;
const BADGE_BORDER = 5;

function drawBadgeImage(
  fill: string,
  ring: string,
): {
  image: ImageData;
  options: Parameters<maplibregl.Map["addImage"]>[2];
} | null {
  const canvas = document.createElement("canvas");
  canvas.width = BADGE_PX;
  canvas.height = BADGE_PX;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  // Traced with `arcTo` rather than `ctx.roundRect`, which Safari < 16 and
  // Firefox < 112 lack: there it would throw inside the image resolver and
  // leave every badge blank.
  const lo = BADGE_BORDER / 2;
  const hi = BADGE_PX - BADGE_BORDER / 2;
  ctx.beginPath();
  ctx.moveTo(lo + BADGE_RADIUS, lo);
  ctx.arcTo(hi, lo, hi, hi, BADGE_RADIUS);
  ctx.arcTo(hi, hi, lo, hi, BADGE_RADIUS);
  ctx.arcTo(lo, hi, lo, lo, BADGE_RADIUS);
  ctx.arcTo(lo, lo, hi, lo, BADGE_RADIUS);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = BADGE_BORDER;
  ctx.strokeStyle = ring;
  ctx.stroke();
  return {
    image: ctx.getImageData(0, 0, BADGE_PX, BADGE_PX),
    options: {
      pixelRatio: 2,
      // Only the straight middle band stretches; the corners stay fixed.
      stretchX: [[BADGE_RADIUS + 2, BADGE_PX - BADGE_RADIUS - 2]],
      stretchY: [[BADGE_RADIUS + 2, BADGE_PX - BADGE_RADIUS - 2]],
      // The box the code text is fitted into: inside the border, with a
      // little more side padding than top/bottom, like a printed roundel.
      content: [12, 8, BADGE_PX - 12, BADGE_PX - 8],
    },
  };
}

// Fallback only - `HomeClient` always passes an explicit `selectionRingColor`
// (one value per `MapTheme`, user-configurable via `SelectionRingColorPicker`),
// so
// this is just what a bare `<Map>` with the prop omitted falls back to.
const DEFAULT_SELECTION_RING_COLOR = "#FFFFFF";

// Selection ring pulse: a slow breathe on stroke width/opacity rather than on
// `circle-radius` - the radius is a zoom-interpolated expression (see
// `station-selection`'s paint below), and re-issuing a full expression every
// animation frame is far more work than updating two plain numbers.
const PULSE_PERIOD_MS = 1800;
const PULSE_STROKE_WIDTH = { min: 2.5, max: 4.5 };
const PULSE_STROKE_OPACITY = { min: 0.45, max: 1 };

// `FilterSpecification` isn't a type maplibre-gl re-exports on its own (only
// `@maplibre/maplibre-gl-style-spec`, a transitive dependency, does) - same
// situation as `MapStyle` above, so pulled the same way: off a public method
// that already carries the type, rather than depending on the package
// directly.
type MapFilter = NonNullable<Parameters<maplibregl.Map["setFilter"]>[1]>;

// `ExpressionSpecification` isn't re-exported either; the array (expression)
// branch of a circle paint property is the same type (any paint expression,
// not only colors), reached through `AddLayerObject`.
type CirclePaint = NonNullable<
  Extract<maplibregl.AddLayerObject, { type: "circle" }>["paint"]
>;
type PaintExpression = Extract<CirclePaint["circle-color"], unknown[]>;

// Explore features are revealed and faded through feature state, never by
// changing the paint property: a data-driven `setPaintProperty` makes MapLibre
// re-lay out the source in the worker (`requiresRelayout` in style_layer.ts),
// which per frame cost a phone most of its frame budget. Feature state only
// updates the paint buffers.
const EXPLORE_OPACITY: PaintExpression = [
  "coalesce",
  ["feature-state", "opacity"],
  0,
];

function setExploreOpacity(
  map: maplibregl.Map,
  from: number,
  to: number,
  opacity: number,
): void {
  for (let id = from; id < to; id++) {
    map.setFeatureState({ source: "route-explore", id }, { opacity });
  }
}

function clearExploreWave(map: maplibregl.Map): void {
  const source = map.getSource("route-explore") as
    maplibregl.GeoJSONSource | undefined;
  if (!source) return;
  map.removeFeatureState({ source: "route-explore" });
  source.setData({ type: "FeatureCollection", features: [] });
}

function selectionFilter(id: string | null): MapFilter {
  return ["==", ["get", "id"], id ?? ""];
}

// Stations render as a circle layer and segments as a line layer, and a
// MapLibre layer's `type` fixes the geometry it draws - a "circle" layer
// against a source that also holds LineStrings just ignores them, but
// filtering that out per-render is wasted work. Segments therefore get their
// own source, and this splits the single collection the parent passes down
// into the two the map actually needs.
function splitFeatures(collection: FeatureCollection<Point | LineString>): {
  points: FeatureCollection<Point>;
  lines: FeatureCollection<LineString>;
} {
  return {
    points: {
      type: "FeatureCollection",
      features: collection.features.filter(
        (f): f is Feature<Point> => f.geometry.type === "Point",
      ),
    },
    lines: {
      type: "FeatureCollection",
      features: collection.features.filter(
        (f): f is Feature<LineString> => f.geometry.type === "LineString",
      ),
    },
  };
}

// MapLibre's `normalizeSpriteURL` rejects a relative sprite path outright
// ("Invalid sprite URL ..., must be absolute"), unlike `glyphs` and source
// `url`, which it resolves against the document. `PUBLIC_BASE_URL` is empty by
// design (CLAUDE.md 3: never hardcode the deployment domain), so the origin is
// read from the browser at runtime instead - which keeps the artifact portable
// across vercel.app, a future custom domain, and localhost, and still honours
// `PUBLIC_BASE_URL` if one is ever configured. Safe to touch `window` here:
// `Map` is only ever mounted through `next/dynamic` with `ssr: false`.
// Must resolve to an ORIGIN, not a path prefix: a bare path here (say
// "/thai-open-transit" for a subpath deployment) would make the sprite URL
// relative again, which is exactly what MapLibre rejects.
function assetOrigin(): string {
  return PUBLIC_BASE_URL || window.location.origin;
}

function buildStyle(theme: MapTheme): MapStyle {
  const origin = assetOrigin();
  return {
    version: 8,
    glyphs: `${origin}/basemap/fonts/{fontstack}/{range}.pbf`,
    // Both flavors' sprite sheets are vendored under public/basemap/sprites/
    // from protomaps/basemaps-assets v4, the same source `generate_style`
    // points at, because the public plane must not fetch from a third-party
    // host at runtime (CLAUDE.md 2.4).
    sprite: `${origin}/basemap/sprites/${theme}`,
    sources: {
      protomaps: {
        type: "vector",
        url: `pmtiles://${origin}/basemap/bangkok.pmtiles`,
        attribution: "© OpenStreetMap contributors",
      },
    },
    layers: layers("protomaps", basemapFlavor(theme), { lang: "en" }),
  };
}

// The basemap only covers the Bangkok extract (bangkok.pmtiles bounds:
// lon 100.2-100.95, lat 13.4-14.2). A tilted camera sees well past that, and
// the flavor's `background` (a mid grey, lighter than the land in dark mode)
// showed there as a hard-edged band. Painting the background in the land
// color makes past-the-edge read as plain land; the `.map-haze` overlay then
// fades the far distance into that same color.
function basemapFlavor(theme: MapTheme) {
  const flavor = namedFlavor(theme);
  return { ...flavor, background: flavor.earth };
}

// Every source and layer below is added at runtime rather than declared in the
// style, so `setStyle` (the theme switch) discards all of it. Extracted into
// one function so the theme effect can rebuild exactly what the init path
// built, with no second copy of the layer definitions to keep in sync.
function addNetworkLayers(
  map: maplibregl.Map,
  theme: MapTheme,
  collection: FeatureCollection<Point | LineString>,
  selectedStationId: string | null,
  selectionRingColor: string,
  showStationLabels: boolean,
  route: MapRoute | null,
): void {
  const routeActive = route !== null;
  // Idempotent: `style.load` can fire more than once per style if the theme
  // is toggled again while the previous style is still loading (a full sprite
  // + basemap reload leaves a wide window). A second `addSource("network")`
  // on a style that already has one throws "There is already a source with
  // ID", so the duplicate call is dropped here instead.
  if (map.getSource("network")) return;

  const { points, lines } = splitFeatures(collection);
  const colors = OVERLAY_COLORS[theme];

  // One expression for a station's line color, shared by the dot and the
  // badge ring so the two can never disagree: grey when suspended, the
  // line's own color when one visible line serves it, the neutral
  // interchange color when two do (`ring_color` is null then).
  const ringColor: PaintExpression = [
    "case",
    ["==", ["get", "status"], "suspended"],
    colors.suspended,
    ["coalesce", ["get", "ring_color"], colors.interchange],
  ];

  map.addSource("network", {
    type: "geojson",
    data: points,
  });
  map.addSource("network-lines", {
    type: "geojson",
    data: lines,
  });

  // Segment rendering, per SPEC 3.3's status table. Added before the
  // station layers so segments draw underneath the station dots, matching
  // conventional transit-map z-ordering.
  map.addLayer({
    id: "segments",
    type: "line",
    source: "network-lines",
    // `proposed` and `cancelled` are "hidden by default" in SPEC 3.3, so
    // they are filtered out of the layer rather than drawn at zero
    // opacity - a zero-opacity line is still tiled and still answers
    // queryRenderedFeatures, which is not the same thing as hidden.
    filter: [
      "!",
      ["in", ["get", "status"], ["literal", ["proposed", "cancelled"]]],
    ],
    layout: { "line-cap": "round", "line-join": "round" },
    paint: {
      // `suspended` overrides the line's brand color with grey; every
      // other status keeps `color`, which `scripts/build/assemble.ts`
      // denormalises onto each feature from the segment's parent Line
      // (MapLibre paint expressions can only read feature properties).
      "line-color": [
        "case",
        ["==", ["get", "status"], "suspended"],
        colors.suspended,
        ["get", "color"],
      ],
      // SPEC 3.3 asks for an "outline" treatment for `planned`. MapLibre
      // has no outline-stroke-only paint for a line layer the way it has
      // `fill-outline-color` for a polygon, so a thin, low-opacity stroke
      // stands in for it. Recorded here rather than silently approximated.
      "line-width": ["match", ["get", "status"], "planned", 1.5, 3],
      "line-opacity": segmentOpacity(routeActive),
      // `line-dasharray` is `cross-faded-data-driven` in this MapLibre
      // version - verified against the bundled style-spec reference, whose
      // entry for it lists `"parameters": ["zoom", "feature"]` - so a
      // `get`-based `match` is valid and dashed/solid need not be split
      // across two layers.
      //
      // `[1]` (a single continuous dash, no gap) is the solid case, not
      // `[1, 0]`. A trailing zero would add a zero-length gap range, and
      // `LineAtlas.addRoundDash` - which is what runs here, since
      // `line-cap` is `round` - has none of the zero-length range cleanup
      // that `addRegularDash` does. An odd-length array is the documented
      // way to express a pattern with no gap.
      "line-dasharray": [
        "match",
        ["get", "status"],
        ["under_construction", "approved"],
        ["literal", [2, 2]],
        ["literal", [1]],
      ],
    },
  });

  // No clustering: the dataset is the product (CLAUDE.md 1), so every
  // station stays individually visible and clickable at every zoom level
  // rather than being merged into an unlabelled aggregate dot. Radius
  // interpolates down at low zoom instead, so dense interchanges (e.g. Siam)
  // don't fully overlap when zoomed out to the whole metro region.
  //
  // The dot is the one marker guaranteed for every station: the code badge
  // drawn over it (below) takes part in label collision and can be dropped
  // in a crowded view, so the dot stays small enough to sit inside a badge
  // when one does show, and still marks the station when one doesn't.
  map.addLayer({
    id: "stations",
    type: "circle",
    source: "network",
    paint: {
      "circle-radius": stationDotRadius(showStationLabels),
      "circle-radius-transition": LABEL_FADE,
      "circle-color": ringColor,
      "circle-stroke-color": colors.dotStroke,
      "circle-stroke-width": 1,
      "circle-opacity": routeActive ? ROUTE_DIM_OPACITY : 1,
      "circle-stroke-opacity": routeActive ? ROUTE_DIM_OPACITY : 1,
    },
  });

  const labelVisibility = showStationLabels ? "visible" : "none";
  const labelOpacity = showStationLabels ? labelOnOpacity(route) : 0;

  // Station names: Thai over English, beside the node. Added BELOW the
  // badge layer on purpose - MapLibre places symbols top layer first, so a
  // badge claims its space before a name does, and the name then tries the
  // other anchors in `text-variable-anchor-offset` to get out of its way
  // rather than covering it. Collision (`text-overlap` left at its default
  // "never") also lets our names push the basemap's place labels aside,
  // since the basemap's layers sit below these.
  //
  // `show_name` (HomeClient's `pickLabelledStations`) is false for all but one
  // member of a same-name interchange, so Lat Phrao (BL15 + YL01) prints once.
  //
  // Every `text-font` is a single fontstack, never a fallback list: glyph
  // requests go to `/basemap/fonts/{fontstack}/...`, and a list is requested
  // as ONE comma-joined fontstack directory that does not exist in the static
  // export, which would 404 and drop the labels with no error shown.
  map.addLayer({
    id: "station-names",
    type: "symbol",
    source: "network",
    minzoom: 12,
    filter: ["==", ["get", "show_name"], true],
    layout: {
      visibility: labelVisibility,
      // Thai only at 12, the English line joins from 13 - at 12 a
      // two-line label per station crowds out more names than it adds.
      "text-field": [
        "step",
        ["zoom"],
        ["format", ["get", "name_th"], {}],
        13,
        [
          "format",
          ["get", "name_th"],
          {},
          "\n",
          {},
          ["coalesce", ["get", "name_en"], ""],
          {
            "text-font": ["literal", ["Noto Sans Regular"]],
            "font-scale": 0.8,
            "text-color": colors.nameEn,
          },
        ],
      ],
      "text-font": ["Noto Sans Medium"],
      "text-size": ["interpolate", ["linear"], ["zoom"], 12, 12, 16, 15],
      "text-line-height": 1.15,
      "text-max-width": 14,
      // Offsets in ems, measured from the station point: far enough sideways
      // to clear a four-character badge ("BL15"), less far above/below,
      // where the badge is only one text line tall.
      "text-variable-anchor-offset": [
        "literal",
        [
          "left",
          [2.2, 0],
          "right",
          [-2.2, 0],
          "top",
          [0, 1.1],
          "bottom",
          [0, -1.1],
        ],
      ],
      "text-justify": "auto",
      "symbol-sort-key": ["get", "label_rank"],
    },
    paint: {
      "text-color": colors.nameTh,
      "text-halo-color": colors.halo,
      "text-halo-width": 1.5,
      "text-opacity": labelOpacity,
      "text-opacity-transition": LABEL_FADE,
    },
  });

  // Code badges: the station's current code(s) - A1, YL12, BL20, N3, CEN,
  // RN06 - in a rounded roundel ringed in the line's color, drawn over the
  // dot. The badge image is generated per (fill, ring) pair on first request
  // (see the `styleimagemissing` handler in the init effect).
  //
  // Badges collide with each other: at the default zoom-11 overview, letting
  // all 192 overlap would bury the map in a pile of pills, so the busiest
  // spots show a subset and fill in as the user zooms. `label_rank` places
  // interchange badges first so they are the last to drop out.
  map.addLayer({
    id: "station-badges",
    type: "symbol",
    source: "network",
    filter: ["!=", ["get", "codes"], ""],
    layout: {
      visibility: labelVisibility,
      "text-field": ["get", "codes"],
      "text-font": ["Noto Sans Medium"],
      "text-size": ["interpolate", ["linear"], ["zoom"], 10, 9, 14, 11, 16, 12],
      "text-line-height": 1.1,
      "icon-image": [
        "concat",
        BADGE_IMAGE_PREFIX,
        colors.badgeFill,
        "|",
        ringColor,
      ],
      "icon-text-fit": "both",
      "icon-text-fit-padding": [1, 2, 1, 2],
      "symbol-sort-key": ["get", "label_rank"],
    },
    paint: {
      "text-color": colors.badgeText,
      "text-opacity": labelOpacity,
      "text-opacity-transition": LABEL_FADE,
      "icon-opacity": labelOpacity,
      "icon-opacity-transition": LABEL_FADE,
    },
  });

  // Selection ring: a hollow stroke-only circle (`circle-color: transparent`)
  // drawn on top of, and larger than, the station dot it's marking - reads as
  // a ring around the selected station rather than replacing its dot.
  // Starts filtered to match nothing (`selectionFilter(null)`) rather than
  // omitted, so the layer exists and `setFilter` (below) always has a target
  // even before a station is ever clicked.
  map.addLayer({
    id: "station-selection",
    type: "circle",
    source: "network",
    filter: selectionFilter(selectedStationId),
    paint: {
      "circle-radius": selectionRingRadius(showStationLabels),
      "circle-color": "transparent",
      "circle-stroke-color": selectionRingColor,
      "circle-stroke-width": PULSE_STROKE_WIDTH.min,
      "circle-stroke-opacity": PULSE_STROKE_OPACITY.min,
    },
  });
}

// Route highlight, inserted under the name and badge layers so route stops
// never cover their own station codes, and above `segments`/`stations` so
// they cover the dimmed network. Re-added with the other layers after a theme
// switch.
function addRouteLayers(
  map: maplibregl.Map,
  theme: MapTheme,
  collection: FeatureCollection<Point | LineString>,
  styled: FeatureCollection<Point | LineString>,
  route: MapRoute | null,
): void {
  if (map.getSource("route")) return;
  const colors = OVERLAY_COLORS[theme];
  map.addSource("route", {
    type: "geojson",
    data: buildRouteCollection(collection, styled, route),
  });
  // Exploration wave, under the route so the route always reads on top.
  // Empty until `syncRoute` plays a wave; a feature stays hidden until its
  // feature state gives it an opacity.
  map.addSource("route-explore", {
    type: "geojson",
    data: { type: "FeatureCollection", features: [] },
  });
  map.addLayer(
    {
      id: "route-explore-line",
      type: "line",
      source: "route-explore",
      filter: ["==", ["geometry-type"], "LineString"],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": ["get", "color"],
        "line-width": 3,
        "line-opacity": EXPLORE_OPACITY,
      },
    },
    "station-names",
  );
  map.addLayer(
    {
      id: "route-explore-stops",
      type: "circle",
      source: "route-explore",
      filter: ["==", ["geometry-type"], "Point"],
      paint: {
        "circle-radius": 3,
        "circle-color": [
          "coalesce",
          ["get", "explore_color"],
          colors.interchange,
        ],
        "circle-stroke-color": colors.dotStroke,
        "circle-stroke-width": 1,
        "circle-opacity": EXPLORE_OPACITY,
        "circle-stroke-opacity": EXPLORE_OPACITY,
      },
    },
    "station-names",
  );
  map.addLayer(
    {
      id: "route-line",
      type: "line",
      source: "route",
      filter: ["==", ["geometry-type"], "LineString"],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": ["get", "color"],
        // About twice the base segment width (3), so it covers the dimmed
        // line it follows.
        "line-width": ["match", ["get", "status"], "planned", 3, 6],
      },
    },
    "station-names",
  );
  map.addLayer(
    {
      id: "route-stops",
      type: "circle",
      source: "route",
      filter: [
        "all",
        ["==", ["geometry-type"], "Point"],
        ["!", ["in", ["get", "role"], ["literal", ["origin", "destination"]]]],
      ],
      paint: {
        "circle-radius": ["match", ["get", "role"], "interchange", 7, 4],
        "circle-color": [
          "case",
          ["==", ["get", "status"], "suspended"],
          colors.suspended,
          ["coalesce", ["get", "ring_color"], colors.interchange],
        ],
        "circle-stroke-color": colors.dotStroke,
        "circle-stroke-width": 2,
      },
    },
    "station-names",
  );
  // The two ends sit above the labels: the ring circles the station's badge
  // (transparent inside, so the code stays readable) and the pin stands on
  // top of the badge rather than over it.
  map.addLayer(
    {
      id: "route-origin",
      type: "circle",
      source: "route",
      filter: ["==", ["get", "role"], "origin"],
      paint: {
        "circle-radius": 17,
        "circle-opacity": 0,
        "circle-stroke-color": colors.routeStart,
        "circle-stroke-width": 4,
      },
    },
    "station-selection",
  );
  map.addLayer(
    {
      id: "route-destination",
      type: "symbol",
      source: "route",
      filter: ["==", ["get", "role"], "destination"],
      layout: {
        "icon-image": `${ROUTE_PIN_PREFIX}${colors.routeEnd}|${colors.dotStroke}`,
        "icon-anchor": "bottom",
        "icon-allow-overlap": true,
        "icon-ignore-placement": true,
      },
      paint: { "icon-translate": [0, -9] },
    },
    "station-selection",
  );
}

export function Map({
  networkGeoJson,
  routeSourceGeoJson,
  onStationClick,
  theme = "light",
  selectedStationId = null,
  selectionRingColor = DEFAULT_SELECTION_RING_COLOR,
  showStationLabels = true,
  onUserLocation,
  onGeolocateError,
  focus = null,
  route = null,
  animateRoute = true,
  routeAnimation = "linear",
  routeReplay = 0,
}: {
  networkGeoJson: FeatureCollection<Point | LineString>;
  /** Unfiltered network the route is drawn from (it ignores the line filter). */
  routeSourceGeoJson: FeatureCollection<Point | LineString>;
  onStationClick?: (id: string) => void;
  theme?: MapTheme;
  selectedStationId?: string | null;
  selectionRingColor?: string;
  showStationLabels?: boolean;
  onUserLocation?: (coords: {
    lat: number;
    lon: number;
    accuracy: number;
  }) => void;
  onGeolocateError?: (code: number) => void;
  /** Fly the camera here; a new object each time, even for the same spot. */
  focus?: MapFocus | null;
  /** Route to highlight; everything else dims. Null clears it. */
  route?: MapRoute | null;
  /** Grow a new route from origin to destination instead of showing it at once. */
  animateRoute?: boolean;
  /** Draw-in only, or the Dijkstra exploration wave before it. */
  routeAnimation?: RouteAnimationStyle;
  /** Changes when the viewer picks a style: replay the shown route in it. */
  routeReplay?: number;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const hazeRef = useRef<HTMLDivElement>(null);
  // State, not just a ref: the glass controls render once the map exists.
  const [controls, setControls] = useState<{
    map: maplibregl.Map;
    geolocate: maplibregl.GeolocateControl;
  } | null>(null);

  // `onStationClick`, `networkGeoJson` and `theme` are read through refs
  // inside the init effect below instead of being listed in its dependency
  // array. The init effect must run exactly once: it calls
  // `addProtocol('pmtiles', ...)`, which "must only be called once per app
  // lifecycle" (Protomaps docs), and re-running it on every line-filter
  // toggle (which produces a new `networkGeoJson` object each time) would
  // tear down and rebuild the whole MapLibre instance - destroying the
  // protocol, resetting the camera to `homeView()`, and re-registering
  // the protocol on top of itself.
  const onStationClickRef = useRef(onStationClick);
  const networkGeoJsonRef = useRef(networkGeoJson);
  const routeSourceGeoJsonRef = useRef(routeSourceGeoJson);
  const themeRef = useRef(theme);
  const selectedStationIdRef = useRef(selectedStationId);
  const selectionRingColorRef = useRef(selectionRingColor);
  // Read by the `style.load` handler, so a theme switch (which rebuilds every
  // layer) recreates the label layers in the toggle's current state instead
  // of silently turning labels back on.
  const showStationLabelsRef = useRef(showStationLabels);
  // Same ref pattern as `onStationClickRef`: the geolocate listeners are bound
  // once in the init effect, so they must read the latest handlers via refs.
  const onUserLocationRef = useRef(onUserLocation);
  const onGeolocateErrorRef = useRef(onGeolocateError);
  onStationClickRef.current = onStationClick;
  onUserLocationRef.current = onUserLocation;
  onGeolocateErrorRef.current = onGeolocateError;
  networkGeoJsonRef.current = networkGeoJson;
  routeSourceGeoJsonRef.current = routeSourceGeoJson;
  selectedStationIdRef.current = selectedStationId;
  selectionRingColorRef.current = selectionRingColor;
  showStationLabelsRef.current = showStationLabels;
  // Read by `style.load` (a theme switch re-adds the route layers) and by the
  // label toggle, which must land on the dimmed opacity while a route shows.
  const routeRef = useRef(route);
  routeRef.current = route;
  // Segment set the camera last fitted to, so a re-render or theme switch
  // with the same route does not yank the camera back.
  const fittedRouteKeyRef = useRef<string | null>(null);
  // Pending draw-in frame, cancelled whenever the route state is re-applied.
  const routeDrawFrameRef = useRef<number | null>(null);
  const animateRouteRef = useRef(animateRoute);
  animateRouteRef.current = animateRoute;
  const routeAnimationRef = useRef(routeAnimation);
  routeAnimationRef.current = routeAnimation;
  // Segment set the last animation played for. Kept apart from
  // `fittedRouteKeyRef` so a replay can clear it without refitting the camera.
  const animatedRouteKeyRef = useRef<string | null>(null);

  // Station-labels toggle, animated as one motion: labels fade while the
  // dots resize, both over `LABEL_FADE_MS` (paint transitions set in
  // `addNetworkLayers`).
  //
  // `visibility` cannot simply flip with the fade. It is a layout property,
  // and in maplibre-gl 6.6 any layout change marks the whole "network"
  // source for reload (`Style#_updateLayer`), so the labels only exist again
  // a beat after the switch. Flipping it together with the dot resize gave
  // "dots shrink - pause - labels pop in". So:
  // - off: fade labels out and grow dots now; drop `visibility` only once
  //   the labels are invisible, so hidden labels stop blocking basemap
  //   names without any visible step.
  // - on: make the layers visible at opacity 0, wait for the source to
  //   finish re-laying them out, THEN fade in and shrink dots together.
  //
  // `labelToggleRunRef` invalidates a pending step when the user toggles
  // again before it ran. Guarded by `getLayer` like the selection effect
  // below - this can fire before `style.load` has added the layers, and that
  // first add already reads `showStationLabelsRef`.
  const labelToggleRunRef = useRef(0);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.getLayer("stations")) return;
    const run = ++labelToggleRunRef.current;
    const isCurrent = () => labelToggleRunRef.current === run;

    // `afterReload`: the labels were just re-laid out, so MapLibre fades each
    // newly placed symbol in on its own (placement fade, `LABEL_FADE_MS`).
    // Running our opacity transition on top of that multiplies two ramps and
    // the labels visibly trail the dots, so the opacity jumps to 1 instead
    // and the placement fade alone carries the fade-in - in step with the
    // dot resize. The opacity transition is restored a frame later, after
    // the jump has been applied, for the next fade-out.
    const animate = (on: boolean, afterReload = false) => {
      if (afterReload)
        setLabelOpacityTransition(map, { duration: 0, delay: 0 });
      for (const id of LABEL_LAYER_IDS) {
        if (!map.getLayer(id)) continue;
        for (const prop of LABEL_OPACITY_PROPS[id]) {
          map.setPaintProperty(
            id,
            prop,
            on ? labelOnOpacity(routeRef.current) : 0,
          );
        }
      }
      if (map.getLayer("stations")) {
        map.setPaintProperty("stations", "circle-radius", stationDotRadius(on));
      }
      if (map.getLayer("station-selection")) {
        map.setPaintProperty(
          "station-selection",
          "circle-radius",
          selectionRingRadius(on),
        );
      }
      if (afterReload) {
        map.once("render", () => setLabelOpacityTransition(map, LABEL_FADE));
      }
    };
    const setVisibility = (on: boolean) => {
      for (const id of LABEL_LAYER_IDS) {
        if (map.getLayer(id)) {
          map.setLayoutProperty(id, "visibility", on ? "visible" : "none");
        }
      }
    };

    if (!showStationLabels) {
      animate(false);
      const timer = window.setTimeout(() => {
        if (isCurrent()) setVisibility(false);
      }, LABEL_FADE_MS);
      return () => window.clearTimeout(timer);
    }

    // Already visible (e.g. toggled back on mid-fade-out, before the
    // deferred `visibility: none` ran): no reload pending, fade straight in.
    if (map.getLayoutProperty("station-badges", "visibility") !== "none") {
      animate(true);
      return;
    }

    setVisibility(true);
    let started = false;
    const start = () => {
      if (started || !isCurrent()) return;
      started = true;
      map.off("render", onRender);
      window.clearTimeout(fallback);
      animate(true, true);
    };
    // Ready = the re-laid-out labels have been PLACED, checked each frame:
    // placement is the moment MapLibre's own fade-in starts, so starting
    // the dot resize there keeps the two in step without a tuned delay.
    // Source events are not used: a concurrent `setData` (year slider, line
    // filter) emits the same "network loaded" event and fired this early.
    // `idle` is not used either: the selection ring's pulse repaints every
    // frame, so the map is never idle while a station is selected.
    const onRender = () => {
      if (!map.isSourceLoaded("network")) return;
      const placed = map.queryRenderedFeatures({
        layers: [...LABEL_LAYER_IDS].filter((id) => map.getLayer(id)),
      });
      if (placed.length > 0) start();
    };
    map.on("render", onRender);
    const fallback = window.setTimeout(start, LABEL_READY_FALLBACK_MS);
    return () => {
      map.off("render", onRender);
      window.clearTimeout(fallback);
    };
  }, [showStationLabels]);

  // Data updates flow into the already-running map via `source.setData`
  // instead of remounting. Guarded by `getSource` because this can fire
  // before the map's own `load` event has attached the sources. Both sources
  // are updated: the caller's contract is a single FeatureCollection, which
  // this component splits (see `splitFeatures`).
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const { points, lines } = splitFeatures(networkGeoJson);
    (map.getSource("network") as maplibregl.GeoJSONSource | undefined)?.setData(
      points,
    );
    (
      map.getSource("network-lines") as maplibregl.GeoJSONSource | undefined
    )?.setData(lines);
  }, [networkGeoJson]);

  // Grows the route from origin to destination over `ROUTE_DRAW_MS`: each
  // frame feeds the source the drawn part of the path, plus the stops the
  // tip has passed. The geometry lives in `lib/routeDraw.ts`; this only
  // schedules frames and rebuilds features from it.
  function drawRouteIn(
    source: maplibregl.GeoJSONSource,
    collection: FeatureCollection<Point | LineString>,
    current: MapRoute,
    onDone?: () => void,
  ): void {
    const lines = new globalThis.Map<string, Position[]>();
    const lineFeatures = new globalThis.Map<string, Feature<LineString>>();
    const stations = new globalThis.Map<string, Position>();
    const stopFeatures: Feature<Point>[] = [];
    for (const f of collection.features) {
      const id: unknown = f.properties?.id;
      if (typeof id !== "string") continue;
      if (f.geometry.type === "LineString") {
        lines.set(id, f.geometry.coordinates as Position[]);
        lineFeatures.set(id, f as Feature<LineString>);
      } else {
        stations.set(id, f.geometry.coordinates as Position);
        stopFeatures.push(f as Feature<Point>);
      }
    }
    const origin = current.endpointIds[0];
    const path = origin
      ? buildRoutePath(current.segmentIds, origin, lines, stations)
      : null;
    if (!path || path.total === 0) {
      source.setData(collection);
      onDone?.();
      return;
    }

    const started = performance.now();
    const frame = (now: number) => {
      const t = Math.min(1, (now - started) / ROUTE_DRAW_MS);
      // Ease-out: fast start so the route is visibly there at once, then a
      // gentle arrival at the destination.
      const eased = 1 - (1 - t) ** 3;
      const { pieces, reached } = drawRoutePath(path, eased);
      const features: Feature<Point | LineString>[] = pieces.map((p) => ({
        ...lineFeatures.get(p.id)!,
        geometry: { type: "LineString", coordinates: p.coords },
      }));
      for (const stop of stopFeatures) {
        const id = stop.properties?.id as string;
        // Stations off the path (a walk-only end) appear with the last frame.
        if (reached.has(id) || (t === 1 && !path.stationAt.has(id))) {
          features.push(stop);
        }
      }
      source.setData({ type: "FeatureCollection", features });
      if (t < 1) {
        routeDrawFrameRef.current = requestAnimationFrame(frame);
      } else {
        routeDrawFrameRef.current = null;
        onDone?.();
      }
    };
    routeDrawFrameRef.current = requestAnimationFrame(frame);
  }

  // Replays the search before the draw-in: settled segments and stations
  // appear in settle order over `ROUTE_EXPLORE_MS`, the route then draws in
  // over them, and the wave fades out. All three phases share
  // `routeDrawFrameRef`, so any re-sync cancels whichever one is running.
  function playExploreWave(
    map: maplibregl.Map,
    source: maplibregl.GeoJSONSource,
    collection: FeatureCollection<Point | LineString>,
    current: MapRoute,
  ): void {
    const exploreSource = map.getSource("route-explore") as
      maplibregl.GeoJSONSource | undefined;
    const settled = current.explored ?? [];
    if (!exploreSource || settled.length === 0) {
      drawRouteIn(source, collection, current);
      return;
    }
    // The unfiltered network, so a hidden line does not punch a hole in the
    // wave the search really walked through.
    const segments = new globalThis.Map<string, Feature<LineString>>();
    const stations = new globalThis.Map<string, Feature<Point>>();
    for (const f of routeSourceGeoJsonRef.current.features) {
      const id: unknown = f.properties?.id;
      if (typeof id !== "string") continue;
      if (f.geometry.type === "LineString") {
        segments.set(id, f as Feature<LineString>);
      } else {
        stations.set(id, f as Feature<Point>);
      }
    }
    const features = buildExploreFeatures(settled, segments, stations);
    exploreSource.setData({ type: "FeatureCollection", features });
    // Only the start ring while the search spreads; the draw-in brings in the
    // rest, the destination pin last, as it always has.
    source.setData({
      type: "FeatureCollection",
      features: collection.features.filter(
        (f) => f.properties?.role === "origin",
      ),
    });

    const fade = () => {
      const started = performance.now();
      const frame = (now: number) => {
        const t = Math.min(1, (now - started) / ROUTE_EXPLORE_FADE_MS);
        setExploreOpacity(
          map,
          0,
          features.length,
          ROUTE_EXPLORE_OPACITY * (1 - t),
        );
        if (t < 1) {
          routeDrawFrameRef.current = requestAnimationFrame(frame);
        } else {
          routeDrawFrameRef.current = null;
          clearExploreWave(map);
        }
      };
      routeDrawFrameRef.current = requestAnimationFrame(frame);
    };

    // Features are in step order, so each frame only touches the ones the
    // wave reached since the last frame.
    let shown = 0;
    const started = performance.now();
    const frame = (now: number) => {
      const t = Math.min(1, (now - started) / ROUTE_EXPLORE_MS);
      let next = shown;
      while (
        next < features.length &&
        Number(features[next]!.properties?.step) <= t
      ) {
        next++;
      }
      setExploreOpacity(map, shown, next, ROUTE_EXPLORE_OPACITY);
      shown = next;
      if (t < 1) {
        routeDrawFrameRef.current = requestAnimationFrame(frame);
      } else {
        drawRouteIn(source, collection, current, fade);
      }
    };
    routeDrawFrameRef.current = requestAnimationFrame(frame);
  }

  // Applies the current route to the map: feeds the route source, dims or
  // restores the base layers, and fits the camera when the route is new.
  // Called from the effect below and from `style.load`, so a theme switch
  // gets the same state back; `fittedRouteKeyRef` keeps that from refitting.
  function syncRoute(map: maplibregl.Map): void {
    const source = map.getSource("route") as
      maplibregl.GeoJSONSource | undefined;
    if (!source) return;
    const current = routeRef.current;
    const active = current !== null;
    const collection = buildRouteCollection(
      routeSourceGeoJsonRef.current,
      networkGeoJsonRef.current,
      current,
    );
    const key = current ? [...current.segmentIds].sort().join("|") : null;
    // Any re-sync (theme switch, line filter, cleared route) lands on the
    // full state; only a route the camera has not seen yet draws in.
    if (routeDrawFrameRef.current !== null) {
      cancelAnimationFrame(routeDrawFrameRef.current);
      routeDrawFrameRef.current = null;
    }
    clearExploreWave(map);
    const reduceMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    if (
      current &&
      key !== animatedRouteKeyRef.current &&
      animateRouteRef.current &&
      !reduceMotion
    ) {
      if (routeAnimationRef.current === "dijkstra") {
        playExploreWave(map, source, collection, current);
      } else {
        drawRouteIn(source, collection, current);
      }
    } else {
      source.setData(collection);
    }
    animatedRouteKeyRef.current = key;

    if (map.getLayer("segments")) {
      map.setPaintProperty("segments", "line-opacity", segmentOpacity(active));
    }
    if (map.getLayer("stations")) {
      const dot = active ? ROUTE_DIM_OPACITY : 1;
      map.setPaintProperty("stations", "circle-opacity", dot);
      map.setPaintProperty("stations", "circle-stroke-opacity", dot);
    }
    // Labels: only re-target ones that are showing. Off stays 0, and a label
    // layer still waiting to fade in (opacity 0) is left to the toggle effect,
    // which reads the same `labelOnOpacity`.
    if (
      showStationLabelsRef.current &&
      map.getLayer("station-badges") &&
      map.getPaintProperty("station-badges", "text-opacity") !== 0
    ) {
      for (const id of LABEL_LAYER_IDS) {
        if (!map.getLayer(id)) continue;
        for (const prop of LABEL_OPACITY_PROPS[id]) {
          map.setPaintProperty(id, prop, labelOnOpacity(current));
        }
      }
    }

    if (key === fittedRouteKeyRef.current) return;
    fittedRouteKeyRef.current = key;
    if (!current || collection.features.length === 0) return;
    const bounds = new maplibregl.LngLatBounds();
    for (const f of collection.features) {
      if (f.geometry.type === "Point") {
        bounds.extend(f.geometry.coordinates as [number, number]);
      } else {
        for (const c of f.geometry.coordinates) {
          bounds.extend(c as [number, number]);
        }
      }
    }
    const desktop = window.matchMedia(DESKTOP_QUERY).matches;
    const { height } = map.getContainer().getBoundingClientRect();
    const { edge, desktopLeft, phoneSheetShare, phoneTop, phoneAboveSheet } =
      ROUTE_FIT_PADDING;
    map.fitBounds(bounds, {
      padding: desktop
        ? { top: edge, right: edge, bottom: edge, left: desktopLeft }
        : {
            top: phoneTop,
            right: 24,
            bottom: Math.round(height * phoneSheetShare) + phoneAboveSheet,
            left: 24,
          },
      maxZoom: 15,
    });
  }

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    syncRoute(map);
    // `syncRoute` reads the route through `routeRef`; it is recreated each
    // render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route, routeSourceGeoJson, networkGeoJson]);

  // A style pick replays the shown route; the camera stays where it is.
  const replayedRef = useRef(routeReplay);
  useEffect(() => {
    if (routeReplay === replayedRef.current) return;
    replayedRef.current = routeReplay;
    const map = mapRef.current;
    if (!map) return;
    animatedRouteKeyRef.current = null;
    syncRoute(map);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeReplay]);

  // Selection ring follow: re-filters the `station-selection` layer (added in
  // `addNetworkLayers`) to the newly selected station, or back to matching
  // nothing when the panel is dismissed (`selectedStationId` becomes `null`).
  // Guarded by `getLayer` for the same reason the effect above guards on
  // `getSource` - this can fire before `style.load` has added the layer.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.getLayer("station-selection")) return;
    map.setFilter("station-selection", selectionFilter(selectedStationId));
  }, [selectedStationId]);

  // Holds the in-flight pulse loop's frame id across the two call sites
  // below, so either one can safely cancel whatever the other started.
  const pulseFrameRef = useRef<number | null>(null);

  // Selection ring pulse: a slow breathe (stroke width + opacity, see
  // `PULSE_STROKE_WIDTH`/`PULSE_STROKE_OPACITY`) while a station stays
  // selected - the Google-Maps-"you are here" pattern, and a fix for the
  // ring's previous flat, static feel. Only `circle-stroke-*` moves each
  // frame; `circle-radius` stays the zoom-interpolated expression set in
  // `addNetworkLayers`, since rebuilding a full expression every frame is far
  // more work than updating two plain numbers.
  //
  // Reads `selectedStationIdRef`/`selectionRingColorRef` rather than taking
  // them as parameters so the SAME function works from both call sites below:
  // the effect that reacts to a selection/color change, and the `style.load`
  // handler in the init effect. The second call site is not optional - a
  // theme toggle runs `setStyle`, which destroys and recreates every
  // runtime-added layer (see the theme-switch effect's comment), silently
  // orphaning whatever loop was running against the old "station-selection"
  // layer and freezing the ring mid-pulse. Restarting it again here, right
  // after `addNetworkLayers` recreates the layer, is what keeps a selection
  // made before a theme toggle still pulsing after it.
  function syncSelectionRing(map: maplibregl.Map): void {
    if (!map.getLayer("station-selection")) return;
    if (pulseFrameRef.current !== null) {
      cancelAnimationFrame(pulseFrameRef.current);
      pulseFrameRef.current = null;
    }

    map.setPaintProperty(
      "station-selection",
      "circle-stroke-color",
      selectionRingColorRef.current,
    );
    if (selectedStationIdRef.current === null) return;

    const reduceMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    if (reduceMotion) {
      map.setPaintProperty(
        "station-selection",
        "circle-stroke-width",
        PULSE_STROKE_WIDTH.max,
      );
      map.setPaintProperty(
        "station-selection",
        "circle-stroke-opacity",
        PULSE_STROKE_OPACITY.max,
      );
      return;
    }

    const start = performance.now();
    const tick = (now: number) => {
      // (sin + 1) / 2 maps [-1, 1] to [0, 1], then scaled into each pulse
      // range - a plain 0-1 oscillation would pulse the stroke fully to 0.
      const t =
        (Math.sin(((now - start) / PULSE_PERIOD_MS) * 2 * Math.PI) + 1) / 2;
      map.setPaintProperty(
        "station-selection",
        "circle-stroke-width",
        PULSE_STROKE_WIDTH.min +
          t * (PULSE_STROKE_WIDTH.max - PULSE_STROKE_WIDTH.min),
      );
      map.setPaintProperty(
        "station-selection",
        "circle-stroke-opacity",
        PULSE_STROKE_OPACITY.min +
          t * (PULSE_STROKE_OPACITY.max - PULSE_STROKE_OPACITY.min),
      );
      pulseFrameRef.current = requestAnimationFrame(tick);
    };
    pulseFrameRef.current = requestAnimationFrame(tick);
  }

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    syncSelectionRing(map);
    return () => {
      if (pulseFrameRef.current !== null) {
        cancelAnimationFrame(pulseFrameRef.current);
        pulseFrameRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `syncSelectionRing`
    // reads current values through the refs above, not through these two
    // params; it's recreated every render but behaves identically each time.
  }, [selectedStationId, selectionRingColor]);

  // Theme switch. `setStyle` swaps the basemap flavor and its sprite sheet in
  // place, keeping camera position, so toggling does not re-run the init
  // effect (see why that matters above). It also drops every runtime-added
  // source and layer, hence the re-add once the new style has loaded.
  // The delegated listeners registered on the station layers in the init
  // effect do
  // survive: MapLibre resolves the layer at dispatch time, not at bind time,
  // so a layer re-added under the same id keeps working.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || themeRef.current === theme) return;
    themeRef.current = theme;
    // Stop the pulse before the swap: between `setStyle` and `style.load` its
    // `setPaintProperty` calls hit a half-loaded style and log "Style is not
    // done loading" every frame. The `style.load` handler restarts it.
    if (pulseFrameRef.current !== null) {
      cancelAnimationFrame(pulseFrameRef.current);
      pulseFrameRef.current = null;
    }
    map.setStyle(buildStyle(theme), { diff: false });
  }, [theme]);

  useEffect(() => {
    // maplibre-gl v6 is ESM-only and builds its worker from
    // `new URL('./maplibre-gl-worker.mjs', import.meta.url)`. MapLibre's docs
    // name Next.js as the exception where that does not survive bundling: the
    // worker is emitted without the `maplibre-gl-shared.mjs` it imports, so it
    // throws on its first import and then answers nothing. Nothing surfaces -
    // no console error, no `error` event - the map just renders an empty
    // basemap while every tile request stays pending forever. Pointing at the
    // copy in public/ (see scripts/copy-maplibre-worker.ts) is the documented
    // fix. Must run before the first `new maplibregl.Map`.
    maplibregl.setWorkerUrl(`${assetOrigin()}/maplibre/maplibre-gl-worker.mjs`);

    // addProtocol must only be called once per app lifecycle (Protomaps docs).
    const protocol = new Protocol();
    maplibregl.addProtocol("pmtiles", protocol.tile);

    const initialTheme = themeRef.current;
    const map = new maplibregl.Map({
      container: containerRef.current!,
      ...homeView(),
      style: buildStyle(initialTheme),
      attributionControl: false,
    });
    // Credits bottom-left, apart from the glass controls bottom-right, as
    // Apple and Google Maps do. MapLibre's default control (compact, with
    // its own MapLibre credit - passing any options replaces that default
    // object and drops the credit) starts expanded, so the OpenStreetMap
    // credit is seen before any interaction, but only folds to an (i) on
    // the first pan. The timer below also folds it after 5 seconds: both
    // collapse triggers the OSMF attribution guidelines allow. Folded from
    // the first frame would not be: the credit must not need a tap to see.
    map.addControl(new maplibregl.AttributionControl(), "bottom-left");
    // MapLibre has no public fold call; this mirrors its own on-pan fold
    // (`_updateCompactMinimize`), which only drops this class.
    const foldCredits = window.setTimeout(() => {
      map
        .getContainer()
        .querySelector(".maplibregl-ctrl-attrib.maplibregl-compact")
        ?.classList.remove("maplibregl-compact-show");
    }, CREDITS_FOLD_MS);

    // Code-badge images, built the first time the style asks for one. The
    // `station-badges` layer requests `badge|<fill>|<ring>` by expression, so
    // every fill/ring pair it can produce - per line, per theme, suspended,
    // interchange - is drawn exactly when first needed and never listed by
    // hand. Registered on the map, not the style, so it keeps working after
    // a theme switch's `setStyle` has dropped the previously added images.
    //
    // A resolver, not a `styleimagemissing` listener: since maplibre-gl v6
    // that event is notify-only and an `addImage` inside it no longer
    // satisfies the pending request (v5-to-v6 migration guide) - every badge
    // stayed blank with "Image ... could not be loaded" until this moved.
    map.setMissingStyleImageResolver((id) => {
      if (map.hasImage(id)) return;
      if (id.startsWith(ROUTE_PIN_PREFIX)) {
        const [fill, hole] = id.slice(ROUTE_PIN_PREFIX.length).split("|");
        const pin = fill && hole ? drawRoutePin(fill, hole) : null;
        if (pin) map.addImage(id, pin.image, pin.options);
        return;
      }
      if (!id.startsWith(BADGE_IMAGE_PREFIX)) return;
      const [fill, ring] = id.slice(BADGE_IMAGE_PREFIX.length).split("|");
      if (!fill || !ring) return;
      const badge = drawBadgeImage(fill, ring);
      if (badge) map.addImage(id, badge.image, badge.options);
    });

    // Added for its tracking, user dot and accuracy circle only: its own
    // button is hidden (globals.css) and `MapControls` triggers it from a
    // button that matches the rest of the glass controls.
    //
    // Survives the theme toggle's `setStyle(..., { diff: false })`: the control
    // is a DOM element owned by the map's control container, and the user dot
    // and accuracy circle are DOM `Marker`s (`_updateMarker` calls
    // `marker.addTo(map)`), not style layers. `setStyle` only swaps the style
    // object, never calling `removeControl` or `Marker.remove`, so nothing
    // here needs re-adding on `style.load`.
    const geolocate = new maplibregl.GeolocateControl({
      positionOptions: { enableHighAccuracy: true, timeout: 10000 },
      trackUserLocation: true,
      showAccuracyCircle: true,
      fitBoundsOptions: { maxZoom: 15 },
    });
    map.addControl(geolocate, "bottom-right");
    geolocate.on("geolocate", (e) => {
      onUserLocationRef.current?.({
        lat: e.coords.latitude,
        lon: e.coords.longitude,
        accuracy: e.coords.accuracy,
      });
    });
    geolocate.on("error", (e) => {
      onGeolocateErrorRef.current?.(e.code);
    });

    // `style.load` fires for the initial style and again after every
    // `setStyle`, so one registration covers both the first paint and each
    // theme swap - no second re-add path to keep in sync, and no pile-up of
    // `once` handlers when the theme is toggled repeatedly.
    map.on("style.load", () => {
      addNetworkLayers(
        map,
        themeRef.current,
        networkGeoJsonRef.current,
        selectedStationIdRef.current,
        selectionRingColorRef.current,
        showStationLabelsRef.current,
        routeRef.current,
      );
      addRouteLayers(
        map,
        themeRef.current,
        routeSourceGeoJsonRef.current,
        networkGeoJsonRef.current,
        routeRef.current,
      );
      syncRoute(map);
      // A theme toggle runs `setStyle`, which fires `style.load` again and
      // destroys/recreates every layer `addNetworkLayers` just re-added -
      // including whatever "station-selection" layer a pulse loop from
      // before the toggle was still animating. Restarting it here (rather
      // than relying only on the prop-driven effect below, which has no
      // reason to re-run on a theme change alone) is what keeps a selection
      // made before the toggle still pulsing after it.
      syncSelectionRing(map);
    });

    // Station selection: clicking a station point notifies
    // the parent with the station's id (from GeoJSON `properties.id`, per
    // `assembleNetwork`'s geojson output); the parent looks up the full
    // `Station` record for `StationPanel`, since geojson properties stay
    // minimal per CLAUDE.md 2.5 and never carry the full entity. Reading
    // through the ref (rather than closing over the `onStationClick` prop
    // directly) means this listener, registered once at init, always
    // calls the latest handler even though the init effect never re-runs.
    //
    // Registered now, not on `load`: `load` waits for a render with no
    // pending style change, and a deep-linked selection starts the pulse
    // loop (a paint change every frame) before the first such render, so
    // `load` never fired and stations ignored every hover and click. Layer
    // delegated listeners skip layers that do not exist yet, so binding
    // before `style.load` adds them is safe.
    //
    // Bound to the badge layer as well as the dot: the dot shrank to sit
    // inside a badge, so a click on the visible badge's edge would
    // otherwise miss. Badges hidden by collision or by the labels toggle
    // are not rendered and so never answer the hit test - the dot does.
    map.on("click", STATION_HIT_LAYER_IDS, (e) => {
      // While labels fade out they are still laid out at falling opacity
      // and still answer hit tests; once the toggle is off, only a dot
      // counts, so a click on the space a fading badge filled does nothing.
      const hit = e.features?.find(
        (f) => showStationLabelsRef.current || f.layer.id === "stations",
      );
      const id = hit?.properties?.id;
      if (typeof id === "string") onStationClickRef.current?.(id);
    });
    map.on("mouseenter", STATION_HIT_LAYER_IDS, () => {
      map.getCanvas().style.cursor = "pointer";
    });
    map.on("mouseleave", STATION_HIT_LAYER_IDS, () => {
      map.getCanvas().style.cursor = "";
    });

    mapRef.current = map;
    setControls({ map, geolocate });

    // Distance haze strengthens with the tilt: invisible in 2D, full by 45°,
    // where the far edge of the basemap extract starts showing. Written to
    // the DOM on every pitch frame, never through React state.
    const syncHaze = () => {
      const haze = hazeRef.current;
      if (haze) haze.style.opacity = String(Math.min(1, map.getPitch() / 45));
    };
    map.on("pitch", syncHaze);
    syncHaze();

    return () => {
      window.clearTimeout(foldCredits);
      if (routeDrawFrameRef.current !== null) {
        cancelAnimationFrame(routeDrawFrameRef.current);
      }
      setControls(null);
      map.remove();
      mapRef.current = null;
      maplibregl.removeProtocol("pmtiles");
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once by
    // design; `networkGeoJson`, `onStationClick` and `theme` flow through the
    // refs above instead, see the comment on those refs.
  }, []);

  // Fly to a station picked from a list. Declared after the init effect so
  // a deep link's first focus finds the map already created. The offset
  // centres the station in the part of the map left visible: right of the
  // floating panel on desktop, above the half-raised sheet on phones.
  // `flyTo` honours prefers-reduced-motion by jumping instead.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focus) return;
    const desktop = window.matchMedia(DESKTOP_QUERY).matches;
    map.flyTo({
      center: [focus.lon, focus.lat],
      zoom: Math.max(map.getZoom(), FOCUS_MIN_ZOOM),
      offset: desktop
        ? [FOCUS_PANEL_OFFSET_X, 0]
        : [0, -window.innerHeight * 0.25],
      speed: 1.6,
    });
  }, [focus]);

  return (
    <>
      <div ref={containerRef} className="map-canvas" />
      <div
        ref={hazeRef}
        className="map-haze"
        aria-hidden="true"
        style={{ "--haze": basemapFlavor(theme).earth } as CSSProperties}
      />
      {controls && (
        <MapControls
          map={controls.map}
          geolocate={controls.geolocate}
          home={homeView}
        />
      )}
    </>
  );
}
