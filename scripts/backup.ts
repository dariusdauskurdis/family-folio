import path from "node:path";
import { createBackup, verifyBackup } from "../src/lib/backup";
import { resolveDbPath } from "../src/lib/db/client";
import { parseArgs } from "./_args";

const { flags, values, positional } = parseArgs();
const root = values.dir ?? path.join("data", "backups");
if (flags.has("verify")) {
  const dir = positional[0];
  if (!dir) {
    console.error("Usage: npm run backup:verify -- <backup-dir>");
    process.exit(2);
  }
  const r = verifyBackup(dir);
  console.log(r.ok ? `Backup OK: ${dir}` : `Backup INVALID: ${dir}\n  - ${r.errors.join("\n  - ")}`);
  process.exit(r.ok ? 0 : 1);
}
const { dir, manifest } = await createBackup(resolveDbPath(), root, { json: flags.has("json"), label: values.label });
console.log(`Backup created and verified: ${dir}`);
console.log(`  SQLite ${manifest.sqlite.bytes} bytes sha256 ${manifest.sqlite.sha256.slice(0, 16)}…${manifest.json ? ` · JSON export ${manifest.json.bytes} bytes` : ""}`);
console.log(`  Rows: ${Object.entries(manifest.rowCounts).filter(([t]) => !t.startsWith("__")).map(([t, c]) => `${t}=${c}`).join(", ")}`);
console.log("Store backups on encrypted storage. Never commit them.");
