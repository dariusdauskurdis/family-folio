"use client";

import { type ReactNode, useMemo, useState } from "react";

export type SortValue = number | string | null | undefined;

export interface SortColumn<T> {
  key: string;
  label: ReactNode;
  /** Right-aligned header (for tables whose numeric cells are right-aligned). */
  num?: boolean;
  /** Omit to make the column not sortable. Null/undefined values always sort last. */
  value?: (row: T) => SortValue;
  title?: string;
}

type SortState = { key: string; dir: 1 | -1 } | null;

function compare(a: SortValue, b: SortValue, dir: 1 | -1): number {
  const aMissing = a === null || a === undefined || (typeof a === "number" && Number.isNaN(a));
  const bMissing = b === null || b === undefined || (typeof b === "number" && Number.isNaN(b));
  if (aMissing || bMissing) return aMissing === bMissing ? 0 : aMissing ? 1 : -1; // missing last in both directions
  if (typeof a === "string" && typeof b === "string") return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }) * dir;
  return (a < b ? -1 : a > b ? 1 : 0) * dir;
}

/**
 * Click-to-sort table headers. The first click sorts text A→Z and numbers largest first
 * (dates as ISO strings: oldest first),
 * the second click reverses, the third restores the original order.
 */
export function useSort<T>(rows: readonly T[], columns: readonly SortColumn<T>[], initial: SortState = null) {
  const [sort, setSort] = useState<SortState>(initial);

  const sorted = useMemo(() => {
    const col = sort && columns.find((c) => c.key === sort.key);
    if (!sort || !col?.value) return [...rows];
    const get = col.value;
    // Stable: equal values keep their original order.
    return rows.map((row, i) => ({ row, i, v: get(row) })).sort((a, b) => compare(a.v, b.v, sort.dir) || a.i - b.i).map((x) => x.row);
  }, [rows, columns, sort]);

  const firstDir = (sample: SortValue): 1 | -1 => (typeof sample === "number" ? -1 : 1);

  const header = (col: SortColumn<T>) => {
    const cls = col.num ? "num" : undefined;
    if (!col.value) return <th key={col.key} scope="col" className={cls} title={col.title}>{col.label}</th>;
    const dir = sort?.key === col.key ? sort.dir : 0;
    const onClick = () => {
      const sample = rows.map((r) => col.value!(r)).find((v) => v !== null && v !== undefined);
      const first = firstDir(sample);
      setSort(dir === 0 ? { key: col.key, dir: first } : dir === first ? { key: col.key, dir: (-first) as 1 | -1 } : null);
    };
    return (
      <th key={col.key} scope="col" className={cls} title={col.title} aria-sort={dir === 1 ? "ascending" : dir === -1 ? "descending" : "none"}>
        <button type="button" className={`sort-button${dir ? " sorted" : ""}`} onClick={onClick}>
          {col.label}<span className="sort-arrow" aria-hidden="true">{dir === 1 ? "↑" : dir === -1 ? "↓" : "↕"}</span>
        </button>
      </th>
    );
  };

  return { sorted, header, sort };
}

/** Parses a decimal string for sorting; null when missing or not a number. */
export function n(v: string | number | null | undefined): number | null {
  if (v === null || v === undefined || v === "") return null;
  const x = typeof v === "number" ? v : Number(v);
  return Number.isFinite(x) ? x : null;
}
