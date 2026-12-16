"use client";

export function Snackbar(props: { readonly message: string | null }) {
  if (!props.message) return null;
  return (
    <div className="md3-snackbar" role="status" aria-live="polite">
      {props.message}
    </div>
  );
}
