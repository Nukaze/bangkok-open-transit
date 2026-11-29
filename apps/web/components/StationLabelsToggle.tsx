// apps/web/components/StationLabelsToggle.tsx
"use client";

import { useLang } from "../lib/lang";
import { t } from "../lib/i18n";
import { SwitchRow } from "./SwitchRow";

export function StationLabelsToggle({
  on,
  onChange,
}: {
  on: boolean;
  onChange: (on: boolean) => void;
}) {
  const lang = useLang();
  return (
    <SwitchRow label={t("station_labels", lang)} on={on} onChange={onChange} />
  );
}
