"use client";

import type { ButtonHTMLAttributes, ReactNode } from "react";

export type ButtonVariant = "filled" | "tonal" | "text";
export type ButtonSize = "sm" | "md" | "lg";

export function Button(
  props: ButtonHTMLAttributes<HTMLButtonElement> & {
    readonly variant?: ButtonVariant;
    readonly size?: ButtonSize;
    readonly children: ReactNode;
  },
) {
  const { variant = "filled", size = "md", className = "", children, ...rest } = props;
  const sizeClass = size === "sm" ? "md3-btn-sm" : size === "lg" ? "md3-btn-lg" : "";
  return (
    <button
      type={rest.type ?? "button"}
      className={`md3-btn md3-btn-${variant} ${sizeClass} ${className}`.trim()}
      {...rest}
    >
      {children}
    </button>
  );
}

export function IconButton(
  props: ButtonHTMLAttributes<HTMLButtonElement> & {
    readonly tonal?: boolean;
    readonly label: string;
    readonly children: ReactNode;
  },
) {
  const { tonal = false, label, className = "", children, ...rest } = props;
  return (
    <button
      type={rest.type ?? "button"}
      aria-label={label}
      title={label}
      className={`md3-icon-btn ${tonal ? "md3-icon-btn-tonal" : ""} ${className}`.trim()}
      {...rest}
    >
      {children}
    </button>
  );
}
