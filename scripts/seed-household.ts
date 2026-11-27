/**
 * Loads REAL household trades from private JSON files into the FamilyFolio database.
 *
 *   npm run seed:household                          # every data/seed/*.json
 *   npm run seed:household -- data/seed/darius-trades.json
 *   npm run seed:household -- --dry-run             # validate against a throwaway copy, write nothing
 *
 * The JSON files live in data/seed/ (gitignored) — never commit them.
 * Every row goes through createTransaction(), so the normal validation, oversell checks and
 * audit trail apply. Re-running is safe: rows whose broker reference (or, for splits, whose
 * date/ratio) already exists are skipped.
 *
 * File format: see data/seed/*.json — { owner, account, transactions[], corporateActions[] }.
 * Trade times on DNB contract notes are Oslo local time; trades without a time get 12:00 Oslo.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { openDatabase, resolveDbPath, type Db } from "../src/lib/db/client";
import { accounts, instruments } from "../src/lib/db/schema";
import { createTransaction, MutationError } from "../src/lib/services/transactions";
import { parseArgs } from "./_args";

interface SeedInstrument { name: string; ticker: string; mic: string; currency: string }
interface SeedTrade {
  brokerReference: string | null;
  type: "BUY" | "SELL";
  instrument: SeedInstrument;
  tradeDate: string;
  tradeTime?: string | null;
  quantity: string;
  price: string;
  currency: string;
  fxRate: string;
  fxSource: "broker" | "estimated" | "base";
  feeAmount: string;
  feeCurrency: string;
  totalAmountNok?: string;
  notes: string | null;
}
interface SeedSplit { type: "SPLIT"; instrument: SeedInstrument; effectiveDate: string; to: string; from: string; notes?: string }
interface SeedFile {
  owner: "darius" | "rona";
  account: { name: string; broker: string | null; accountType: "ordinary" | "ASK" | "other" | "unknown"; currency?: string };
  transactions: SeedTrade[];
  corporateActions?: SeedSplit[];
}

const { flags, positional } = parseArgs();
const seedDir = path.join("data", "seed");
const files = positional.length
  ? positional
  : fs.existsSync(seedDir) ? fs.readdirSync(seedDir).filter((f) => f.endsWith(".json")).sort().map((f) => path.join(seedDir, f)) : [];
if (!files.length) {
  console.error(`No seed files. Put your trades in ${seedDir}/*.json (gitignored).`);
  process.exit(1);
}

/** Converts an Oslo wall-clock time to an ISO UTC timestamp (handles CET/CEST). */
function osloToUtc(date: string, time: string): string {
  const naive = Date.parse(`${date}T${time}Z`);
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Oslo", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
    .formatToParts(new Date(naive))
    .reduce<Record<string, string>>((o, p) => ((o[p.type] = p.value), o), {});
  const asOslo = Date.parse(`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}Z`);
  return new Date(naive - (asOslo - naive)).toISOString();
}

/** The app's ticker rule allows letters, digits, '.' and '-'; DNB writes share classes with a space ("HM B"). */
const appTicker = (t: string) => t.trim().replace(/\s+/g, "-");

let target = resolveDbPath();
let tmpDir: string | null = null;
if (flags.has("dry-run")) {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "familyfolio-seed-"));
  const copy = path.join(tmpDir, "dry.sqlite");
  if (fs.existsSync(target)) {
    const src = openDatabase(target, { readonly: true });
    src.$client.prepare(`VACUUM INTO ?`).run(copy);
    src.$client.close();
  }
  target = copy;
}
console.log(`${flags.has("dry-run") ? "DRY RUN against a copy of" : "Seeding"} ${resolveDbPath()}`);
const db: Db = openDatabase(target);

function accountId(f: SeedFile): string | undefined {
  return db.select().from(accounts).where(and(eq(accounts.profileId, f.owner), eq(accounts.name, f.account.name))).get()?.id;
}
function instrumentId(i: SeedInstrument): string | undefined {
  return db.select().from(instruments).where(and(eq(instruments.ticker, appTicker(i.ticker)), eq(instruments.mic, i.mic))).get()?.id;
}

let failed = false;
for (const file of files) {
  const f = JSON.parse(fs.readFileSync(file, "utf8")) as SeedFile;
  type Row = { sortKey: string; input: Record<string, unknown>; label: string; instrument: SeedInstrument };
  const rows: Row[] = [];
  for (const t of f.transactions) {
    const executedAt = osloToUtc(t.tradeDate, t.tradeTime ?? "12:00:00");
    const total = t.totalAmountNok ? `Contract note total ${t.totalAmountNok} NOK.` : null;
    rows.push({
      sortKey: executedAt,
      instrument: t.instrument,
      label: `${t.tradeDate} ${t.type} ${t.quantity} ${t.instrument.ticker}`,
      input: {
        type: t.type, executedAt, quantity: t.quantity, price: t.price, currency: t.currency,
        feeAmount: t.feeAmount, feeCurrency: t.feeCurrency, fxRate: t.fxRate, fxSource: t.fxSource,
        brokerReference: t.brokerReference, notes: [t.notes, total].filter(Boolean).join(" ") || null,
      },
    });
  }
  for (const s of f.corporateActions ?? []) {
    // Effective before the first trade of the day: 00:00 Oslo.
    const executedAt = osloToUtc(s.effectiveDate, "00:00:00");
    rows.push({
      sortKey: executedAt,
      instrument: s.instrument,
      label: `${s.effectiveDate} SPLIT ${s.to}-for-${s.from} ${s.instrument.ticker}`,
      input: {
        type: "SPLIT", executedAt, quantity: s.to, price: s.from, currency: s.instrument.currency,
        feeAmount: "0", feeCurrency: s.instrument.currency, fxRate: "1", fxSource: "base",
        brokerReference: null, notes: s.notes ?? null,
      },
    });
  }
  rows.sort((a, b) => a.sortKey.localeCompare(b.sortKey)); // stable: same-time rows keep file order

  let created = 0;
  let skipped = 0;
  for (const r of rows) {
    const acc = accountId(f);
    const inst = instrumentId(r.instrument);
    const input = {
      profileId: f.owner,
      ...(acc ? { accountId: acc } : { newAccount: { name: f.account.name, broker: f.account.broker, accountType: f.account.accountType, currency: f.account.currency ?? "NOK" } }),
      ...(inst ? { instrumentId: inst } : { newInstrument: { ...r.instrument, ticker: appTicker(r.instrument.ticker) } }),
      ...r.input,
    };
    try {
      createTransaction(db, input);
      created++;
    } catch (e) {
      if (e instanceof MutationError && e.code === "DUPLICATE_WARNING") {
        skipped++;
        continue;
      }
      failed = true;
      console.error(`  ✗ ${r.label}: ${e instanceof Error ? e.message : String(e)}`);
      break;
    }
  }
  console.log(`${path.basename(file)} (${f.owner}): ${created} created, ${skipped} already present, ${rows.length} rows in file`);
}

db.$client.close();
if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
if (failed) {
  console.error("Stopped at the first error. Rows before it were saved (or, in a dry run, nothing was).");
  process.exit(1);
}
if (!flags.has("dry-run")) console.log("Done. Open or reload the dashboard.");
