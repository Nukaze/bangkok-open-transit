// apps/web/components/RoutePanel.tsx
"use client";

import { useState, type ReactNode } from "react";
import type { Line } from "schema";
import type { RouteMode, RouteResult } from "network-graph";
import type { StationWithStatus } from "../lib/types";
import { names, useLang } from "../lib/lang";
import { t } from "../lib/i18n";
import type { RouteBlock } from "../lib/route";
import type { Eta } from "../lib/eta";
import type { TimetableSummary } from "./HomeClient";
import type { RouteAnimationStyle } from "../lib/routeAnimation";
import { LineLogo } from "./LineLogo";
import {
  CloseIcon,
  FewestChangesIcon,
  FewestStopsIcon,
  LinkIcon,
  RouteEndIcon,
  RouteStartIcon,
  SwapVerticalIcon,
  TrashIcon,
} from "./icons";

export function RoutePanel({
  from,
  to,
  mode,
  result,
  eta,
  etaTimetable,
  lines,
  stationById,
  onSwap,
  onMode,
  note,
  onUnset,
  onClear,
  animation,
}: {
  from: StationWithStatus | null;
  to: StationWithStatus | null;
  mode: RouteMode;
  // null with both ends set means no route exists (or an end is not routable).
  result: RouteResult | null;
  /** Approximate travel time (lib/eta.ts); null when there is no route. */
  eta: Eta | null;
  /** The timetable behind a fully sourced time, for its link. */
  etaTimetable: TimetableSummary | null;
  lines: Line[];
  stationById: Map<string, StationWithStatus>;
  onSwap: () => void;
  onMode: (mode: RouteMode) => void;
  // Transient reason the last picked station was refused as a route end.
  note: RouteBlock;
  /** Removes one end, from its row's bin. */
  onUnset: (end: "from" | "to") => void;
  /** Closes the whole route, from the card's corner ×. */
  onClear: () => void;
  /**
   * Which animation a new route plays. Null hides the picker: the animation
   * is switched off in Map settings, or the viewer prefers reduced motion.
   */
  animation: {
    style: RouteAnimationStyle;
    onChange: (style: RouteAnimationStyle) => void;
  } | null;
}) {
  const lang = useLang();
  const [copied, setCopied] = useState(false);
  // Same flow as the station panel's Share: the phone's share sheet where
  // there is one, otherwise the link on the clipboard. HomeClient keeps the
  // URL on `?from=&to=&mode=` while a route is shown.
  const shareRoute = async () => {
    const url = window.location.href;
    const title =
      from && to
        ? `${names(from, lang).primary} → ${names(to, lang).primary}`
        : document.title;
    try {
      if (navigator.share && matchMedia("(pointer: coarse)").matches) {
        await navigator.share({ title, url });
        return;
      }
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Share sheet dismissed or clipboard blocked: nothing to report.
    }
  };
  const linesById = new Map(lines.map((l) => [l.id, l]));
  const stationName = (id: string) => {
    const station = stationById.get(id);
    return station ? names(station, lang).primary : id;
  };

  // The next map tap or search pick fills the first empty end (`pickEnd`),
  // so that row says what to do and is marked as the one waiting.
  const waiting = from === null ? "from" : to === null ? "to" : null;
  const endRow = (
    end: "from" | "to",
    station: StationWithStatus | null,
    icon: ReactNode,
  ) => (
    <div
      className="route-end"
      data-waiting={waiting === end ? "true" : undefined}
    >
      <span className="route-end-mark">{icon}</span>
      <span className="route-end-text">
        <span className="route-end-label">
          {t(end === "from" ? "route_from_label" : "route_to_label", lang)}
        </span>
        <span className="route-end-name">
          {station
            ? names(station, lang).primary
            : waiting === end
              ? t("route_pick_hint", lang)
              : "-"}
        </span>
      </span>
      {station && (
        <button
          type="button"
          className="route-unset"
          aria-label={t(
            end === "from" ? "route_unset_from" : "route_unset_to",
            lang,
          )}
          title={t(
            end === "from" ? "route_unset_from" : "route_unset_to",
            lang,
          )}
          onClick={() => onUnset(end)}
        >
          <TrashIcon />
        </button>
      )}
    </div>
  );

  let status: ReactNode = null;
  if (from === null || to === null) {
    // The empty row already says how to fill it.
    status = null;
  } else if (from.id === to.id) {
    status = <p className="empty">{t("route_same_station", lang)}</p>;
  } else if (result === null) {
    status = <p className="empty">{t("route_none", lang)}</p>;
  } else {
    const steps: ReactNode[] = [];
    result.legs.forEach((leg, i) => {
      // A change sits between legs, at the first station of the next one.
      // A walk-only leg (one station, no segments) is nothing but that change,
      // so it must never render as "Ride X for 0 stops".
      if (i > 0) {
        steps.push(
          <li key={`change-${i}`} className="route-step route-step-change">
            {t("route_change_at", lang).replace(
              "{station}",
              stationName(leg.stations[0] ?? ""),
            )}
          </li>,
        );
      }
      if (leg.segments.length === 0) return;
      const line = linesById.get(leg.line);
      const lineName = line ? names(line, lang).primary : leg.line;
      steps.push(
        <li key={`ride-${i}`} className="route-step">
          {line && <LineLogo line={line} size={24} />}
          <span>
            {t(
              leg.segments.length === 1 ? "route_ride_one" : "route_ride",
              lang,
            )
              .replace("{line}", lineName)
              .replace("{stops}", String(leg.segments.length))}
          </span>
        </li>,
      );
    });
    status = (
      <>
        <div className="route-summary-row">
          <p className="route-summary">
            {t("route_summary", lang)
              .replace(
                "{stops}",
                t(
                  result.stops === 1 ? "route_stops_one" : "route_stops_n",
                  lang,
                ).replace("{n}", String(result.stops)),
              )
              .replace(
                "{changes}",
                t(
                  result.interchanges === 1
                    ? "route_changes_one"
                    : "route_changes_n",
                  lang,
                ).replace("{n}", String(result.interchanges)),
              )}
          </p>
          <button
            type="button"
            className="btn btn-secondary route-share"
            onClick={shareRoute}
          >
            <LinkIcon />
            {copied ? t("copied", lang) : t("share", lang)}
          </button>
        </div>
        {eta && (
          <div className="route-eta">
            <p className="route-eta-time">
              {t("route_eta", lang).replace(
                "{n}",
                String(Math.max(1, Math.round(eta.seconds / 60))),
              )}
            </p>
            <p className="route-eta-note">
              {eta.estimated || !etaTimetable ? (
                t("route_eta_estimated", lang)
              ) : (
                <a
                  href={etaTimetable.source.url}
                  target="_blank"
                  rel="noreferrer"
                >
                  {t("route_eta_timetable", lang)}
                </a>
              )}
            </p>
          </div>
        )}
        <ol className="route-steps">{steps}</ol>
        {animation && (
          <div className="route-anim">
            <span className="route-anim-label" id="route-anim-label">
              {t("route_anim_label", lang)}
            </span>
            <div
              className="segmented route-anim-picker"
              role="group"
              aria-labelledby="route-anim-label"
              data-value={animation.style === "linear" ? "first" : "second"}
            >
              <button
                type="button"
                aria-pressed={animation.style === "linear"}
                onClick={() => animation.onChange("linear")}
              >
                {t("route_anim_linear", lang)}
              </button>
              <button
                type="button"
                aria-pressed={animation.style === "dijkstra"}
                onClick={() => animation.onChange("dijkstra")}
              >
                {t("route_anim_dijkstra", lang)}
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return (
    <article className="fade-in" aria-label={t("route_panel", lang)}>
      <div className="route-ends">
        {endRow("from", from, <RouteStartIcon />)}
        {endRow("to", to, <RouteEndIcon />)}
        <button
          type="button"
          className="btn btn-secondary route-swap"
          aria-label={t("route_swap", lang)}
          title={t("route_swap", lang)}
          onClick={onSwap}
        >
          <SwapVerticalIcon />
        </button>
        {/* Top corner, like the station panel's close: × closes the card here
            too, and on a phone it stays in reach at any sheet height. */}
        <button
          type="button"
          className="icon-btn station-close route-clear"
          aria-label={t("route_clear", lang)}
          title={t("route_clear", lang)}
          onClick={onClear}
        >
          <CloseIcon size={18} />
        </button>
      </div>

      <div
        className="segmented route-mode"
        role="group"
        data-value={mode === "stops" ? "first" : "second"}
      >
        <button
          type="button"
          aria-pressed={mode === "stops"}
          onClick={() => onMode("stops")}
        >
          <FewestStopsIcon size={20} />
          {t("route_mode_stops", lang)}
        </button>
        <button
          type="button"
          aria-pressed={mode === "interchanges"}
          onClick={() => onMode("interchanges")}
        >
          <FewestChangesIcon size={20} />
          {t("route_mode_interchanges", lang)}
        </button>
      </div>

      <section className="section">
        {status}
        {note !== null && (
          <p className="route-note" role="status">
            {t(`route_block_${note}`, lang)}
          </p>
        )}
      </section>
    </article>
  );
}
