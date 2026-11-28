import { z } from "zod";
import { DECIMAL_RE, dec } from "./finance/decimal";

export const SCOPES = ["darius", "rona", "family"] as const;
export type Scope = (typeof SCOPES)[number];
export const PROFILE_IDS = ["darius", "rona"] as const;
export type ProfileId = (typeof PROFILE_IDS)[number];

export const scopeSchema = z.enum(SCOPES);
export const profileIdSchema = z.enum(PROFILE_IDS);

export const currencySchema = z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Currency must be a 3-letter ISO 4217 code");
export const micSchema = z.string().trim().toUpperCase().regex(/^[A-Z0-9]{4}$/, "Exchange must be a 4-character MIC, e.g. XNAS, XOSL, XAMS");
export const tickerSchema = z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9.\-]{0,14}$/, "Ticker may contain letters, digits, '.' and '-'");
export const isinSchema = z.string().trim().toUpperCase().regex(/^[A-Z]{2}[A-Z0-9]{9}\d$/, "Invalid ISIN");
export const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD").refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s), "Invalid calendar date");
export const isoDateTimeSchema = z.iso.datetime({ offset: true, message: "Expected ISO-8601 date-time with timezone" });
export const httpsUrlSchema = z.url({ protocol: /^https?$/, message: "Expected an http(s) URL" }).max(2000);

const decimalString = z
  .union([z.string(), z.number()])
  .transform((v) => (typeof v === "number" ? String(v) : v.trim().replace(",", ".")))
  .refine((v) => DECIMAL_RE.test(v), { message: "Expected a plain decimal number", abort: true })
  .refine((v) => v.replace(/^-/, "").replace(".", "").length <= 30, "Too many digits");
export const positiveDecimal = decimalString.refine((v) => DECIMAL_RE.test(v) && dec(v).greaterThan(0), "Must be greater than zero");
export const nonNegativeDecimal = decimalString.refine((v) => DECIMAL_RE.test(v) && !dec(v).isNegative(), "Cannot be negative");

const optionalText = (max: number) =>
  z.string().trim().max(max).optional().nullable().transform((v) => (v ? v : null));

export const newInstrumentSchema = z.object({
  ticker: tickerSchema,
  mic: micSchema,
  name: z.string().trim().min(1, "Company name is required").max(120),
  currency: currencySchema,
  sector: optionalText(80),
  country: optionalText(80),
  isin: z.union([isinSchema, z.literal(""), z.null()]).optional().transform((v) => (v ? v : null)),
});
export type NewInstrumentInput = z.infer<typeof newInstrumentSchema>;

export const newAccountSchema = z.object({
  name: z.string().trim().min(1, "Account name is required").max(80),
  broker: optionalText(80),
  accountType: z.enum(["ordinary", "ASK", "other", "unknown"]),
  currency: currencySchema.default("NOK"),
});

