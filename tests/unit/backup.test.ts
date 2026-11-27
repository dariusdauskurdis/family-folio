import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createBackup, restoreBackup, verifyBackup } from "@/lib/backup";
import { openDatabase } from "@/lib/db/client";
import { createTransaction } from "@/lib/services/transactions";
import { tempDb, txInput } from "./helpers";

let ctx: ReturnType<typeof tempDb>;
beforeEach(() => { ctx = tempDb(); });
afterEach(() => ctx.cleanup());

describe("backup and restore", () => {
  it("round-trips a live WAL database, verifies checksums and backs up before restoring", async () => {
    const t = createTransaction(ctx.db, txInput());
    const backups = path.join(ctx.dir, "backups");
    const { dir, manifest } = await createBackup(ctx.file, backups, { json: true });
    expect(manifest.rowCounts.transactions).toBe(1);
    expect(manifest.json).not.toBeNull();
    expect(verifyBackup(dir).ok).toBe(true);
    const exported = JSON.parse(fs.readFileSync(path.join(dir, "familyfolio.json"), "utf8"));
    expect(exported.tables.transactions[0].id).toBe(t.id);

    // Change the live DB after the backup.
    createTransaction(ctx.db, txInput({ accountId: t.accountId, instrumentId: t.instrumentId, newAccount: undefined, newInstrument: undefined, confirmDuplicate: true }));
    ctx.db.$client.close();

    await expect(restoreBackup(dir, ctx.file, backups, { confirm: false })).rejects.toThrow(/confirmation/);
    const { safetyBackup } = await restoreBackup(dir, ctx.file, backups, { confirm: true });
    expect(safetyBackup).not.toBeNull();
    expect(verifyBackup(safetyBackup!).manifest!.rowCounts.transactions).toBe(2);

    const reopened = openDatabase(ctx.file);
    expect(reopened.$client.prepare("select count(*) c from transactions").get()).toEqual({ c: 1 });
    ctx.db = reopened;
  });

  it("detects tampering", async () => {
    createTransaction(ctx.db, txInput());
    const { dir } = await createBackup(ctx.file, path.join(ctx.dir, "b"));
    fs.appendFileSync(path.join(dir, "familyfolio.sqlite"), "x");
    const r = verifyBackup(dir);
    expect(r.ok).toBe(false);
    expect(r.errors.join()).toMatch(/checksum/);
  });
});
