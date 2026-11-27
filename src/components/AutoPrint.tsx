"use client";

import { useEffect } from "react";

/** Browser print fallback when PDF generation is unavailable. */
export function AutoPrint() {
  useEffect(() => {
    const t = setTimeout(() => window.print(), 400);
    return () => clearTimeout(t);
  }, []);
  return null;
}
