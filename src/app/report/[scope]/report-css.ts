/** Print/PDF layout (separate from the screen dashboard). Static string, no user input. */
export const reportCss = `
@page { size: A4; margin: 14mm 13mm 16mm; }
html, body { background: #fff !important; }
.report { max-width: 184mm; margin: 0 auto; padding: 8mm 0; color: #17243a; font-size: 10px; line-height: 1.45; font-variant-numeric: tabular-nums; }
@media print { .report { padding: 0; max-width: none; } }
.report * { print-color-adjust: exact; -webkit-print-color-adjust: exact; }
.report h1 { font-size: 20px; letter-spacing: -.4px; margin: 2px 0 4px; }
.report h2 { font-size: 12.5px; margin: 0 0 8px; }
.report h2 small { font-size: 9.5px; font-weight: 400; color: #8794a7; margin-left: 6px; }
.report h3 { font-size: 10.5px; margin: 0 0 3px; }
.report small, .report .muted { color: #65738a; }
.report a { color: #1f5a8f; text-decoration: underline; }
.report .green { color: #07835e; } .report .red { color: #c54a50; }

/* Header */
.r-head { border-bottom: 2px solid #173d66; padding-bottom: 8px; margin-bottom: 12px; }
.r-brand { font-size: 9px; color: #65738a; letter-spacing: .2px; }
.r-brand b { color: #173d66; font-size: 10px; }
.r-meta-line { display: flex; flex-wrap: wrap; gap: 4px 14px; color: #65738a; font-size: 9px; margin: 0; }

/* Boxed blocks never split across pages */
.r-card { border: 1px solid #e3e8f0; border-radius: 8px; padding: 10px 12px; margin-bottom: 10px; }
.r-keep, .r-metrics, .r-row { break-inside: avoid; page-break-inside: avoid; }
.r-row { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.r-row > .r-card { margin-bottom: 10px; }
.r-caption { color: #65738a; font-size: 8.5px; margin: 6px 0 0; }
.r-note { background: #fff6df; color: #805b19; padding: 5px 8px; border-radius: 6px; margin: 0 0 6px; font-size: 9px; }

/* Metrics */
.r-metrics { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-bottom: 10px; }
.r-metrics > div { border: 1px solid #e3e8f0; border-radius: 8px; padding: 8px 10px; }
.r-metrics small { font-size: 8.5px; }
.r-metrics b { display: block; font-size: 15px; margin: 2px 0; }
.r-metrics span { display: block; font-size: 8.5px; color: #65738a; }

/* Allocation: donut left, legend in columns */
.r-alloc-list { list-style: none; margin: 0; padding: 0; columns: 2; column-gap: 28px; }
.r-alloc-list li { display: flex; align-items: center; gap: 8px; margin: 0 0 5px; font-size: 9.5px; break-inside: avoid; }
.r-alloc-ticker { width: 44px; flex-shrink: 0; }
.r-alloc-bar { flex: 1; height: 5px; background: #edf1f6; border-radius: 3px; overflow: hidden; }
.r-alloc-bar span { display: block; height: 100%; background: #4d86b9; border-radius: 3px; }
.r-alloc-pct { width: 52px; text-align: right; flex-shrink: 0; }
.r-alloc-nok { width: 70px; text-align: right; flex-shrink: 0; }
.r-alloc-body { display: flex; align-items: center; gap: 18px; }
.r-alloc-body svg { width: 120px; height: 120px; flex-shrink: 0; }
.r-alloc .legend { flex: 1; list-style: none; margin: 0; padding: 0; columns: 3; column-gap: 18px; }
.r-alloc .legend-row { display: flex; align-items: center; gap: 6px; margin: 0 0 4px; font-size: 9.5px; break-inside: avoid; }
.r-alloc .legend-row b { margin-left: auto; }
.r-alloc .dot { width: 7px; height: 7px; border-radius: 50%; display: inline-block; flex-shrink: 0; }

/* Briefing */
.r-cols { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; }
.r-cols p, .r-item p { color: #4d5b72; margin: 3px 0 0; }
.r-details { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px 14px; margin-top: 10px; border-top: 1px solid #edf0f5; padding-top: 8px; }
.r-details ul, .r-notes ul { margin: 0; padding-left: 14px; color: #4d5b72; }
.r-item { padding: 6px 0; border-bottom: 1px solid #edf0f5; }
.r-item:last-child { border: 0; padding-bottom: 0; }

/* Long sections: no outer box, so nothing is cut at page breaks */
.r-section { margin: 14px 0 0; }
.r-section > h2 { border-bottom: 2px solid #173d66; padding-bottom: 5px; margin-bottom: 0; }
.r-break { break-before: page; page-break-before: always; margin-top: 0; }

/* Tables */
.r-table { width: 100%; border-collapse: collapse; }
.r-table thead { display: table-header-group; }
.r-table tr { break-inside: avoid; page-break-inside: avoid; }
.r-table th { text-align: left; font-weight: 600; color: #65738a; font-size: 8.5px; text-transform: uppercase; letter-spacing: .3px; border-bottom: 1px solid #cfd8e3; padding: 6px; background: #fff; }
.r-table td { padding: 5px 6px; vertical-align: top; border-bottom: 1px solid #edf0f5; }
.r-table tbody tr:nth-child(even) td { background: #f7f9fc; }
.r-table .num { text-align: right; white-space: nowrap; }
.r-table .r-sub { display: block; font-size: 8.5px; color: #8794a7; font-weight: 400; }
.r-table tr.total td { font-weight: 700; background: #eef3f9 !important; border-top: 1.5px solid #173d66; border-bottom: 0; }
.r-compact td { padding: 3.5px 6px; }
.r-table tr.r-year td { background: #fff !important; font-weight: 700; color: #173d66; padding: 9px 6px 3px; border-bottom: 1px solid #cfd8e3; break-after: avoid; page-break-after: avoid; }
.r-buy { color: #07835e; font-weight: 600; }
.r-sell { color: #c54a50; font-weight: 600; }

/* End notes */
.r-notes { break-inside: avoid; }
.r-notes ul, .r-sources { margin-top: 6px; font-size: 9px; }
.r-sources { padding-left: 16px; color: #4d5b72; }
.r-sources li { margin: 2px 0; }
.r-sources a { word-break: break-all; }
`;
