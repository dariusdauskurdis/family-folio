import path from "node:path";
import { restoreBackup, verifyBackup } from "../src/lib/backup";
import { resolveDbPath } from "../src/lib/db/client";
import { parseArgs } from "./_args";

const { flags, values, positional } = parseArgs();
const dir = positional[0];
if (!dir) {
  console.error("Usage: npm run restore -- <backup-dir> --confirm\nStop the FamilyFolio server first.");
  process.exit(2);
}
const target = resolveDbPath();
const check = verifyBackup(dir);
if (!check.ok) {
  console.error(`Backup is invalid:\n  - ${check.errors.join("\n  - ")}`);
  process.exit(1);
}
console.log(`Backup ${dir} (created ${check.manifest!.createdAt}) is valid.`);
console.log(`This will REPLACE ${target}. The current database is backed up first.`);
if (!flags.has("confirm")) {
  console.log("Re-run with --confirm to restore. Stop the web server first.");
  process.exit(1);
}
const { safetyBackup } = await restoreBackup(dir, target, values.dir ?? path.join("data", "backups"), { confirm: true });
console.log(`Restored. Previous database saved to: ${safetyBackup ?? "(none existed)"}`);
