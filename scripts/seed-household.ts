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
 *   { "type": "DISTRIBUTION", "instrument": {…}, "effectiveDate": "2026-11-19", "price": "13.90", "feeAmount": "…",
 *     "feeCurrency": "USD", "fxRate": "…", "fxSource": "broker"|"estimated", "totalAmountNok": "301.28", "notes": "…" }
 * A distribution is cash paid on every share held in that account at 12:00 Oslo on effectiveDate (e.g. a special
 * distribution before a merger); price = gross per share, fee = tax withheld. Shares and cost stay; DNB reports
 * the net cash as realized.
 * A distribution may carry "quantity" when the broker paid on fewer shares than held (only the whole shares, e.g.
 * 2 of 2.625); without it every share held is used.
 * totalAmountNok (the contract note's "Oppgjørsbeløp", NOK, positive) is stored as the settlement amount; the
 * ledger then uses it as the exact cost/proceeds. "settlementDate" (YYYY-MM-DD, the statement's "Rentedato") is
 * optional on a BUY/SELL; without it the cash ledger estimates T+1 (US) / T+2.
 *
 * Cash (see src/lib/finance/cash.ts) — "cashTransactions": [...] in the account's file, amounts signed as on the
 * bank statement (+ in, − out), all NOK:
 *   { "type": "OPENING_BALANCE", "bookedDate": "2025-12-31", "amount": "1500.00", "notes": "…" }   ← first, exactly one
 *   { "type": "DEPOSIT" | "WITHDRAWAL" | "DIVIDEND" | "INTEREST" | "FEE" | "TAX" | "ADJUSTMENT" | "OTHER",
 *     "bookedDate": "…", "valueDate": "…" (optional, default bookedDate), "amount": "-2500", "reference": "…", "notes": "…" }
 *   { "type": "TRANSFER_OUT", "toAccount": "ASK account", "bookedDate": "…", "valueDate": "…", "amount": "-5000", … }
 * A transfer is written once, in the sending account's file; it creates both legs (the other account must
 * already exist with an opening balance, so its file must sort first or already be imported).
 * Cash from trades is never listed here: it is derived from the trades. Rows already present are skipped.
 * "account.accountType" also updates the type of an existing account (e.g. unknown → ordinary).
 * The file is the source of truth: re-running corrects price, fee, FX and settlement amount of trades already
 * imported (matched by broker reference), and re-carries the cost of conversions whose old company's cost
 * changed. Every correction is audited.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { openDatabase, resolveDbPath, type Db } from "../src/lib/db/client";
import { accounts, instruments, transactions } from "../src/lib/db/schema";
import { applySplit, buildPositions, FRACTION_DP, fractionalPart, positionKey } from "../src/lib/finance/ledger";
import { dec, decStr } from "../src/lib/finance/decimal";
import { createTransaction, MutationError, patchTransaction, toLedgerTx } from "../src/lib/services/transactions";
import { createCashTransaction, createTransfer, ensureAccount, setAccountType } from "../src/lib/services/cash";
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
  settlementDate?: string;
  notes: string | null;
}
interface SeedCash {
  type: "OPENING_BALANCE" | "DEPOSIT" | "WITHDRAWAL" | "DIVIDEND" | "INTEREST" | "FEE" | "TAX" | "ADJUSTMENT" | "OTHER" | "TRANSFER_OUT";
  bookedDate: string;
  valueDate?: string;
  amount: string;
  toAccount?: string;
  reference?: string;
  source?: string;
  notes?: string;
}
interface SeedCashInLieu { price: string; fxRate?: string; fxSource?: "broker" | "estimated" | "base"; notes?: string }
interface SeedSplit { type: "SPLIT"; instrument: SeedInstrument; effectiveDate: string; to: string; from: string; notes?: string; cashInLieu?: SeedCashInLieu }
interface SeedConversion { type: "CONVERSION"; instrument: SeedInstrument; into: SeedInstrument; effectiveDate: string; quantity: string; notes?: string }
interface SeedDistribution {
  type: "DISTRIBUTION"; instrument: SeedInstrument; effectiveDate: string; price: string; feeAmount: string; feeCurrency: string;
  fxRate: string; fxSource: "broker" | "estimated"; totalAmountNok?: string; notes?: string; quantity?: string;
}
interface SeedBankruptcy { type: "BANKRUPTCY"; instrument: SeedInstrument; effectiveDate: string; quantity?: string; notes?: string }
interface SeedFile {
  owner: "darius" | "rona";
  account: { name: string; broker: string | null; accountType: "ordinary" | "ASK" | "other" | "unknown"; currency?: string };
  transactions: SeedTrade[];
  corporateActions?: (SeedSplit | SeedBankruptcy | SeedConversion | SeedDistribution)[];
  cashTransactions?: SeedCash[];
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
    rows.push({
      sortKey: executedAt,
      instrument: t.instrument,
      label: `${t.tradeDate} ${t.type} ${t.quantity} ${t.instrument.ticker}`,
      input: {
        type: t.type, executedAt, quantity: t.quantity, price: t.price, currency: t.currency,
        feeAmount: t.feeAmount, feeCurrency: t.feeCurrency, fxRate: t.fxRate, fxSource: t.fxSource,
        settlementNok: t.totalAmountNok ? t.totalAmountNok.replace(/^-/, "") : null,
        ...(t.settlementDate ? { settlementDate: t.settlementDate } : {}),
        brokerReference: t.brokerReference, notes: t.notes,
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
    if (s.type === "DISTRIBUTION") {
      const executedAt = osloToUtc(s.effectiveDate, "12:00:00");
      rows.push({
        sortKey: executedAt,
        instrument: s.instrument,
        label: `${s.effectiveDate} CASH_DISTRIBUTION ${s.instrument.ticker}`,
        writeOffAll: !s.quantity, // paid on every share held unless the file says how many
        input: {
          type: "CASH_DISTRIBUTION", executedAt, quantity: s.quantity ?? null, price: s.price, currency: s.instrument.currency,
          feeAmount: s.feeAmount, feeCurrency: s.feeCurrency, fxRate: s.fxRate, fxSource: s.fxSource,
          settlementNok: s.totalAmountNok ?? null, brokerReference: null, notes: s.notes ?? null,
        },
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

  // The account may hold only cash (no trades yet), and its type may have been corrected in the file.
  if (f.transactions.length === 0 || accountId(f)) {
    const acc = ensureAccount(db, f.owner, { name: f.account.name, broker: f.account.broker, accountType: f.account.accountType, currency: f.account.currency });
    if (f.account.accountType !== "unknown" && setAccountType(db, acc.id, f.account.accountType)) console.log(`  ↻ account "${f.account.name}" type set to ${f.account.accountType}`);
  }

  let created = 0;
  let skipped = 0;
  let corrected = 0;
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
      // Already imported: re-carry the cost (the old company's cost may have been corrected since).
      const existing = acc && inst
        ? db.select().from(transactions).where(and(eq(transactions.accountId, acc), eq(transactions.instrumentId, inst), eq(transactions.type, "CONVERT_IN"), eq(transactions.executedAt, r.sortKey))).all()
        : [];
      if (existing.length === 1) {
        try {
          if (patchTransaction(db, existing[0]!.id, { price: String(r.input.price), fxRate: String(r.input.fxRate) }).length) {
            corrected++;
            console.log(`  ↻ ${r.label}: carried cost updated`);
          }
        } catch (e) {
          failed = true;
          console.error(`  ✗ ${r.label}: ${e instanceof Error ? e.message : String(e)}`);
          break;
        }
        skipped++;
        continue;
      }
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
        // Bring a trade imported earlier in line with the file (matched by broker reference).
        const ref = r.input.brokerReference as string | null;
        if (acc && ref && (r.input.type === "BUY" || r.input.type === "SELL")) {
          const existing = db.select().from(transactions).where(and(eq(transactions.accountId, acc), eq(transactions.brokerReference, ref))).all();
          if (existing.length === 1) {
            try {
              const changed = patchTransaction(db, existing[0]!.id, {
                price: String(r.input.price), feeAmount: String(r.input.feeAmount), fxRate: String(r.input.fxRate),
                settlementNok: (r.input.settlementNok as string | null | undefined) ?? null,
                ...(r.input.settlementDate ? { settlementDate: r.input.settlementDate as string } : {}),
              });
              if (changed.length) {
                corrected++;
                if (process.env.SEED_VERBOSE || !changed.every((c) => c === "settlementNok" || c === "settlementDate")) console.log(`  ↻ ${r.label}: ${changed.join(", ")} corrected`);
              }
            } catch (e2) {
              failed = true;
              console.error(`  ✗ ${r.label}: ${e2 instanceof Error ? e2.message : String(e2)}`);
              break;
            }
          }
        }
        continue;
      }
      failed = true;
      console.error(`  ✗ ${r.label}: ${e instanceof Error ? e.message : String(e)}`);
      break;
    }
  }
  console.log(`${path.basename(file)} (${f.owner}): ${created} created, ${skipped} already present${corrected ? ` (${corrected} corrected)` : ""}, ${rows.length} rows in file`);

  // Cash movements: opening balance first, then by date (file order within a day).
  const cashRows = [...(f.cashTransactions ?? [])].sort((a, b) => (a.type === "OPENING_BALANCE" ? -1 : b.type === "OPENING_BALANCE" ? 1 : a.bookedDate.localeCompare(b.bookedDate)));
  let cashCreated = 0, cashSkipped = 0;
  const acc = !failed ? accountId(f) : undefined;
  for (const c of failed ? [] : cashRows) {
    const label = `${c.bookedDate} ${c.type} ${c.amount}`;
    try {
      if (!acc) throw new Error(`account "${f.account.name}" does not exist`);
      const common = { profileId: f.owner, bookedDate: c.bookedDate, valueDate: c.valueDate, reference: c.reference ?? null, source: c.source ?? null, notes: c.notes ?? null };
      if (c.type === "TRANSFER_OUT") {
        const to = c.toAccount ? db.select().from(accounts).where(eq(accounts.name, c.toAccount)).all() : [];
        if (to.length !== 1) throw new Error(`"toAccount" must name exactly one existing account (got ${JSON.stringify(c.toAccount)})`);
        createTransfer(db, { ...common, fromAccountId: acc, toAccountId: to[0]!.id, amount: c.amount.replace(/^-/, "") });
      } else {
        createCashTransaction(db, { ...common, accountId: acc, type: c.type, amount: c.amount });
      }
      cashCreated++;
    } catch (e) {
      if (e instanceof MutationError && e.code === "DUPLICATE_WARNING") { cashSkipped++; continue; }
      failed = true;
      console.error(`  ✗ cash ${label}: ${e instanceof Error ? e.message : String(e)}`);
      break;
    }
  }
  if (cashRows.length) console.log(`  cash: ${cashCreated} created, ${cashSkipped} already present, ${cashRows.length} rows in file`);
}

db.$client.close();
if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
if (failed) {
  console.error("Stopped at the first error. Rows before it were saved (or, in a dry run, nothing was).");
  process.exit(1);
}
if (!flags.has("dry-run")) console.log("Done. Open or reload the dashboard.");
