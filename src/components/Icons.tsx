/** Small stroke icons (24×24 grid, currentColor). Decorative: buttons carry their own text labels. */
import type { ReactNode } from "react";

function Icon({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <svg className={`icon${className ? ` ${className}` : ""}`} viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {children}
    </svg>
  );
}

/** Two circular arrows. */
export function RefreshIcon({ spinning = false }: { spinning?: boolean }) {
  return (
    <Icon className={spinning ? "icon-spin" : undefined}>
      <path d="M21 12a9 9 0 0 1-15.5 6.2L3 15.7" />
      <path d="M3 21v-5.3h5.3" />
      <path d="M3 12a9 9 0 0 1 15.5-6.2L21 8.3" />
      <path d="M21 3v5.3h-5.3" />
    </Icon>
  );
}

/** Document with a folded corner and a download arrow. */
export function PdfIcon() {
  return (
    <Icon>
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
      <path d="M14 3v5h5" />
      <path d="M12 11v6" />
      <path d="m9.5 14.5 2.5 2.5 2.5-2.5" />
    </Icon>
  );
}

/** Spreadsheet grid. */
export function SheetIcon() {
  return (
    <Icon>
      <rect x="4" y="3" width="16" height="18" rx="2" />
      <path d="M4 9h16M4 15h16M10 9v12" />
    </Icon>
  );
}

export function CloseIcon() {
  return (
    <Icon>
      <path d="M18 6 6 18M6 6l12 12" />
    </Icon>
  );
}
