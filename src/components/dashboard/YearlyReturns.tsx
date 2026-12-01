"use client";

import { useMemo, useState } from "react";
import type { DashboardView } from "@/lib/services/dashboard-data";
import type { YearRow } from "@/lib/finance/yearly";
import { arrow, fmtShortDate, gainClass, nok, num, qty } from "@/lib/format";
import { n, type SortColumn, useSort } from "./useSort";

type Selection = number | "All";
type InstrumentRow = YearRow["instruments"][number];

const held = (r: InstrumentRow) => num(r.quantity) !== 0;
const hasRealized = (r: InstrumentRow) => r.sells > 0 || (num(r.realizedNok) ?? 0) !== 0;

function Signed({ v }: { v: string | null }) {
  if (v === null) return <span className="muted">—</span>;
  return <span className={gainClass(v)}>{arrow(v)}{nok(v, { signed: true })}</span>;
}

/** A complete figure, or the priced-only figure marked "partial" when some companies lack a price. */
function MaybePartial({ full, partial }: { full: string | null; partial: string | null }) {
  if (full !== null || partial === null) return <Signed v={full} />;
  return <span className="partial-figure" title="Partial: some companies could not be valued"><Signed v={partial} /> <small className="partial-tag">Partial</small></span>;
}

function unrealizedNote(y: YearRow): string {
  const at = y.isCurrent ? "now" : `at ${fmtShortDate(y.asOf)} ${y.year}`;
  if (!y.missing.length) return `Value − open cost ${at}`;
  const what = y.isCurrent ? "no current price" : `no price ${at}`;
  return y.partialUnrealizedNok !== null ? `Excludes ${y.missing.join(", ")} (${what})` : `${what[0]!.toUpperCase()}${what.slice(1)} for ${y.missing.join(", ")}`;
}

