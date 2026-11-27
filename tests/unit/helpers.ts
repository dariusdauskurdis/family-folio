import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDatabase, type Db } from "@/lib/db/client";

export function tempDb(): { db: Db; file: string; dir: string; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "familyfolio-test-"));
  const file = path.join(dir, "test.sqlite");
  const db = openDatabase(file);
  return { db, file, dir, cleanup: () => { db.$client.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

export const usdInstrument = { ticker: "TEST", mic: "XNAS", name: "Test Corp", currency: "USD" };

export function txInput(over: Record<string, unknown> = {}) {
  return {
    profileId: "darius",
    newAccount: { name: "Main", accountType: "ordinary" },
    newInstrument: usdInstrument,
    type: "BUY",
    executedAt: "2026-01-05T15:00:00.000Z",
    quantity: "10",
    price: "100",
    currency: "USD",
    feeAmount: "5",
    feeCurrency: "USD",
    fxRate: "10",
    fxSource: "broker",
    ...over,
  };
}
