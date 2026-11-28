/**
 * Deletes ONE transaction the owner has asked to remove (e.g. a corporate action recorded wrongly).
 *
 *   npm run tx:delete -- --id=<transaction id> --profile=darius --dry-run   # show it, check the ledger, write nothing
 *   npm run tx:delete -- --id=<transaction id> --profile=darius
 *
 * Goes through deleteTransaction(): the remaining ledger must stay valid, the row must belong to the
 * given profile, and the full previous row is kept in transaction_audit. Make a backup first
 * (npm run backup). If the row came from data/seed/*.json, also remove it there, or the next
 * seed:household run will add it again.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { openDatabase, resolveDbPath } from "../src/lib/db/client";
import { instruments, transactions } from "../src/lib/db/schema";
import { deleteTransaction, MutationError } from "../src/lib/services/transactions";
import { profileIdSchema } from "../src/lib/validation";
import { parseArgs } from "./_args";

const { flags, values } = parseArgs();
const id = values.id;
const profile = profileIdSchema.safeParse(values.profile);
if (!id || !profile.success) {
  console.error("Usage: npm run tx:delete -- --id=<transaction id> --profile=darius|rona [--dry-run]");
  process.exit(1);
}

let target = resolveDbPath();
let tmpDir: string | null = null;
if (flags.has("dry-run")) {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "familyfolio-delete-"));
  const copy = path.join(tmpDir, "dry.sqlite");
  const src = openDatabase(target, { readonly: true });
  src.$client.prepare(`VACUUM INTO ?`).run(copy);
  src.$client.close();
  target = copy;
}

const db = openDatabase(target);
let code = 0;
try {
  const row = db.select().from(transactions).where(eq(transactions.id, id)).get();
  if (!row) throw new MutationError(["Transaction not found."], 404, "NOT_FOUND");
  const inst = db.select().from(instruments).where(eq(instruments.id, row.instrumentId)).get();
  console.log(`${flags.has("dry-run") ? "DRY RUN — would delete" : "Deleting"}: ${row.executedAt} ${row.type} ${row.quantity} ${inst?.ticker ?? row.instrumentId} @ ${row.price} ${row.currency}`);
  if (row.notes) console.log(`  notes: ${row.notes}`);
  deleteTransaction(db, id, profile.data);
  console.log(flags.has("dry-run") ? "OK: the remaining ledger is valid. Nothing was written." : "Deleted. The previous row is kept in transaction_audit. Reload the dashboard.");
} catch (e) {
  console.error(`✗ ${e instanceof Error ? e.message : String(e)}`);
  code = 1;
} finally {
  db.$client.close();
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
}
process.exit(code);
