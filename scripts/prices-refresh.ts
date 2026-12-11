/**
 * Same as the dashboard's "Refresh prices" button: fetches current prices, missing daily closes and
 * NOK FX rates from public sources (Nasdaq, Nasdaq Nordic, Norges Bank) and imports them.
 *
 *   npm run prices:refresh               # fetch and import
 *   npm run prices:refresh -- --dry-run  # fetch and validate, write nothing
 */
import { openDatabase, resolveDbPath } from "../src/lib/db/client";
import { refreshMarketData } from "../src/lib/market-data/refresh";
import { parseArgs } from "./_args";

const { flags } = parseArgs();
const dryRun = flags.has("dry-run");
const db = openDatabase(resolveDbPath());
const r = await refreshMarketData(db, { dryRun });
db.$client.close();

console.log(`Price refresh${dryRun ? " (dry run)" : ""}: ${r.ok ? "OK" : "FAILED"}${r.runId ? ` — run ${r.runId}` : ""}`);
console.log(`  Checked: ${r.checked.join(", ") || "none"}`);
if (r.fxCurrencies.length) console.log(`  FX: ${r.fxCurrencies.join(", ")}`);
for (const [k, c] of Object.entries(r.counts)) console.log(`  ${k}: ${c.inserted} ${dryRun ? "would be written" : "written"}${c.skipped ? `, ${c.skipped} skipped` : ""}`);
if (r.warnings.length) {
  console.log("Warnings:");
  for (const w of r.warnings) console.log(`  - ${w}`);
}
if (r.errors.length) {
  console.log("Errors (database unchanged):");
  for (const e of r.errors) console.log(`  - ${e}`);
}
process.exit(r.ok ? 0 : 1);
