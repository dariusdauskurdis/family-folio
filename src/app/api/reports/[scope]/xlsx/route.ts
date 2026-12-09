import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/lib/db/client";
import { json } from "@/lib/http";
import { buildExportSheets } from "@/lib/services/export-workbook";
import { scopeSchema } from "@/lib/validation";
import { buildXlsx } from "@/lib/xlsx";
import { accountParam, exportFilename } from "../export-params";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: Promise<{ scope: string }> }) {
  const parsed = scopeSchema.safeParse((await params).scope);
  if (!parsed.success) return json({ errors: ["Invalid scope."] }, 400);
  try {
    const file = buildXlsx(buildExportSheets(getDb(), parsed.data, new Date(), accountParam(req.nextUrl.searchParams)));
    return new NextResponse(new Uint8Array(file), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${exportFilename(parsed.data, "xlsx")}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    console.error(e);
    return json({ errors: [`Excel export failed: ${(e as Error).message.split("\n")[0]}`] }, 500);
  }
}
