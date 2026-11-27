import { fmtShortDate, nok } from "@/lib/format";

/**
 * Static SVG area chart for print/PDF. Null values create visible gaps (no interpolation).
 */
export function StaticLineChart({ points, width = 700, height = 220, formatValue = (v: number) => nok(v) }: { points: { date: string; value: number | null; partial?: boolean }[]; width?: number; height?: number; formatValue?: (v: number) => string }) {
  const vals = points.map((p) => p.value).filter((v): v is number => v !== null);
  if (vals.length === 0) return null;
  const padL = 70, padR = 12, padT = 12, padB = 26;
  let min = Math.min(...vals), max = Math.max(...vals);
  if (min === max) { min = min * 0.95; max = max * 1.05 || 1; }
  const span = max - min;
  const allNonNegative = min >= 0;
  min -= span * 0.05; max += span * 0.05;
  if (allNonNegative) min = Math.max(0, min); // market value is never negative
  const x = (i: number) => padL + (points.length === 1 ? (width - padL - padR) / 2 : (i / (points.length - 1)) * (width - padL - padR));
  const y = (v: number) => padT + (1 - (v - min) / (max - min)) * (height - padT - padB);
  type Seg = { pts: { x: number; y: number }[]; partial: boolean };
  const segments: Seg[] = [];
  let cur: Seg = { pts: [], partial: false };
  points.forEach((p, i) => {
    const partial = !!p.partial;
    if (p.value === null || partial !== cur.partial) { if (cur.pts.length) segments.push(cur); cur = { pts: [], partial }; }
    if (p.value !== null) cur.pts.push({ x: x(i), y: y(p.value) });
  });
  if (cur.pts.length) segments.push(cur);
  const ticks = [0, 1, 2, 3].map((k) => min + ((max - min) * k) / 3);
  const base = height - padB;
  return (
    <svg viewBox={`0 0 ${width} ${height}`} width="100%" role="img" aria-label={`Portfolio market value from ${points[0]!.date} to ${points.at(-1)!.date}`}>
      <defs>
        <linearGradient id="ffArea" x2="0" y2="1"><stop stopColor="#4d86b9" stopOpacity=".22" /><stop offset="1" stopColor="#4d86b9" stopOpacity="0" /></linearGradient>
      </defs>
      {ticks.map((t) => (
        <g key={t}>
          <path d={`M${padL} ${y(t)} H${width - padR}`} stroke="#e7ecf3" strokeDasharray="4 4" />
          <text x={padL - 6} y={y(t) + 4} textAnchor="end" fontSize="10" fill="#8794a7">{formatValue(t)}</text>
        </g>
      ))}
      {segments.map(({ pts: seg, partial }, i) => (
        <g key={i}>
          {seg.length > 1 && !partial && <polygon points={`${seg[0]!.x},${base} ${seg.map((p) => `${p.x},${p.y}`).join(" ")} ${seg.at(-1)!.x},${base}`} fill="url(#ffArea)" />}
          {seg.length > 1 ? <polyline points={seg.map((p) => `${p.x},${p.y}`).join(" ")} fill="none" stroke={partial ? "#8794a7" : "#306b9f"} strokeDasharray={partial ? "5 4" : undefined} strokeWidth="2.2" /> : <circle cx={seg[0]!.x} cy={seg[0]!.y} r="2.5" fill={partial ? "#8794a7" : "#306b9f"} />}
        </g>
      ))}
      <text x={padL} y={height - 8} fontSize="10" fill="#8794a7">{fmtShortDate(points[0]!.date)} {points[0]!.date.slice(0, 4)}</text>
      <text x={width - padR} y={height - 8} fontSize="10" fill="#8794a7" textAnchor="end">{fmtShortDate(points.at(-1)!.date)} {points.at(-1)!.date.slice(0, 4)}</text>
    </svg>
  );
}
