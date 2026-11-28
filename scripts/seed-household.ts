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
 * corporateActions[] holds splits and bankruptcies:
 *   { "type": "SPLIT", "instrument": {…}, "effectiveDate": "2024-06-10", "to": "10", "from": "1" }
 *   { "type": "BANKRUPTCY", "instrument": {…}, "effectiveDate": "2025-03-14", "quantity": "120", "notes": "…" }
 *   { "type": "CONVERSION", "instrument": {…old}, "into": {…new}, "effectiveDate": "2025-02-20", "quantity": "1", "notes": "…" }
 * A conversion (merger / share exchange) removes every share of the old company held in that account
 * at 00:00 Oslo on effectiveDate and adds `quantity` new shares carrying the old cost; nothing is
 * realized. Cash paid for fractional shares is not recorded. Both companies must trade in the same currency.
 * A split may carry "cashInLieu": { "price": "0" } (optionally "fxRate", "fxSource") when the broker paid the
 * leftover fractional share out in cash: right after the split a CASH_IN_LIEU removes that fraction at
 * `price` cash per new share (instrument currency). Use "0" only when the cash is unknown or nil.
 * A bankruptcy writes off every share still held in that account at the end of effectiveDate
 * (23:59 Oslo); their whole cost becomes a realized loss. "quantity" is optional — when given it
 * must match the shares held, otherwise the held count is taken from the ledger.
 * Trade times on DNB contract notes are Oslo local time; trades without a time get 12:00 Oslo.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { openDatabase, resolveDbPath, type Db } from "../src/lib/db/client";
import { accounts, instruments, transactions } from "../src/lib/db/schema";
import { applySplit, buildPositions, FRACTION_DP, fractionalPart, positionKey } from "../src/lib/finance/ledger";
import { dec, decStr } from "../src/lib/finance/decimal";
import { createTransaction, MutationError, toLedgerTx } from "../src/lib/services/transactions";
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
interface SeedCashInLieu { price: string; fxRate?: string; fxSource?: "broker" | "estimated" | "base"; notes?: string }
interface SeedSplit { type: "SPLIT"; instrument: SeedInstrument; effectiveDate: string; to: string; from: string; notes?: string; cashInLieu?: SeedCashInLieu }
interface SeedConversion { type: "CONVERSION"; instrument: SeedInstrument; into: SeedInstrument; effectiveDate: string; quantity: string; notes?: string }
interface SeedBankruptcy { type: "BANKRUPTCY"; instrument: SeedInstrument; effectiveDate: string; quantity?: string; notes?: string }
interface SeedFile {
  owner: "darius" | "rona";
  account: { name: string; broker: string | null; accountType: "ordinary" | "ASK" | "other" | "unknown"; currency?: string };
  transactions: SeedTrade[];
  corporateActions?: (SeedSplit | SeedBankruptcy | SeedConversion)[];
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
/** Position of one account just before a moment, from the ledger already in the database. */
function positionBefore(acc: string | undefined, inst: string | undefined, at: string) {
  if (!acc || !inst) return undefined;
  const rows = db.select().from(transactions).where(and(eq(transactions.accountId, acc), eq(transactions.instrumentId, inst))).all()
    .filter((t) => t.executedAt < at); // excludes a write-off already imported, so a re-run is detected as a duplicate
  return buildPositions(rows.map(toLedgerTx)).get(positionKey(acc, inst));
}
function sharesHeldBefore(acc: string | undefined, inst: string | undefined, at: string): string {
  return positionBefore(acc, inst, at)?.quantity.toFixed() ?? "0";
}
function instrumentId(i: SeedInstrument): string | undefined {
  return db.select().from(instruments).where(and(eq(instruments.ticker, appTicker(i.ticker)), eq(instruments.mic, i.mic))).get()?.id;
}

let failed = false;
for (const file of files) {
  const f = JSON.parse(fs.readFileSync(file, "utf8")) as SeedFile;
  type Row = { sortKey: string; input: Record<string, unknown>; label: string; instrument: SeedInstrument; writeOffAll?: boolean; carryFrom?: SeedInstrument; fractionAfter?: { to: string; from: string } };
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
    if (s.type === "CONVERSION") {
      if (s.instrument.currency !== s.into.currency) throw new Error(`${s.effectiveDate} CONVERSION ${s.instrument.ticker}: both companies must trade in the same currency.`);
      const executedAt = osloToUtc(s.effectiveDate, "00:00:00");
      const base = { executedAt, currency: s.instrument.currency, feeAmount: "0", feeCurrency: s.instrument.currency, fxSource: "base", brokerReference: null, notes: s.notes ?? null };
      rows.push({
        sortKey: executedAt, instrument: s.instrument, writeOffAll: true,
        label: `${s.effectiveDate} CONVERT_OUT ${s.instrument.ticker} → ${s.into.ticker}`,
        input: { ...base, type: "CONVERT_OUT", quantity: null, price: "0", fxRate: "1" },
      });
      rows.push({
        sortKey: executedAt, instrument: s.into, carryFrom: s.instrument,
        label: `${s.effectiveDate} CONVERT_IN ${s.quantity} ${s.into.ticker} ← ${s.instrument.ticker}`,
        input: { ...base, type: "CONVERT_IN", quantity: s.quantity, price: null, fxRate: null },
      });
      continue;
    }
    if (s.type === "BANKRUPTCY") {
      // Effective after the last trade of the day: 23:59 Oslo.
      const executedAt = osloToUtc(s.effectiveDate, "23:59:00");
      rows.push({
        sortKey: executedAt,
        instrument: s.instrument,
        label: `${s.effectiveDate} BANKRUPTCY ${s.instrument.ticker}`,
        writeOffAll: !s.quantity,
        input: {
          type: "BANKRUPTCY", executedAt, quantity: s.quantity ?? null, price: "0", currency: s.instrument.currency,
          feeAmount: "0", feeCurrency: s.instrument.currency, fxRate: "1", fxSource: "base",
          brokerReference: null, notes: s.notes ?? null,
        },
      });
      continue;
    }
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
    if (s.cashInLieu) {
      const c = s.cashInLieu;
      const zero = dec(c.price).isZero();
      rows.push({
        sortKey: executedAt, // same time as the split; file order keeps it after
        instrument: s.instrument,
        fractionAfter: { to: s.to, from: s.from },
        label: `${s.effectiveDate} CASH_IN_LIEU ${s.instrument.ticker}`,
        input: {
          type: "CASH_IN_LIEU", executedAt, quantity: null, price: c.price, currency: s.instrument.currency,
          feeAmount: "0", feeCurrency: s.instrument.currency,
          fxRate: c.fxRate ?? "1", fxSource: c.fxSource ?? (zero || s.instrument.currency === "NOK" ? "base" : "broker"),
          brokerReference: null, notes: c.notes ?? s.notes ?? null,
        },
      });
    }
  }
  rows.sort((a, b) => a.sortKey.localeCompare(b.sortKey)); // stable: same-time rows keep file order

