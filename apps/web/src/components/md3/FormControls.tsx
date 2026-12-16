"use client";

import type { InputHTMLAttributes } from "react";

export function TextField(
  props: InputHTMLAttributes<HTMLInputElement> & {
    readonly label: string;
  },
) {
  const { label, className = "", ...rest } = props;
  return (
    <label className="md3-field">
      <span className="md3-field-label">{label}</span>
      <input className={`md3-input ${className}`.trim()} {...rest} />
    </label>
  );
}

export function SwitchField(props: {
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly label: string;
  readonly description?: string;
}) {
  return (
    <div
      className="md3-switch-row"
      role="switch"
      aria-checked={props.checked}
      tabIndex={0}
      onClick={() => props.onChange(!props.checked)}
      onKeyDown={(e) => {
        if (e.key === " " || e.key === "Enter") {
          e.preventDefault();
          props.onChange(!props.checked);
        }
      }}
    >
      <div>
        <div style={{ fontSize: 13.5, fontWeight: 500 }}>{props.label}</div>
        {props.description && (
          <div style={{ fontSize: 12, color: "var(--md-on-surface-variant)", marginTop: 1 }}>
            {props.description}
          </div>
        )}
      </div>
      <span className={`md3-switch-track ${props.checked ? "checked" : ""}`}>
        <span className="md3-switch-thumb" />
      </span>
    </div>
  );
}
