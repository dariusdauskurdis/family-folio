import { getDb } from "@/lib/db/client";
import { errorResponse, json, readJson } from "@/lib/http";
import { deleteTransaction, MutationError, updateTransaction } from "@/lib/services/transactions";
import { profileIdSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    return json({ transaction: updateTransaction(getDb(), id, await readJson(req)) });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const body = (await readJson(req)) as { profileId?: unknown };
    const profile = profileIdSchema.safeParse(body?.profileId);
    if (!profile.success) throw new MutationError(["Deleting requires a personal portfolio (Darius or Rona). Family view is read-only."], 400);
    deleteTransaction(getDb(), id, profile.data);
    return json({ deleted: id });
  } catch (e) {
    return errorResponse(e);
  }
}
