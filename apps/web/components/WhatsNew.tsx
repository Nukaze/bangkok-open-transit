// apps/web/components/WhatsNew.tsx
"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useLang } from "../lib/lang";
import { t } from "../lib/i18n";
import {
  ClockIcon,
  CloseIcon,
  FewestChangesIcon,
  LinkIcon,
  RouteEndIcon,
  RouteStartIcon,
  TrashIcon,
} from "./icons";

// Shows on its own once a day until "Don't show again" is ticked (see
// lib/whatsNew.ts), and on tap from the "new" badges or Map settings.
// Text and icons only; a demo clip can come later, loaded on tap.
export function WhatsNew({
  onClose,
}: {
  /** `dontShowAgain` is the checkbox's state when the sheet closes. */
  onClose: (dontShowAgain: boolean) => void;
}) {
  const lang = useLang();
  const closeRef = useRef<HTMLButtonElement>(null);
  const [dontShowAgain, setDontShowAgain] = useState(false);
  const close = () => onClose(dontShowAgain);
  // Read through a ref so the Escape listener always sees the latest tick.
  const closeLatest = useRef(close);
  closeLatest.current = close;

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeLatest.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const items: [ReactNode, string, string][] = [
    [
      <span className="whats-new-pair" key="ab">
        <RouteStartIcon size={18} />
        <RouteEndIcon size={18} />
      </span>,
      "whats_new_route",
      "whats_new_route_body",
    ],
    [
      <FewestChangesIcon size={20} key="m" />,
      "whats_new_modes",
      "whats_new_modes_body",
    ],
    [<ClockIcon size={20} key="t" />, "whats_new_eta", "whats_new_eta_body"],
    [<TrashIcon size={20} key="e" />, "whats_new_edit", "whats_new_edit_body"],
    [<LinkIcon size={20} key="s" />, "whats_new_share", "whats_new_share_body"],
  ];

  return (
    <div className="whats-new-backdrop" onClick={close}>
      <section
        className="whats-new fade-in"
        role="dialog"
        aria-modal="true"
        aria-labelledby="whats-new-title"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="whats-new-head">
          <h2 id="whats-new-title">{t("whats_new_title", lang)}</h2>
          <button
            type="button"
            ref={closeRef}
            className="icon-btn"
            aria-label={t("close", lang)}
            onClick={close}
          >
            <CloseIcon size={18} />
          </button>
        </header>
        <ul className="whats-new-list">
          {items.map(([icon, title, body]) => (
            <li key={title}>
              <span className="whats-new-icon">{icon}</span>
              <span>
                <strong>{t(title, lang)}</strong>
                <span className="whats-new-body">{t(body, lang)}</span>
              </span>
            </li>
          ))}
        </ul>
        <label className="whats-new-dismiss" htmlFor="whats-new-dont-show">
          <input
            id="whats-new-dont-show"
            type="checkbox"
            checked={dontShowAgain}
            onChange={(e) => setDontShowAgain(e.target.checked)}
          />
          {t("whats_new_dont_show", lang)}
        </label>
        <button
          type="button"
          className="btn btn-primary whats-new-done"
          onClick={close}
        >
          {t("whats_new_done", lang)}
        </button>
      </section>
    </div>
  );
}
