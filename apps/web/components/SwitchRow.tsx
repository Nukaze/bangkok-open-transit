// apps/web/components/SwitchRow.tsx
"use client";

/** An on/off row for the Map settings list. */
export function SwitchRow({
  label,
  on,
  onChange,
}: {
  label: string;
  on: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <button
      type="button"
      className="row"
      onClick={() => onChange(!on)}
      // A real on/off toggle: the label stays fixed and `aria-pressed`
      // carries the state, so the two never contradict.
      aria-pressed={on}
    >
      <span className="row-main row-title">{label}</span>
      <span className="switch" aria-hidden="true" />
    </button>
  );
}
