import fs from "node:fs";
import path from "node:path";
import { openDatabase, resolveDbPath } from "../src/lib/db/client";
import { exportResearchContext } from "../src/lib/research/context";
import { parseArgs } from "./_args";

const { flags, values } = parseArgs();
const db = openDatabase(resolveDbPath());
const ctx = exportResearchContext(db, { includeAmounts: flags.has("include-amounts") });
const out = values.out ?? path.join("data", "research-staging", "context.json");
fs.mkdirSync(path.dirname(out), { recursive: true, mode: 0o700 });
fs.writeFileSync(out, JSON.stringify(ctx, null, 2), { mode: 0o600 });
db.$client.close();
console.log(`Research context written to ${out}`);
console.log(`Active instruments: ${ctx.instruments.map((i) => `${i.ticker}@${i.mic}`).join(", ") || "none"}`);
console.log(`FX currencies needed: ${ctx.fx.map((f) => f.currency).join(", ") || "none"}`);
console.log(`Fingerprints: darius=${ctx.portfolios.darius.transactionFingerprint.slice(0, 19)}… rona=${ctx.portfolios.rona.transactionFingerprint.slice(0, 19)}… family=${ctx.portfolios.family.transactionFingerprint.slice(0, 19)}…`);
if (!flags.has("include-amounts")) console.log("Absolute NOK amounts omitted (use --include-amounts to include them).");
