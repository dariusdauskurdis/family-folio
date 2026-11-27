import { getDb } from "@/lib/db/client";
import { errorResponse, json, readJson } from "@/lib/http";
import { createTransaction } from "@/lib/services/transactions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const row = createTransaction(getDb(), await readJson(req));
    return json({ transaction: row }, 201);
  } catch (e) {
    return errorResponse(e);
  }
}
