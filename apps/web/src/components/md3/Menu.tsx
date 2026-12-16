"use client";

import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";

export interface SelectOption<T extends string> {
  readonly value: T;
  readonly label: string;
  readonly hint?: string;
}

/**
 * Material Design 3 Popover Menu Select — replaces native <select> with elevated tonal surface.
 */
export function SelectMenu<T extends string>(props: {
  readonly value: T;
  readonly options: ReadonlyArray<SelectOption<T>>;
  readonly onChange: (value: T) => void;
  readonly variant?: "pill" | "field";
  readonly align?: "left" | "right";
  readonly placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const current = props.options.find((o) => o.value === props.value);
  const isField = props.variant === "field";

  return (
    <div
      ref={rootRef}
      className="md3-menu-root"
      style={isField ? { width: "100%" } : undefined}
    >
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        className={`md3-menu-trigger ${isField ? "md3-menu-trigger-field" : ""}`}
        onClick={() => setOpen((v) => !v)}
      >
        <span
          style={{
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {current?.label ?? props.placeholder ?? "请选择"}
        </span>
        <ChevronDown
          size={15}
          style={{
            flexShrink: 0,
            color: "var(--md-on-surface-variant)",
            transform: open ? "rotate(180deg)" : "none",
            transition: "transform 160ms var(--md-motion)",
          }}
        />
      </button>

      {open && (
        <div
          role="listbox"
          className={`md3-menu-popover ${props.align === "right" ? "align-right" : "align-left"}`}
          style={isField ? { width: "100%" } : undefined}
        >
          {props.options.map((opt) => {
            const selected = opt.value === props.value;
            return (
              <button
                key={opt.value}
                type="button"
                role="option"
                aria-selected={selected}
                className={`md3-menu-item ${selected ? "selected" : ""}`}
                onClick={() => {
                  props.onChange(opt.value);
                  setOpen(false);
                }}
              >
                <div style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{opt.label}</span>
                  {opt.hint && (
                    <span style={{ fontSize: 11.5, opacity: 0.72, marginTop: 1 }}>{opt.hint}</span>
                  )}
                </div>
                {selected && <Check size={14} style={{ flexShrink: 0 }} />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
