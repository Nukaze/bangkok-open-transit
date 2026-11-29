// apps/web/components/RoutePanel.tsx
"use client";

import type { ReactNode } from "react";
import type { Line } from "schema";
import type { RouteMode, RouteResult } from "network-graph";
import type { StationWithStatus } from "../lib/types";
import { names, useLang } from "../lib/lang";
import { t } from "../lib/i18n";
import type { RouteBlock } from "../lib/route";
import { LineLogo } from "./LineLogo";
import {
  CloseIcon,
  FewestChangesIcon,
  FewestStopsIcon,
  RouteEndIcon,
  RouteStartIcon,
  SwapVerticalIcon,
} from "./icons";

export function RoutePanel({
  from,
  to,
  mode,
  result,
  lines,
  stationById,
  onSwap,
  onMode,
  note,
  onClear,
}: {
  from: StationWithStatus | null;
  to: StationWithStatus | null;
  mode: RouteMode;
  // null with both ends set means no route exists (or an end is not routable).
  result: RouteResult | null;
  lines: Line[];
  stationById: Map<string, StationWithStatus>;
  onSwap: () => void;
  onMode: (mode: RouteMode) => void;
  // Transient reason the last picked station was refused as a route end.
  note: RouteBlock;
  onClear: () => void;
}) {
  const lang = useLang();
  const linesById = new Map(lines.map((l) => [l.id, l]));
  const stationName = (id: string) => {
    const station = stationById.get(id);
    return station ? names(station, lang).primary : id;
  };

  const endRow = (
    label: string,
    station: StationWithStatus | null,
    icon: ReactNode,
  ) => (
    <div className="route-end">
      <span className="route-end-mark">{icon}</span>
      <span className="route-end-text">
        <span className="route-end-label">{label}</span>
        <span className="route-end-name">
          {station ? names(station, lang).primary : "-"}
        </span>
      </span>
    </div>
  );

  let status: ReactNode = null;
  if (from === null) {
    status = <p className="empty">{t("route_pick_origin", lang)}</p>;
  } else if (to === null) {
    status = <p className="empty">{t("route_pick_destination", lang)}</p>;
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
        <ol className="route-steps">{steps}</ol>
      </>
    );
  }

  return (
    <article className="fade-in" aria-label={t("route_panel", lang)}>
      <div className="route-ends">
        {endRow(t("route_from_label", lang), from, <RouteStartIcon />)}
        {endRow(t("route_to_label", lang), to, <RouteEndIcon />)}
        <button
          type="button"
          className="btn btn-secondary route-swap"
          aria-label={t("route_swap", lang)}
          title={t("route_swap", lang)}
          onClick={onSwap}
        >
          <SwapVerticalIcon />
        </button>
        {/* Top corner, like the station panel's close: on a phone the sheet
            opens at half height, where a footer button sits below the fold. */}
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
