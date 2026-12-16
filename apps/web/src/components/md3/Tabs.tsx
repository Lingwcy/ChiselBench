"use client";

import type { ReactNode } from "react";

export interface TabOption<T extends string> {
  readonly value: T;
  readonly label: string;
  readonly icon?: ReactNode;
}

/**
 * Material Design 3 Primary Tabs (pill-elevation tonal bar, zero harsh borders).
 */
export function Tabs<T extends string>(props: {
  readonly value: T;
  readonly options: ReadonlyArray<TabOption<T>>;
  readonly onChange: (value: T) => void;
  readonly ariaLabel?: string;
}) {
  return (
    <div className="md3-tabs" role="tablist" aria-label={props.ariaLabel ?? "Navigation tabs"}>
      {props.options.map((opt) => {
        const active = opt.value === props.value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            className={`md3-tab ${active ? "active" : ""}`}
            onClick={() => props.onChange(opt.value)}
          >
            {opt.icon}
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * Material Design 3 Segmented Button for compact mutually-exclusive filters & modes.
 */
export function SegmentedButton<T extends string>(props: {
  readonly value: T;
  readonly options: ReadonlyArray<TabOption<T>>;
  readonly onChange: (value: T) => void;
  readonly ariaLabel?: string;
}) {
  return (
    <div className="md3-segmented" role="radiogroup" aria-label={props.ariaLabel ?? "Options"}>
      {props.options.map((opt) => {
        const selected = opt.value === props.value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={selected}
            className={`md3-seg-item ${selected ? "selected" : ""}`}
            onClick={() => props.onChange(opt.value)}
          >
            {opt.icon}
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}
