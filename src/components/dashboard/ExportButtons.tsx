"use client";

import { useState } from "react";
import type { Scope } from "@/lib/validation";
import { PdfIcon, SheetIcon } from "../Icons";

type Kind = "pdf" | "xlsx";
const LABEL: Record<Kind, string> = { pdf: "PDF", xlsx: "Excel" };

/**
 * One-click exports of everything available for the selected portfolio (and account):
 * the PDF report, and an Excel workbook with the portfolio and all transactions.
 * Files are generated locally and downloaded to this computer.
 */
export function ExportButtons({ scope, accountId }: { scope: Scope; accountId: string | null }) {
  const [busy, setBusy] = useState<Kind | null>(null);
  const [error, setError] = useState<{ kind: Kind; message: string } | null>(null);
  const query = accountId ? `?${new URLSearchParams({ account: accountId })}` : "";

  async function download(kind: Kind) {
    setBusy(kind);
    setError(null);
    try {
      const res = await fetch(`/api/reports/${scope}/${kind}${query}`, { cache: "no-store" });
      if (!res.ok) {
        const j = await res.json().catch(() => null);
        throw new Error(j?.errors?.join("; ") ?? `${LABEL[kind]} export failed (${res.status})`);
      }
      const blob = await res.blob();
      const filename = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? `familyfolio-${scope}.${kind}`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (e) {
      setError({ kind, message: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      {(["pdf", "xlsx"] as const).map((kind) => (
        <button key={kind} type="button" className="icon-button" onClick={() => void download(kind)} disabled={busy !== null} data-testid={`export-${kind}`} title={kind === "pdf" ? "Download the full portfolio report as PDF" : "Download the portfolio and all transactions as an Excel workbook"}>
          {kind === "pdf" ? <PdfIcon /> : <SheetIcon />}
          <span>{busy === kind ? "Preparing…" : `Export ${LABEL[kind]}`}</span>
        </button>
      ))}
      {error && (
        <div className="notice error export-error" role="alert">
          {error.message}
          {error.kind === "pdf" && (
            <> · <a href={`/report/${scope}${query ? `${query}&` : "?"}autoprint=1`} target="_blank" rel="noopener">Open the print view</a> and use your browser’s “Save as PDF”.</>
          )}
        </div>
      )}
    </>
  );
}
