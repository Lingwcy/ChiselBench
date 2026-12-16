"use client";

import { useEffect, type ReactNode } from "react";
import { X } from "lucide-react";
import { IconButton } from "./Button";

/**
 * Material Design 3 Modal Dialog (28px shape, scrim blur, Escape & backdrop close).
 */
export function Dialog(props: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly title: string;
  readonly subtitle?: string;
  readonly maxWidth?: number;
  readonly headerExtra?: ReactNode;
  readonly footer?: ReactNode;
  readonly children: ReactNode;
}) {
  useEffect(() => {
    if (!props.open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") props.onClose();
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [props.open, props.onClose]);

  if (!props.open) return null;

  return (
    <div
      className="md3-scrim"
      role="dialog"
      aria-modal="true"
      aria-label={props.title}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) props.onClose();
      }}
    >
      <div className="md3-dialog" style={{ maxWidth: props.maxWidth ?? 640 }}>
        <div className="md3-dialog-header">
          <div style={{ minWidth: 0 }}>
            <h2 className="md3-dialog-title">{props.title}</h2>
            {props.subtitle && <p className="md3-dialog-subtitle">{props.subtitle}</p>}
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
            {props.headerExtra}
            <IconButton label="关闭" onClick={props.onClose}>
              <X size={18} />
            </IconButton>
          </div>
        </div>
        <div className="md3-dialog-body">{props.children}</div>
        {props.footer && <div className="md3-dialog-footer">{props.footer}</div>}
      </div>
    </div>
  );
}

/**
 * Material Design 3 Modal Side Sheet for live logs and secondary drawers.
 */
export function SideSheet(props: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly title: string;
  readonly subtitle?: string;
  readonly headerExtra?: ReactNode;
  readonly footer?: ReactNode;
  readonly children: ReactNode;
}) {
  useEffect(() => {
    if (!props.open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") props.onClose();
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [props.open, props.onClose]);

  if (!props.open) return null;

  return (
    <div
      className="md3-scrim md3-scrim-sheet"
      role="dialog"
      aria-modal="true"
      aria-label={props.title}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) props.onClose();
      }}
    >
      <div className="md3-sheet">
        <div className="md3-dialog-header">
          <div style={{ minWidth: 0 }}>
            <h2 className="md3-dialog-title">{props.title}</h2>
            {props.subtitle && <p className="md3-dialog-subtitle">{props.subtitle}</p>}
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
            {props.headerExtra}
            <IconButton label="关闭" onClick={props.onClose}>
              <X size={18} />
            </IconButton>
          </div>
        </div>
        <div className="md3-dialog-body">{props.children}</div>
        {props.footer && <div className="md3-dialog-footer">{props.footer}</div>}
      </div>
    </div>
  );
}