function YearTable({ rows, isCurrent }: { rows: InstrumentRow[]; isCurrent: boolean }) {
  const columns = useMemo<SortColumn<InstrumentRow>[]>(() => [
    { key: "company", label: "Company", value: (r) => r.ticker },
    { key: "sells", label: "Sells", num: true, value: (r) => r.sells },
    { key: "realized", label: "Realized P/L", num: true, value: (r) => (hasRealized(r) ? n(r.realizedNok) : null) },
    { key: "shares", label: isCurrent ? "Shares now" : "Shares at year-end", num: true, value: (r) => (held(r) ? n(r.quantity) : null) },
    { key: "cost", label: "Open cost", num: true, value: (r) => (held(r) ? n(r.costNok) : null) },
    { key: "unrealized", label: isCurrent ? "Unrealized now" : "Unrealized at year-end", num: true, value: (r) => (held(r) ? n(r.unrealizedNok) : null) },
  ], [isCurrent]);
  const { sorted, header } = useSort(rows, columns);
  return (
    <div className="table-wrap" style={{ marginTop: 14 }}>
      <table className="data" data-testid="yearly-table">
        <thead>
          <tr>{columns.map(header)}</tr>
        </thead>
        <tbody>
          {sorted.map((r) => (
            <tr key={r.instrumentId}>
              <td><span className="symbol">{r.ticker}</span><br /><small>{r.name}</small></td>
              <td className="num">{r.sells || "—"}</td>
              <td className="num">{hasRealized(r) ? <Signed v={r.realizedNok} /> : <span className="muted">—</span>}</td>
              <td className="num">{held(r) ? qty(r.quantity) : "—"}</td>
              <td className="num">{held(r) ? nok(r.costNok) : "—"}</td>
              <td className="num">{held(r) ? <Signed v={r.unrealizedNok} /> : <span className="muted">—</span>}</td>
            </tr>
          ))}
          {sorted.length === 0 && (
            <tr><td colSpan={6} className="muted">No sells and no open positions in this period.</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

export function YearlyReturns({ view }: { view: DashboardView }) {
  const years = view.yearly;
  const [sel, setSel] = useState<Selection>(() => years[0]?.year ?? "All");
  if (!years.length) return null;
  const selected: Selection = sel === "All" || years.some((y) => y.year === sel) ? sel : years[0]!.year;
  const current = years.find((y) => y.isCurrent) ?? years[0]!;
  const year = selected === "All" ? null : years.find((y) => y.year === selected)!;

  const realizedTotal = years.reduce((s, y) => s + (num(y.realizedNok) ?? 0), 0);
  const sellsTotal = years.reduce((s, y) => s + y.sells, 0);
  const realized = year ? year.realizedNok : String(realizedTotal);
  const sells = year ? year.sells : sellsTotal;
  const sumOf = (pick: (y: YearRow) => string) => (year ? num(pick(year)) ?? 0 : years.reduce((s, y) => s + (num(pick(y)) ?? 0), 0));
  const writeOff = sumOf((y) => y.writeOffNok);
  const fraction = sumOf((y) => y.fractionNok);
  const distribution = sumOf((y) => y.distributionNok);
  // Fractional shares are not part of realized (broker method); sales, bankruptcies and cash distributions are.
  const fromSales = (num(realized) ?? 0) - writeOff - distribution;
  const signed = (v: number) => nok(String(v), { signed: true });
  const realizedParts = [
    `${sells} sell${sells === 1 ? "" : "s"} ${signed(fromSales)}`,
    writeOff !== 0 ? `bankruptcies ${signed(writeOff)}` : null,
    distribution !== 0 ? `cash distributions ${signed(distribution)}` : null,
  ].filter(Boolean).join(" · ");
  const unrealRow = year ?? current;

  // Per-company rows: for a single year use that year's breakdown; for "All" combine
  // realized across years with the current open position.
  const rows = year
    ? year.instruments
    : (() => {
        const open = new Map(current.instruments.map((r) => [r.instrumentId, r]));
        const map = new Map<string, YearRow["instruments"][number]>();
        for (const y of years) {
          for (const r of y.instruments) {
            const prev = map.get(r.instrumentId);
            const base = open.get(r.instrumentId) ?? { ...r, quantity: "0", costNok: "0", valueNok: "0", unrealizedNok: "0" };
            map.set(r.instrumentId, {
              ...base,
              realizedNok: String((num(prev?.realizedNok) ?? 0) + (num(r.realizedNok) ?? 0)),
              sells: (prev?.sells ?? 0) + r.sells,
            });
          }
        }
        return [...map.values()].sort((a, b) => a.ticker.localeCompare(b.ticker));
      })();
  // Write-offs (bankruptcy, fractional payouts) realize P/L without a sale, so they count too.
  const shown = rows.filter((r) => hasRealized(r) || held(r));

  const stats = [
    {
      label: year ? `Realized P/L ${year.year}` : "Realized P/L · all years",
      value: <Signed v={realized} />,
      sub: [
        writeOff !== 0 || distribution !== 0 ? realizedParts : `${sells} sell${sells === 1 ? "" : "s"} · weighted-average cost`,
        fraction !== 0 ? `fractional shares removed: cost ${signed(fraction)} (not realized)` : null,
      ].filter(Boolean).join(" · "),
      title: "Like DNB: fractional shares left after reverse splits are removed with their cost, without booking a realized loss. Only cash received for them counts as realized.",
      testId: "yearly-realized",
    },
    {
      label: unrealRow.isCurrent ? "Unrealized P/L now" : `Unrealized P/L at year-end ${unrealRow.year}`,
      value: <MaybePartial full={unrealRow.unrealizedNok} partial={unrealRow.partialUnrealizedNok} />,
      sub: unrealizedNote(unrealRow),
      warn: unrealRow.missing.length > 0,
      testId: "yearly-unrealized",
    },
    year
      ? {
          label: `Change in unrealized during ${year.year}`,
          value: <MaybePartial full={year.unrealizedChangeNok} partial={year.partialUnrealizedChangeNok} />,
          sub: year.unrealizedChangeNok !== null
            ? `vs. end of ${year.year - 1}`
            : year.partialUnrealizedChangeNok !== null
              ? `vs. end of ${year.year - 1} · excludes ${year.changeExcluded.join(", ")} (no price at one year-end)`
              : "Needs valuations at both year-ends",
          warn: year.unrealizedChangeNok === null && year.partialUnrealizedChangeNok !== null,
          testId: "yearly-change",
        }
      : {
          label: "Total P/L (realized + unrealized now)",
          value: <Signed v={current.unrealizedNok === null ? null : String(realizedTotal + (num(current.unrealizedNok) ?? 0))} />,
          sub: current.unrealizedNok === null ? "Unrealized incomplete" : "Since first transaction",
          testId: "yearly-total",
        },
  ];

  return (
    <section className="card holdings" data-testid="yearly-returns">
      <div className="heading">
        <h2>Realized &amp; unrealized by year</h2>
        <div className="ranges" role="group" aria-label="Filter by year">
          {(["All", ...years.map((y) => y.year)] as Selection[]).map((y) => (
            <button key={y} type="button" className={y === selected ? "active" : ""} aria-pressed={y === selected} onClick={() => setSel(y)} data-testid={`year-${y}`}>
              {y === "All" ? "All years" : y}
            </button>
          ))}
        </div>
      </div>
      <div className="kv yearly-stats">
        {stats.map((s) => (
          <div key={s.testId} data-testid={s.testId} title={"title" in s ? s.title : undefined}>
            <small>{s.label}</small>
            <b>{s.value}</b>
            <small style={"warn" in s && s.warn ? { color: "#976500" } : undefined}>{"warn" in s && s.warn ? "⚠ " : ""}{s.sub}</small>
          </div>
        ))}
      </div>
      <YearTable rows={shown} isCurrent={unrealRow.isCurrent} />
      <small className="chart-caption muted">
        Realized P/L is counted in the year of the sell or write-off. Past year-end values need raw daily closes and FX around 31 Dec; without them the figure stays “—”. Dashboard method, not the tax basis.
      </small>
    </section>
  );
}
