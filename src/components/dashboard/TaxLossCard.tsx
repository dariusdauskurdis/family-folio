"use client";

import { useMemo } from "react";
import type { TaxLossRow, TaxLossSummary } from "@/lib/finance/tax";
import { gainClass, nok, pct } from "@/lib/format";
import type { Scope } from "@/lib/validation";
import { n, type SortColumn, useSort } from "./useSort";

const OWNER: Record<string, string> = { darius: "Darius", rona: "Rona" };
const accountLabel = (r: TaxLossRow, showOwner: boolean) => (showOwner ? `${OWNER[r.profileId] ?? r.profileId} · ${r.accountName}` : r.accountName);

function columns(showOwner: boolean, ratePct: string | null): SortColumn<TaxLossRow>[] {
  return [
    { key: "company", label: "Company", value: (r) => r.ticker },
    { key: "account", label: showOwner ? "Owner · account" : "Account", value: (r) => accountLabel(r, showOwner) },
    { key: "cost", label: "Cost (NOK)", value: (r) => n(r.costNok), title: "What the shares in this account cost, incl. fees" },
    { key: "value", label: "Value now (NOK)", value: (r) => n(r.valueNok), title: "Shares × latest price × latest exchange rate, before fees" },
    { key: "loss", label: "Loss (NOK)", value: (r) => n(r.lossNok), title: "Cost − value now. First click: largest loss first" },
    { key: "tax", label: `Tax value${ratePct ? ` (${ratePct})` : ""}`, value: (r) => n(r.taxValueNok), title: ratePct ? `Loss × ${ratePct}` : undefined },
  ];
}

/**
 * Holdings in ordinary accounts that are below cost, and what the loss would be worth as a tax
 * deduction if realized this year. Informational: the app never places or suggests automated trades.
 */
export function TaxLossCard({ taxLoss, scope }: { taxLoss: TaxLossSummary; scope: Scope }) {
  const { rate, year } = taxLoss;
  const ratePct = rate ? pct(Number(rate) * 100, { digits: 2 }) : null;
  const showOwner = scope === "family";
  const cols = useMemo(() => columns(showOwner, ratePct), [showOwner, ratePct]);
  const { sorted: rows, header } = useSort(taxLoss.rows, cols);
  if (rows.length === 0) return null;

  return (
    <section className="card holdings tax-loss" data-testid="tax-loss">
      <div className="heading">
        <h2>
          Tax-loss overview {year} <small>· {rows.length}</small>
        </h2>
      </div>
      <p className="muted tax-loss-intro">
        Holdings in ordinary accounts that are worth less than they cost. A loss realized by selling counts as a deduction in your {year} tax return
        {ratePct ? <> and reduces tax by <strong>{ratePct}</strong> of the loss</> : <> (the {year} rate is not known yet)</>}.
      </p>
      <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>{cols.map(header)}</tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.accountId}:${r.instrumentId}`} data-testid={`tax-loss-row-${r.ticker}`}>
                  <td>
                    <span className="symbol">{r.ticker}</span>
                    <br />
                    <small>{r.name} · {r.mic}</small>
                  </td>
                  <td>{accountLabel(r, showOwner)}</td>
                  <td>{nok(r.costNok)}</td>
                  <td>
                    {nok(r.valueNok)}
                    {r.stalePrice && <small style={{ color: "#976500" }} title="The latest price is old; refresh prices first"> ⚠</small>}
                  </td>
                  <td className={gainClass(-1)}>{nok(`-${r.lossNok}`)}</td>
                  <td className={r.taxValueNok ? gainClass(1) : "muted"}>{r.taxValueNok ? nok(r.taxValueNok, { signed: true }) : "—"}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row" colSpan={4}>Total</th>
                <td className={gainClass(-1)}>{nok(`-${taxLoss.totalLossNok}`)}</td>
                <td className={taxLoss.totalTaxValueNok ? gainClass(1) : "muted"}>{taxLoss.totalTaxValueNok ? nok(taxLoss.totalTaxValueNok, { signed: true }) : "—"}</td>
              </tr>
            </tfoot>
          </table>
      </div>
      <ul className="muted tax-loss-notes">
        <li>Estimate at the latest stored prices and exchange rates, before brokerage fees. The actual loss is fixed by the sale price.</li>
        <li>Only sales with a trade date in {year} (by 31 December) count for the {year} tax return.</li>
        {taxLoss.askExcluded && <li>Holdings in an ASK (aksjesparekonto) are left out: losses inside an ASK are not deductible when you sell.</li>}
        {taxLoss.unpricedTickers.length > 0 && <li>Not included because there is no usable price or exchange rate: {taxLoss.unpricedTickers.join(", ")}.</li>}
        <li>For information only, not tax advice. Check the figures in your tax return with Skatteetaten or your bank.</li>
      </ul>
    </section>
  );
}
