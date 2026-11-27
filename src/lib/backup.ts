/**
 * Consistent SQLite backups (SQLite online backup API, safe with WAL), optional versioned JSON
 * export, manifest with checksums, verification and confirmed restore.
 */
import Database from "better-sqlite3";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const BACKUP_FORMAT = 1;
const SQLITE_NAME = "familyfolio.sqlite";
const JSON_NAME = "familyfolio.json";
const MANIFEST = "manifest.json";

export interface Manifest {
  format: number;
  app: "familyfolio";
  createdAt: string;
  sourceDb: string;
  sqlite: { file: string; sha256: string; bytes: number };
  json: { file: string; sha256: string; bytes: number } | null;
  migrations: string[];
  rowCounts: Record<string, number>;
}

function sha256File(file: string) {
  return createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function tables(db: Database.Database): string[] {
  return (db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[]).map((r) => r.name);
}

function rowCounts(db: Database.Database): Record<string, number> {
  return Object.fromEntries(tables(db).map((t) => [t, (db.prepare(`SELECT count(*) c FROM "${t}"`).get() as { c: number }).c]));
}

function migrations(db: Database.Database): string[] {
  try {
    return (db.prepare("SELECT hash FROM __drizzle_migrations ORDER BY created_at").all() as { hash: string }[]).map((r) => r.hash);
  } catch {
    return [];
  }
}

function timestamp(d = new Date()) {
  return d.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z").replace("T", "-");
}

export async function createBackup(sourceDb: string, backupsRoot: string, opts: { json?: boolean; label?: string } = {}): Promise<{ dir: string; manifest: Manifest }> {
  if (!fs.existsSync(sourceDb)) throw new Error(`Database not found: ${sourceDb}`);
  const dir = path.join(backupsRoot, `familyfolio-${timestamp()}${opts.label ? `-${opts.label}` : ""}`);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const src = new Database(sourceDb, { readonly: true, fileMustExist: true });
  try {
    const sqliteFile = path.join(dir, SQLITE_NAME);
    await src.backup(sqliteFile);
    const snap = new Database(sqliteFile, { readonly: true });
    let jsonInfo: Manifest["json"] = null;
    let counts: Record<string, number>;
    let migs: string[];
    try {
      counts = rowCounts(snap);
      migs = migrations(snap);
      if (opts.json) {
        const data: Record<string, unknown[]> = {};
        for (const t of tables(snap)) data[t] = snap.prepare(`SELECT * FROM "${t}"`).all();
        const jsonFile = path.join(dir, JSON_NAME);
        fs.writeFileSync(jsonFile, JSON.stringify({ format: BACKUP_FORMAT, exportedAt: new Date().toISOString(), tables: data }, null, 2), { mode: 0o600 });
        jsonInfo = { file: JSON_NAME, sha256: sha256File(jsonFile), bytes: fs.statSync(jsonFile).size };
      }
    } finally {
      snap.close();
    }
    fs.chmodSync(sqliteFile, 0o600);
    const manifest: Manifest = {
      format: BACKUP_FORMAT,
      app: "familyfolio",
      createdAt: new Date().toISOString(),
      sourceDb: path.basename(sourceDb),
      sqlite: { file: SQLITE_NAME, sha256: sha256File(sqliteFile), bytes: fs.statSync(sqliteFile).size },
      json: jsonInfo,
      migrations: migs,
      rowCounts: counts,
    };
    fs.writeFileSync(path.join(dir, MANIFEST), JSON.stringify(manifest, null, 2), { mode: 0o600 });
    const check = verifyBackup(dir);
    if (!check.ok) throw new Error(`Backup verification failed: ${check.errors.join("; ")}`);
    return { dir, manifest };
  } finally {
    src.close();
  }
}

export function verifyBackup(dir: string): { ok: boolean; errors: string[]; manifest?: Manifest } {
  const errors: string[] = [];
  const mPath = path.join(dir, MANIFEST);
  if (!fs.existsSync(mPath)) return { ok: false, errors: [`No ${MANIFEST} in ${dir}`] };
  const manifest = JSON.parse(fs.readFileSync(mPath, "utf8")) as Manifest;
  if (manifest.app !== "familyfolio" || manifest.format !== BACKUP_FORMAT) errors.push("Unsupported backup format.");
  const sqliteFile = path.join(dir, manifest.sqlite.file);
  if (!fs.existsSync(sqliteFile)) return { ok: false, errors: [...errors, "SQLite file missing."], manifest };
  if (sha256File(sqliteFile) !== manifest.sqlite.sha256) errors.push("SQLite checksum mismatch.");
  const db = new Database(sqliteFile, { readonly: true, fileMustExist: true });
  try {
    const integrity = db.pragma("integrity_check", { simple: true });
    if (integrity !== "ok") errors.push(`integrity_check: ${String(integrity)}`);
    const fk = db.pragma("foreign_key_check") as unknown[];
    if (fk.length) errors.push(`${fk.length} foreign key violation(s).`);
    const counts = rowCounts(db);
    for (const [t, c] of Object.entries(manifest.rowCounts)) if (counts[t] !== c) errors.push(`Row count mismatch for ${t}: ${counts[t]} vs ${c}`);
  } finally {
    db.close();
  }
  if (manifest.json) {
    const jf = path.join(dir, manifest.json.file);
    if (!fs.existsSync(jf) || sha256File(jf) !== manifest.json.sha256) errors.push("JSON export missing or checksum mismatch.");
  }
  return { ok: errors.length === 0, errors, manifest };
}

/**
 * Restores a verified backup over `targetDb`. Requires confirm=true. The current database is
 * backed up first (label "pre-restore"). Stop the web server before restoring.
 */
export async function restoreBackup(dir: string, targetDb: string, backupsRoot: string, opts: { confirm: boolean }): Promise<{ safetyBackup: string | null }> {
  if (!opts.confirm) throw new Error("Restore requires explicit confirmation (--confirm).");
  const check = verifyBackup(dir);
  if (!check.ok) throw new Error(`Backup is not valid: ${check.errors.join("; ")}`);
  let safetyBackup: string | null = null;
  if (fs.existsSync(targetDb)) safetyBackup = (await createBackup(targetDb, backupsRoot, { label: "pre-restore" })).dir;
  fs.mkdirSync(path.dirname(targetDb), { recursive: true });
  const src = new Database(path.join(dir, check.manifest!.sqlite.file), { readonly: true, fileMustExist: true });
  try {
    // The online backup API writes a consistent copy into the target (handles WAL correctly).
    await src.backup(targetDb);
  } finally {
    src.close();
  }
  const restored = new Database(targetDb, { fileMustExist: true });
  try {
    if (restored.pragma("integrity_check", { simple: true }) !== "ok") throw new Error("Restored database failed integrity_check.");
    const counts = rowCounts(restored);
    for (const [t, c] of Object.entries(check.manifest!.rowCounts)) if (counts[t] !== c) throw new Error(`Restored row count mismatch for ${t}.`);
    restored.pragma("journal_mode = WAL");
  } finally {
    restored.close();
  }
  return { safetyBackup };
}