  let created = 0;
  let skipped = 0;
  for (const r of rows) {
    const acc = accountId(f);
    const inst = instrumentId(r.instrument);
    if (r.carryFrom) {
      // price = old native cost per new share; FX = old NOK cost per native unit → NOK cost carries over.
      const old = positionBefore(acc, instrumentId(r.carryFrom), r.sortKey);
      if (!old || !old.costNative.greaterThan(0)) {
        failed = true;
        console.error(`  ✗ ${r.label}: no ${r.carryFrom.ticker} cost held in "${f.account.name}" before that date.`);
        break;
      }
      r.input.price = decStr(old.costNative.dividedBy(dec(String(r.input.quantity))).toSignificantDigits(20)); // fits the 30-digit limit
      r.input.fxRate = decStr(old.costNok.dividedBy(old.costNative).toSignificantDigits(20));
    }
    if (r.fractionAfter) {
      // The split row is at the same time, so positionBefore() still sees the pre-split count.
      const held = positionBefore(acc, inst, r.sortKey)?.quantity ?? dec(0);
      const fraction = fractionalPart(applySplit(held, { quantity: r.fractionAfter.to, price: r.fractionAfter.from }));
      if (fraction.isZero()) {
        failed = true;
        console.error(`  ✗ ${r.label}: the split leaves ${applySplit(held, { quantity: r.fractionAfter.to, price: r.fractionAfter.from }).toFixed()} shares, no fraction to pay out.`);
        break;
      }
      r.input.quantity = decStr(fraction.toDecimalPlaces(FRACTION_DP));
    }
    if (r.writeOffAll) {
      r.input.quantity = sharesHeldBefore(acc, inst, r.sortKey);
      if (r.input.quantity === "0") {
        failed = true;
        console.error(`  ✗ ${r.label}: no ${r.instrument.ticker} shares are held in "${f.account.name}" on that date, so there is nothing to write off.`);
        break;
      }
    }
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
