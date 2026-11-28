/** Display formatting only. Values arrive as exact decimal strings; rounding happens here. */
const nokFmt = new Intl.NumberFormat("en-NO", { maximumFractionDigits: 0 });
const qtyFmt = new Intl.NumberFormat("en-US", { maximumFractionDigits: 6 });

export function num(v: string | number | null | undefined): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

export function nok(v: string | number | null | undefined, opts: { signed?: boolean } = {}): string {
  const n = num(v);
  if (n === null) return "—";
  const r = Math.round(n);
  const s = `${nokFmt.format(Math.abs(r))} kr`;
  if (r < 0) return `−${s}`;
  return opts.signed && r > 0 ? `+${s}` : s;
}

export function money(v: string | number | null | undefined, currency: string): string {
  const n = num(v);
  if (n === null) return "—";
  const digits = Math.abs(n) < 1 ? 4 : 2;
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: digits }).format(n);
  } catch {
    return `${n.toFixed(2)} ${currency}`;
  }
}

export function qty(v: string | number | null | undefined): string {
  const n = num(v);
  return n === null ? "—" : qtyFmt.format(n).replace(/,/g, "\u202f");
}

/** "3-for-1" for a SPLIT transaction (quantity = new shares, price = old shares). */
export function splitLabel(t: { quantity: string; price: string }): string {
  return `${qty(t.quantity)}-for-${qty(t.price)}`;
}

export function pct(v: string | number | null | undefined, opts: { signed?: boolean; digits?: number } = {}): string {
  const n = num(v);
  if (n === null) return "—";
  const d = opts.digits ?? (Math.abs(n) >= 10 ? 1 : 2);
  const s = `${Math.abs(n).toFixed(d)}%`;
  if (n < 0 && Number(Math.abs(n).toFixed(d)) !== 0) return `−${s}`;
  return opts.signed && n > 0 ? `+${s}` : s;
}

const dateFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/Oslo" });
const dateTimeFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Oslo", timeZoneName: "short" });
const shortDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso);
  return Number.isNaN(d.getTime()) ? iso : dateFmt.format(d);
}
export function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : dateTimeFmt.format(d);
}
const monthYear = new Intl.DateTimeFormat("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
export function fmtMonthYear(day: string): string {
  return monthYear.format(new Date(`${day}T12:00:00Z`));
}

export function fmtShortDate(day: string): string {
  return shortDate.format(new Date(`${day}T12:00:00Z`));
}

export function gainClass(v: string | number | null | undefined): string {
  const n = num(v);
  if (n === null || Math.round(n) === 0) return "";
  return n > 0 ? "green" : "red";
}
export function arrow(v: string | number | null | undefined): string {
  const n = num(v);
  if (n === null || Math.round(n) === 0) return "";
  return n > 0 ? "▲ " : "▼ ";
}

export const QUOTE_STATUS_LABEL: Record<string, string> = {
  valid: "Live",
  delayed: "Delayed",
  closed: "Close",
  stale: "Stale",
  missing: "No quote",
  invalid: "Invalid quote",
};
export const FX_STATUS_LABEL: Record<string, string> = { base: "NOK", valid: "FX ok", stale: "Stale FX", missing: "No FX rate" };

export function actionBadgeClass(action: string): string {
  switch (action) {
    case "BUY":
    case "INCREASE":
      return "badge";
    case "SELL":
    case "REDUCE":
      return "badge sell";
    case "WAIT":
    case "REVIEW":
      return "badge wait";
    case "NO_DATA":
      return "badge muted";
    default:
      return "badge neutral";
  }
}

export function safeFilenamePart(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-|-$/g, "");
}
