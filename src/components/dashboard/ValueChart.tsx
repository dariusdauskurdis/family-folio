"use client";

import { useMemo, useState } from "react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { DashboardView } from "@/lib/services/dashboard-data";
import { chartSeries, type HistoryPoint } from "@/lib/finance/history";
import { fmtDate, fmtMonthYear, fmtShortDate, nok } from "@/lib/format";

const RANGES = [
  { id: "1W", days: 7 },
  { id: "1M", days: 31 },
  { id: "3M", days: 92 },
  { id: "1Y", days: 366 },
] as const;
type RangeId = (typeof RANGES)[number]["id"];

function compact(v: number) {
  const a = Math.abs(v);
  if (a >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (a >= 1e5) return `${Math.round(v / 1e3)}k`;
  if (a >= 1e3) return `${(v / 1e3).toFixed(1).replace(/\.0$/, "")}k`;
  return String(Math.round(v));
}

function inRange(points: HistoryPoint[], id: RangeId, today: string): HistoryPoint[] {
  const days = RANGES.find((r) => r.id === id)!.days;
  const from = new Date(Date.parse(`${today}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
  return points.filter((p) => p.date >= from);
}

export function ValueChart({ view }: { view: DashboardView }) {
  const points = view.history.points;
  const today = view.generatedAt.slice(0, 10);
  // Open on the shortest range (from 1M) with at least two complete points, not an empty chart.
  const [range, setRange] = useState<RangeId>(() => {
    const preferred = RANGES.slice(1).find((r) => inRange(points, r.id, today).filter((p) => p.valueNok !== null).length >= 2);
    return preferred?.id ?? "1Y";
  });
  const visible = useMemo(() => inRange(points, range, today), [points, range, today]);
  // Only days on which every holding has a close and FX rate are plotted: a sum that leaves out
  // unpriced holdings would show a value the portfolio never had.
  const lastComplete = points.filter((p) => p.valueNok !== null).at(-1)?.date ?? null;
  const { points: valued, carried } = chartSeries(visible, today, Infinity);
  const latest = valued.at(-1)?.valueNok ?? null;

  let body: React.ReactNode;
  if (!view.hasTransactions) {
    body = (
      <div className="empty chart-box">
        <div>
          <strong>No transactions yet</strong>
          <p>No transactions imported yet.</p>
        </div>
      </div>
    );
  } else if (points.length === 0) {
    body = (
      <div className="empty chart-box">
        <div>
          <strong>No price history imported</strong>
          <p>Import daily closes and FX rates with a research update (see <code>instructions/update-prices.md</code>).</p>
        </div>
      </div>
    );
  } else if (valued.length === 0) {
    body = (
      <div className="empty chart-box">
        <div>
          <strong>No fully priced days in this range</strong>
          <p>
            {lastComplete ? `Latest day with a price for every holding: ${fmtDate(lastComplete)}. ` : ""}
            Import daily closes with a research update (see instructions/update-prices.md).
          </p>
        </div>
      </div>
    );
  } else {
    body = (
      <div className="chart-box" role="img" aria-label={`Portfolio market value chart, ${range}, from ${fmtDate(visible[0]!.date)} to ${fmtDate(visible.at(-1)!.date)}. Latest value ${nok(latest)}.`}>
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={valued} margin={{ top: 10, right: 8, bottom: 0, left: 0 }}>
            <defs>
              <linearGradient id="ffValue" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#4d86b9" stopOpacity={0.22} />
                <stop offset="100%" stopColor="#4d86b9" stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} stroke="#e7ecf3" strokeDasharray="4 4" />
            <XAxis dataKey="date" tickFormatter={range === "1Y" ? fmtMonthYear : fmtShortDate} tick={{ fontSize: 11, fill: "#8794a7" }} axisLine={false} tickLine={false} minTickGap={40} />
            <YAxis tickFormatter={compact} tick={{ fontSize: 11, fill: "#8794a7" }} axisLine={false} tickLine={false} width={48} domain={["auto", "auto"]} />
            <Tooltip
              formatter={(v) => [nok(v as number), "Market value"]}
              labelFormatter={(l) => fmtDate(String(l))}
              contentStyle={{ borderRadius: 8, border: "1px solid #e3e8f0", fontSize: 12 }}
            />
            <Area type="linear" dataKey="valueNok" stroke="#306b9f" strokeWidth={2.4} fill="url(#ffValue)" isAnimationActive={false} dot={valued.length < 3} />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    );
  }

  return (
    <div className="card" data-testid="value-chart">
      <div className="heading">
        <h2>Securities value</h2>
        <div className="ranges" role="group" aria-label="Chart range">
          {RANGES.map((r) => (
            <button key={r.id} type="button" className={r.id === range ? "active" : ""} aria-pressed={r.id === range} onClick={() => setRange(r.id)}>
              {r.id}
            </button>
          ))}
        </div>
      </div>
      {body}
      <small className="chart-caption">
        Market value of the shares (cash not included) on days with a price for every holding · NOK · buys and sells change it (not investment return)
        {carried.length ? ` · ${carried.join(", ")} (under 0.5 % of value) at last known price` : ""}
      </small>
    </div>
  );
}