export const transactionInputSchema = z
  .object({
    profileId: profileIdSchema,
    accountId: z.string().min(1).optional(),
    newAccount: newAccountSchema.optional(),
    instrumentId: z.string().min(1).optional(),
    newInstrument: newInstrumentSchema.optional(),
    type: z.enum(["BUY", "SELL", "SPLIT", "BANKRUPTCY", "CONVERT_OUT", "CONVERT_IN", "CASH_IN_LIEU"]),
    executedAt: isoDateTimeSchema,
    quantity: positiveDecimal,
    /** Zero only for a BANKRUPTCY, CONVERT_OUT or CASH_IN_LIEU (checked below). */
    price: nonNegativeDecimal,
    currency: currencySchema,
    feeAmount: nonNegativeDecimal.default("0"),
    feeCurrency: currencySchema,
    fxRate: positiveDecimal,
    fxSource: z.enum(["broker", "estimated", "base"]),
    brokerReference: optionalText(80),
    notes: optionalText(1000),
    confirmDuplicate: z.boolean().optional().default(false),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (!v.accountId === !v.newAccount) ctx.addIssue({ code: "custom", path: ["accountId"], message: "Choose an existing account or create a new one" });
    if (!v.instrumentId === !v.newInstrument) ctx.addIssue({ code: "custom", path: ["instrumentId"], message: "Choose an existing company or add a new one" });
    if (Date.parse(v.executedAt) > Date.now() + 5 * 60_000) ctx.addIssue({ code: "custom", path: ["executedAt"], message: "Execution date cannot be in the future" });
    if (Date.parse(v.executedAt) < Date.parse("1970-01-01T00:00:00Z")) ctx.addIssue({ code: "custom", path: ["executedAt"], message: "Execution date is too early" });
    if (v.type === "BANKRUPTCY" || v.type === "CONVERT_OUT") {
      // quantity = every share held (checked by the ledger); the shares leave at price 0.
      const what = v.type === "BANKRUPTCY" ? "A bankruptcy" : "A conversion out";
      if (!(DECIMAL_RE.test(String(v.price)) && dec(v.price).isZero())) ctx.addIssue({ code: "custom", path: ["price"], message: `${what} has price 0` });
      if (!(DECIMAL_RE.test(String(v.feeAmount)) && dec(v.feeAmount).isZero())) ctx.addIssue({ code: "custom", path: ["feeAmount"], message: `${what} has no fee` });
      if (!(DECIMAL_RE.test(String(v.fxRate)) && dec(v.fxRate).equals(1) && v.fxSource === "base")) ctx.addIssue({ code: "custom", path: ["fxRate"], message: `${what} uses FX rate 1 (base)` });
      return;
    }
    if (v.type === "CASH_IN_LIEU") {
      // quantity = the fractional share (checked by the ledger); price = cash per share, 0 when unknown.
      if (!(DECIMAL_RE.test(String(v.feeAmount)) && dec(v.feeAmount).isZero())) ctx.addIssue({ code: "custom", path: ["feeAmount"], message: "A fractional-share payout has no fee" });
      const zeroPrice = DECIMAL_RE.test(String(v.price)) && dec(v.price).isZero();
      if ((zeroPrice || v.currency === "NOK") && !(DECIMAL_RE.test(String(v.fxRate)) && dec(v.fxRate).equals(1) && v.fxSource === "base")) ctx.addIssue({ code: "custom", path: ["fxRate"], message: "A zero or NOK payout uses FX rate 1 (base)" });
      if (!zeroPrice && v.currency !== "NOK" && v.fxSource === "base") ctx.addIssue({ code: "custom", path: ["fxSource"], message: "A foreign-currency payout needs a broker or estimated FX rate" });
      return;
    }
    if (DECIMAL_RE.test(String(v.price)) && dec(v.price).isZero()) ctx.addIssue({ code: "custom", path: ["price"], message: "Must be greater than zero" });
    if (v.type === "CONVERT_IN") {
      // price and FX carry the old holding's cost; no money changes hands.
      if (!(DECIMAL_RE.test(String(v.feeAmount)) && dec(v.feeAmount).isZero())) ctx.addIssue({ code: "custom", path: ["feeAmount"], message: "A conversion has no fee" });
      if (v.fxSource !== "base") ctx.addIssue({ code: "custom", path: ["fxSource"], message: "A conversion carries cost (FX source base)" });
      return;
    }
    if (v.type === "SPLIT") {
      // quantity = new shares, price = old shares; no money changes hands.
      if (!(DECIMAL_RE.test(String(v.feeAmount)) && dec(v.feeAmount).isZero())) ctx.addIssue({ code: "custom", path: ["feeAmount"], message: "A split has no fee" });
      if (!(DECIMAL_RE.test(String(v.fxRate)) && dec(v.fxRate).equals(1) && v.fxSource === "base")) ctx.addIssue({ code: "custom", path: ["fxRate"], message: "A split uses FX rate 1 (base)" });
      return;
    }
    if (v.currency === "NOK" && !(DECIMAL_RE.test(String(v.fxRate)) && dec(v.fxRate).equals(1) && v.fxSource === "base")) ctx.addIssue({ code: "custom", path: ["fxRate"], message: "NOK trades use FX rate 1" });
    if (v.currency !== "NOK" && v.fxSource === "base") ctx.addIssue({ code: "custom", path: ["fxSource"], message: "Foreign-currency trades need a broker or estimated FX rate" });
    if (v.feeCurrency !== v.currency && v.feeCurrency !== "NOK") ctx.addIssue({ code: "custom", path: ["feeCurrency"], message: `Fee currency must be ${v.currency} or NOK` });
  });
export type TransactionInput = z.infer<typeof transactionInputSchema>;

export function zodMessages(err: z.ZodError): string[] {
  return err.issues.map((i) => (i.path.length ? `${i.path.join(".")}: ${i.message}` : i.message));
}
