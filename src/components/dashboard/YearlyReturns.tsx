"use client";

import { useState } from "react";
import type { DashboardView } from "@/lib/services/dashboard-data";
import type { YearRow } from "@/lib/finance/yearly";
import { arrow, fmtShortDate, gainClass, nok, num, qty } from "@/lib/format";

type Selection = number | "All";

function Signed({ v }: { v: string | null }) {
  if (v === null) return <span className="muted">—</span>;
  return <span className={gainClass(v)}>{arrow(v)}{nok(v, { signed: true })}</span>;
}

function unrealizedNote(y: YearRow): string {
  const at = y.isCurrent ? "now" : `at ${fmtShortDate(y.asOf)} ${y.year}`;
  if (!y.missing.length) return `Value − open cost ${at}`;
  if (y.isCurrent) return `No current price for ${y.missing.join(", ")}`;
  return `No close/FX ${at} for ${y.missing.join(", ")}`;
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
  const shown = rows.filter((r) => r.sells > 0 || num(r.quantity) !== 0);

  const stats = [
    {
      label: year ? `Realized P/L ${year.year}` : "Realized P/L · all years",
      value: <Signed v={realized} />,
      sub: `${sells} sell${sells === 1 ? "" : "s"} · weighted-average cost`,
      testId: "yearly-realized",
    },
    {
      label: unrealRow.isCurrent ? "Unrealized P/L now" : `Unrealized P/L at year-end ${unrealRow.year}`,
      value: <Signed v={unrealRow.unrealizedNok} />,
      sub: unrealRow.partialUnrealizedNok !== null ? `${unrealizedNote(unrealRow)} · priced only: ${nok(unrealRow.partialUnrealizedNok, { signed: true })}` : unrealizedNote(unrealRow),
      warn: unrealRow.missing.length > 0,
      testId: "yearly-unrealized",
    },
    year
      ? {
          label: `Change in unrealized during ${year.year}`,
          value: <Signed v={year.unrealizedChangeNok} />,
          sub: year.unrealizedChangeNok === null ? "Needs valuations at both year-ends" : `vs. end of ${year.year - 1}`,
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
          <div key={s.testId} data-testid={s.testId}>
            <small>{s.label}</small>
            <b>{s.value}</b>
            <small style={"warn" in s && s.warn ? { color: "#976500" } : undefined}>{"warn" in s && s.warn ? "⚠ " : ""}{s.sub}</small>
          </div>
        ))}
      </div>
      <div className="table-wrap" style={{ marginTop: 14 }}>
        <table className="data" data-testid="yearly-table">
          <thead>
            <tr>
              <th scope="col">Company</th>
              <th scope="col" className="num">Sells</th>
              <th scope="col" className="num">Realized P/L</th>
              <th scope="col" className="num">{unrealRow.isCurrent ? "Shares now" : "Shares at year-end"}</th>
              <th scope="col" className="num">Open cost</th>
              <th scope="col" className="num">{unrealRow.isCurrent ? "Unrealized now" : "Unrealized at year-end"}</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.instrumentId}>
                <td><span className="symbol">{r.ticker}</span><br /><small>{r.name}</small></td>
                <td className="num">{r.sells || "—"}</td>
                <td className="num">{r.sells ? <Signed v={r.realizedNok} /> : <span className="muted">—</span>}</td>
                <td className="num">{num(r.quantity) ? qty(r.quantity) : "—"}</td>
                <td className="num">{num(r.quantity) ? nok(r.costNok) : "—"}</td>
                <td className="num">{num(r.quantity) ? <Signed v={r.unrealizedNok} /> : <span className="muted">—</span>}</td>
              </tr>
            ))}
            {shown.length === 0 && (
              <tr><td colSpan={6} className="muted">No sells and no open positions in this period.</td></tr>
            )}
          </tbody>
        </table>
      </div>
      <small className="chart-caption muted">
        Realized P/L is counted in the year of the sell. Past year-end values need raw daily closes and FX around 31 Dec; without them the figure stays “—”. Dashboard method, not the tax basis.
      </small>
    </section>
  );
}
