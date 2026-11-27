import { getDb } from "@/lib/db/client";
import { errorResponse, json } from "@/lib/http";
import { fxAsOf } from "@/lib/services/dashboard-data";
import { currencySchema, isoDateSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Suggests a stored historical FX rate (on or before the date, at most 7 days older). Always an estimate. */
export async function GET(req: Request) {
  try {
    const sp = new URL(req.url).searchParams;
    const currency = currencySchema.safeParse(sp.get("currency"));
    const date = isoDateSchema.safeParse(sp.get("date"));
    if (!currency.success || !date.success) return json({ errors: ["currency and date (YYYY-MM-DD) are required."] }, 400);
    const row = fxAsOf(getDb(), currency.data, date.data);
    if (!row || (Date.parse(date.data) - Date.parse(row.date)) / 86_400_000 > 7) return json({ errors: ["No stored rate near that date."] }, 404);
    return json({ rate: row.rate, date: row.date, provider: row.provider, estimated: true });
  } catch (e) {
    return errorResponse(e);
  }
}
