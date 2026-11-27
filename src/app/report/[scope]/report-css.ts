/** Print/PDF layout (separate from the screen dashboard). Static string, no user input. */
export const reportCss = `
@page { size: A4; margin: 14mm 12mm 16mm; }
html, body { background: #fff !important; }
.report { max-width: 186mm; margin: 0 auto; padding: 8mm 0; color: #17243a; font-size: 10.5px; line-height: 1.45; }
@media print { .report { padding: 0; max-width: none; } }
.report * { print-color-adjust: exact; -webkit-print-color-adjust: exact; }
.report h1 { font-size: 19px; letter-spacing: -.5px; }
.report h2 { font-size: 13px; margin-bottom: 8px; }
.report h3 { font-size: 11px; margin: 0 0 3px; }
.report small, .report .muted { color: #65738a; }
.report a { color: #1f5a8f; text-decoration: underline; }
.r-sources a { word-break: break-all; }
.r-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; border-bottom: 2px solid #173d66; padding-bottom: 10px; margin-bottom: 12px; }
.r-brand { display: flex; align-items: center; gap: 8px; }
.r-brand small { display: block; font-size: 8px; }
.r-brand .logo { width: 28px; height: 28px; border-radius: 8px; margin: 0; }
.r-title { text-align: right; }
.r-title p { color: #65738a; margin-top: 4px; }
.r-metrics { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-bottom: 10px; }
.r-metrics > div { border: 1px solid #e3e8f0; border-radius: 10px; padding: 8px 10px; break-inside: avoid; }
.r-metrics b { display: block; font-size: 16px; margin: 3px 0; }
.r-metrics span { display: block; font-size: 9px; color: #65738a; }
.r-card { border: 1px solid #e3e8f0; border-radius: 10px; padding: 10px 12px; margin-bottom: 10px; }
.r-row { display: grid; grid-template-columns: 1.65fr 1fr; gap: 10px; break-inside: avoid; }
.r-row.r-even { grid-template-columns: 1fr 1fr; }
.r-row > .r-card { margin-bottom: 10px; }
.r-chart, .r-alloc, .r-brief, .r-metrics { break-inside: avoid; }
.r-alloc .donut-layout { margin-top: 6px; gap: 10px; }
.r-alloc .donut-layout svg { width: 120px; height: 120px; }
.r-alloc .legend-row { margin: 4px 0; font-size: 10px; }
.r-table { width: 100%; border-collapse: collapse; }
.r-table thead { display: table-header-group; }
.r-table tr { break-inside: avoid; }
.r-table th { text-align: left; font-weight: 500; color: #65738a; font-size: 9.5px; border-bottom: 1px solid #dfe5ee; padding: 5px 6px; }
.r-table td { border-bottom: 1px solid #edf0f5; padding: 5px 6px; vertical-align: top; }
.r-table .num { text-align: right; }
.r-table tr.total td { font-weight: 700; border-top: 1px solid #dfe5ee; }
.r-cols { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; }
.r-cols p, .r-item p { color: #4d5b72; margin-top: 3px; }
.r-details { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px 14px; margin-top: 10px; border-top: 1px solid #edf0f5; padding-top: 8px; }
.r-details ul, .r-limits ul { margin: 0; padding-left: 14px; color: #4d5b72; }
.r-meta { color: #65738a; font-size: 9px; margin-top: 8px; }
.r-note { background: #fff6df; color: #805b19; padding: 5px 8px; border-radius: 6px; margin-top: 6px; font-size: 9.5px; }
.r-item { padding: 6px 0; border-bottom: 1px solid #edf0f5; break-inside: avoid; }
.r-item:last-child { border: 0; }
.r-break { break-before: page; }
.r-sources { padding-left: 16px; margin: 0; font-size: 9px; }
.r-sources li { margin: 2px 0; }
.report .green { color: #07835e; } .report .red { color: #c54a50; }
`;
