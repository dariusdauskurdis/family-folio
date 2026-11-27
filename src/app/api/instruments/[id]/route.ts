import { getDb } from "@/lib/db/client";
import { errorResponse, json } from "@/lib/http";
import { buildInstrumentDetail } from "@/lib/services/dashboard-data";
import { scopeSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const scope = scopeSchema.safeParse(new URL(req.url).searchParams.get("scope"));
    if (!scope.success) return json({ errors: ["Invalid scope."] }, 400);
    const detail = buildInstrumentDetail(getDb(), scope.data, id);
    if (!detail) return json({ errors: ["Company not found."] }, 404);
    return json(detail);
  } catch (e) {
    return errorResponse(e);
  }
}
