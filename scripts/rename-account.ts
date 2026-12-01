/**
 * Renames an account (only when its owner asks):
 *   npm run account:rename -- --profile=darius --from="DNB" --to="Stocks account" [--dry-run]
 * Seed files find accounts by name: also change "account.name" (and any "toAccount") in data/seed/*.json,
 * or the next seed:household run creates a new account under the old name.
 */
import { openDatabase } from "../src/lib/db/client";
import { renameAccount } from "../src/lib/services/cash";
import { MutationError } from "../src/lib/services/transactions";
import { profileIdSchema } from "../src/lib/validation";
import { parseArgs } from "./_args";

const { flags, values } = parseArgs();
const profile = profileIdSchema.safeParse(values.profile);
if (!profile.success || !values.from || !values.to) {
  console.error('Usage: npm run account:rename -- --profile=darius --from="Old name" --to="New name" [--dry-run]');
  process.exit(1);
}
const db = openDatabase();
try {
  db.transaction((tx) => {
    const r = renameAccount(tx as unknown as typeof db, profile.data, values.from!, values.to!);
    console.log(`${flags.has("dry-run") ? "DRY RUN — would rename" : "Renamed"} "${values.from}" → "${r.name}" (${profile.data})`);
    if (flags.has("dry-run")) throw new Error("dry-run");
  });
} catch (e) {
  if (!(e instanceof Error && e.message === "dry-run")) {
    console.error(e instanceof MutationError ? e.messages.join("; ") : e);
    process.exitCode = 1;
  }
} finally {
  db.$client.close();
}
