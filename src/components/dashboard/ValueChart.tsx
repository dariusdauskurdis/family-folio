"use client";

import { useMemo, useState } from "react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { DashboardView } from "@/lib/services/dashboard-data";
import { fmtDate, fmtShortDate, nok } from "@/lib/format";

const RANGES = [
  { id: "1W", days: 7 },
  { id: "1M", days: 31 },
  { id: "3M", days: 92 },
  { id: "1Y", days: 366 },
  { id: "ALL", days: Infinity },
] as const;
type RangeId = (typeof RANGES)[number]["id"];

function compact(v: number) {
  const a = Math.abs(v);
  if (a >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (a >= 1e5) return `${Math.round(v / 1e3)}k`;
  if (a >= 1e3) return `${(v / 1e3).toFixed(1).replace(/\.0$/, "")}k`;
  return String(Math.round(v));
}

export function ValueChart({ view }: { view: DashboardView }) {
  const [range, setRange] = useState<RangeId>("1M");
  const points = view.history.points;
  const visible = useMemo(() => {
    if (!points.length) return [];
    const days = RANGES.find((r) => r.id === range)!.days;
    if (!Number.isFinite(days)) return points;
    const from = new Date(Date.parse(`${view.generatedAt.slice(0, 10)}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
    return points.filter((p) => p.date >= from);
  }, [points, range, view.generatedAt]);
  const gaps = visible.filter((p) => p.valueNok === null);
  const valued = visible.filter((p) => p.valueNok !== null);
  const partial = visible.filter((p) => p.partialNok !== null);
  const missingTickers = [...new Set(gaps.flatMap((g) => g.missing))];
  const latest = valued.at(-1)?.valueNok ?? partial.at(-1)?.partialNok ?? null;

  let body: React.ReactNode;
  if (!view.hasTransactions) {
    body = (
      <div className="empty chart-box">
        <div>
          <strong>No transactions yet</strong>
          <p>{view.scope === "family" ? "Add transactions from Darius’s or Rona’s portfolio." : "Add a transaction to start tracking value."}</p>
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
  } else if (valued.length === 0 && partial.length === 0) {
    body = (
      <div className="empty chart-box">
        <div>
          <strong>No complete observations in this range</strong>
          <p>{gaps.length ? `Missing closes or FX for ${missingTickers.join(", ")}.` : "Choose a longer range."}</p>
        </div>
      </div>
    );
  } else {
    body = (
      <div className="chart-box" role="img" aria-label={`Portfolio market value chart, ${range}, from ${fmtDate(visible[0]!.date)} to ${fmtDate(visible.at(-1)!.date)}. Latest ${valued.length ? "value" : "partial value"} ${nok(latest)}.${partial.length ? ` Dashed series excludes ${missingTickers.join(", ")}.` : ""}`}>
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={visible} margin={{ top: 10, right: 8, bottom: 0, left: 0 }}>
            <defs>
              <linearGradient id="ffValue" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#4d86b9" stopOpacity={0.22} />
                <stop offset="100%" stopColor="#4d86b9" stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} stroke="#e7ecf3" strokeDasharray="4 4" />
            <XAxis dataKey="date" tickFormatter={fmtShortDate} tick={{ fontSize: 11, fill: "#8794a7" }} axisLine={false} tickLine={false} minTickGap={40} />
            <YAxis tickFormatter={compact} tick={{ fontSize: 11, fill: "#8794a7" }} axisLine={false} tickLine={false} width={48} domain={["auto", "auto"]} />
            <Tooltip
              formatter={(v, key) => [nok(v as number), key === "partialNok" ? `Partial — excludes ${missingTickers.join(", ")}` : "Market value"]}
              labelFormatter={(l) => fmtDate(String(l))}
              contentStyle={{ borderRadius: 8, border: "1px solid #e3e8f0", fontSize: 12 }}
            />
            <Area type="monotone" dataKey="valueNok" stroke="#306b9f" strokeWidth={2.4} fill="url(#ffValue)" connectNulls={false} isAnimationActive={false} dot={valued.length < 3} />
            {partial.length > 0 && (
              <Area type="monotone" dataKey="partialNok" stroke="#8794a7" strokeWidth={2} strokeDasharray="5 4" fill="none" connectNulls={false} isAnimationActive={false} dot={partial.length < 3} />
            )}
          </AreaChart>
        </ResponsiveContainer>
      </div>
    );
  }

  return (
    <div className="card" data-testid="value-chart">
      <div className="heading">
        <h2>Portfolio value</h2>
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
        Market value from daily closes · NOK · buys and sells change value (not investment return)
        {gaps.length > 0 && (
          <span style={{ color: "#976500" }}>
            {" "}· ⚠ {partial.length ? `Dashed line is partial: excludes ${missingTickers.join(", ")} (no price/FX data) on ${gaps.length} day${gaps.length > 1 ? "s" : ""}` : `${gaps.length} day${gaps.length > 1 ? "s" : ""} not shown: missing ${missingTickers.join(", ")} data`}
          </span>
        )}
      </small>
    </div>
  );
}
