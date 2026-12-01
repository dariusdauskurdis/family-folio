import { createHash } from "node:crypto";
import type { LedgerTx } from "../finance/ledger";
import { compareTx } from "../finance/ledger";

/**
 * Snapshot hash of the economically relevant ledger fields for a scope. Personalized analyses
 * store this value; if the ledger changes the analysis is marked stale. Notes are excluded.
 */
export function transactionFingerprint(txs: readonly LedgerTx[]): string {
  const canonical = [...txs].sort(compareTx).map((t) => [t.id, t.accountId, t.instrumentId, t.type, t.executedAt, t.sequence, t.quantity, t.price, t.currency, t.feeAmount, t.feeCurrency, t.fxRate, t.settlementNok ?? null]);
  return `sha256:${createHash("sha256").update(JSON.stringify(canonical)).digest("hex")}`;
}
