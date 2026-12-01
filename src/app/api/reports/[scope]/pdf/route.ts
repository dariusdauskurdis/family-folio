import { NextResponse, type NextRequest } from "next/server";
import { json } from "@/lib/http";
import { renderReportPdf, REPORT_OPTIONS } from "@/lib/pdf";
import { scopeSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: Promise<{ scope: string }> }) {
  const parsed = scopeSchema.safeParse((await params).scope);
  if (!parsed.success) return json({ errors: ["Invalid scope."] }, 400);
  const query = new URLSearchParams();
  for (const k of REPORT_OPTIONS) if (req.nextUrl.searchParams.get(k) === "1") query.set(k, "1");
  const account = req.nextUrl.searchParams.get("account");
  if (account && /^[A-Za-z0-9-]{1,64}$/.test(account)) query.set("account", account);
  try {
    const pdf = await renderReportPdf(req.nextUrl.origin, parsed.data, query);
    const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Oslo" }).format(new Date());
    return new NextResponse(new Uint8Array(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="familyfolio-${parsed.data}-${date}.pdf"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    console.error(e);
    return json({ errors: [`PDF generation failed: ${(e as Error).message.split("\n")[0]}. Run "npx playwright install chromium" or use the print view.`] }, 500);
  }
}
