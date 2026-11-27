import fs from "node:fs";
import { openDatabase, resolveDbPath } from "../src/lib/db/client";
import { importBundle } from "../src/lib/research/importer";
import { parseArgs } from "./_args";

const { flags, positional } = parseArgs();
const file = positional[0];
if (!file) {
  console.error("Usage: npm run research:import -- <bundle.json> [--dry-run] [--allow-register]\n       npm run research:validate -- <bundle.json>");
  process.exit(2);
}
let raw: unknown;
try {
  raw = JSON.parse(fs.readFileSync(file, "utf8"));
} catch (e) {
  console.error(`Cannot read ${file}: ${(e as Error).message}`);
  process.exit(2);
}
const dryRun = flags.has("dry-run");
const db = openDatabase(resolveDbPath());
const report = importBundle(db, raw, { dryRun, allowRegister: flags.has("allow-register") });
db.$client.close();

console.log(`${dryRun ? "Validation (dry run)" : "Import"} of ${file}: ${report.ok ? (report.alreadyImported ? "ALREADY IMPORTED" : "OK") : "REJECTED"}`);
for (const [k, c] of Object.entries(report.counts)) console.log(`  ${k}: ${c.inserted} ${dryRun ? "would be written" : "written"}${c.skipped ? `, ${c.skipped} skipped (duplicate or older)` : ""}`);
if (report.warnings.length) {
  console.log("Warnings:");
  for (const w of report.warnings) console.log(`  - ${w}`);
}
if (report.errors.length) {
  console.log("Errors (database unchanged):");
  for (const e of report.errors) console.log(`  - ${e}`);
}
process.exit(report.ok ? 0 : 1);
