import { NextResponse, type NextRequest } from "next/server";
import { json } from "@/lib/http";
import { renderReportPdf } from "@/lib/pdf";
import { scopeSchema } from "@/lib/validation";
import { accountParam, exportFilename } from "../export-params";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: Promise<{ scope: string }> }) {
  const parsed = scopeSchema.safeParse((await params).scope);
  if (!parsed.success) return json({ errors: ["Invalid scope."] }, 400);
  const query = new URLSearchParams();
  const account = accountParam(req.nextUrl.searchParams);
  if (account) query.set("account", account);
  try {
    const pdf = await renderReportPdf(req.nextUrl.origin, parsed.data, query);
    return new NextResponse(new Uint8Array(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${exportFilename(parsed.data, "pdf")}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    console.error(e);
    return json({ errors: [`PDF generation failed: ${(e as Error).message.split("\n")[0]}. Run "npx playwright install chromium" or use the print view.`] }, 500);
  }
}
