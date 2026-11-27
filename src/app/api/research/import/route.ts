import { getDb } from "@/lib/db/client";
import { errorResponse, json, readJson } from "@/lib/http";
import { importBundle } from "@/lib/research/importer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Imports a research bundle uploaded from the Update shared data dialog. Never registers new instruments. */
export async function POST(req: Request) {
  try {
    const body = (await readJson(req)) as { bundle?: unknown; dryRun?: unknown };
    const report = importBundle(getDb(), body?.bundle, { dryRun: body?.dryRun === true, allowRegister: false });
    return json(report, report.ok ? 200 : 422);
  } catch (e) {
    return errorResponse(e);
  }
}
