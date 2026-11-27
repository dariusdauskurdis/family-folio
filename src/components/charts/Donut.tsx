import type { AllocationSlice } from "@/lib/finance/valuation";
import { pct } from "@/lib/format";

/**
 * Rounded allocation donut (pure SVG, usable in server-rendered reports).
 * Zero-value segments are never drawn; slices come from known market values only.
 */
export function Donut({ slices, centerValue, centerLabel = "Companies", size = 185 }: { slices: AllocationSlice[]; centerValue: number; centerLabel?: string; size?: number }) {
  const r = 48;
  const C = 2 * Math.PI * r;
  const lengths = slices.map((s) => (Number(s.pct) / 100) * C);
  const offsets = lengths.map((_, i) => lengths.slice(0, i).reduce((a, b) => a + b, 0));
  const arcs = slices.map((s, i) => {
    const len = lengths[i]!;
    const offset = offsets[i]!;
    const gap = slices.length > 1 ? Math.min(7, len * 0.2) : 0;
    const el = (
      <circle
        key={s.instrumentId}
        className="donut-segment"
        cx="65"
        cy="65"
        r={r}
        fill="none"
        stroke={s.color}
        strokeWidth="13"
        strokeLinecap={gap ? "round" : "butt"}
        strokeDasharray={`${Math.max(0.01, len - gap)} ${C}`}
        strokeDashoffset={-offset - gap / 2}
        transform="rotate(-90 65 65)"
      >
        <title>{`${s.ticker} · ${s.name}: ${pct(s.pct, { digits: 1 })}`}</title>
      </circle>
    );
    return el;
  });
  return (
    <svg viewBox="0 0 130 130" width={size} height={size} role="img" aria-label={`Allocation of ${centerValue} active companies`}>
      <circle cx="65" cy="65" r={r} fill="none" stroke="#edf0f5" strokeWidth="13" />
      {arcs}
      <text x="65" y="62" textAnchor="middle" fontSize="19" fontWeight="700" fill="#17243a">{centerValue}</text>
      <text x="65" y="77" textAnchor="middle" fontSize="10" fill="#748198">{centerLabel}</text>
    </svg>
  );
}

export function AllocationLegend({ slices }: { slices: AllocationSlice[] }) {
  return (
    <ul className="legend" aria-label="Allocation by company">
      {slices.map((s) => (
        <li className="legend-row" key={s.instrumentId} title={s.name}>
          <span className="dot" style={{ background: s.color }} aria-hidden="true" />
          {s.ticker}
          <b>{pct(s.pct, { digits: 1 })}</b>
        </li>
      ))}
    </ul>
  );
}
