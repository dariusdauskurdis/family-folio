import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import fs from "node:fs";
import path from "node:path";
import * as schema from "./schema";

export type Db = BetterSQLite3Database<typeof schema> & { $client: Database.Database };

export const PROFILE_SEED = [
  { id: "darius", displayName: "Darius" },
  { id: "rona", displayName: "Rona" },
] as const;

export function resolveDbPath(): string {
  return path.resolve(/* turbopackIgnore: true */ process.env.FAMILYFOLIO_DB_PATH ?? path.join(/* turbopackIgnore: true */ process.cwd(), "data", "familyfolio.sqlite"));
}

export function migrationsFolder(): string {
  return path.resolve(/* turbopackIgnore: true */ process.env.FAMILYFOLIO_MIGRATIONS ?? path.join(/* turbopackIgnore: true */ process.cwd(), "drizzle"));
}

/** Opens (and creates/migrates) a database. Applies pragmas, migrations and the two profiles. */
export function openDatabase(file: string = resolveDbPath(), opts: { readonly?: boolean } = {}): Db {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  const sqlite = new Database(file, { readonly: opts.readonly ?? false, fileMustExist: opts.readonly ?? false });
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("busy_timeout = 5000");
  if (!opts.readonly && file !== ":memory:") sqlite.pragma("journal_mode = WAL");
  const db = drizzle(sqlite, { schema }) as Db;
  if (!opts.readonly) {
    migrate(db, { migrationsFolder: migrationsFolder() });
    const insert = sqlite.prepare("INSERT OR IGNORE INTO profiles (id, display_name, base_currency) VALUES (?, ?, 'NOK')");
    for (const p of PROFILE_SEED) insert.run(p.id, p.displayName);
  }
  return db;
}

const globalForDb = globalThis as unknown as { __familyfolioDb?: Db; __familyfolioDbPath?: string };

/** Process-wide connection used by the web app. */
export function getDb(): Db {
  const file = resolveDbPath();
  if (!globalForDb.__familyfolioDb || globalForDb.__familyfolioDbPath !== file) {
    globalForDb.__familyfolioDb = openDatabase(file);
    globalForDb.__familyfolioDbPath = file;
  }
  return globalForDb.__familyfolioDb;
}
