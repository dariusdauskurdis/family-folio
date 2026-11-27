import "server-only";

export const REPORT_OPTIONS = ["transactions", "realized", "sources", "hideAmounts"] as const;

/** Renders the dedicated print route to an A4 PDF with Playwright's Chromium. */
export async function renderReportPdf(origin: string, scope: string, query: URLSearchParams): Promise<Buffer> {
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ javaScriptEnabled: true });
    const page = await context.newPage();
    // Only allow requests to this local server (no remote fetches from the report).
    await page.route("**/*", (route) => {
      const u = new URL(route.request().url());
      return u.origin === origin ? route.continue() : route.abort();
    });
    const res = await page.goto(`${origin}/report/${scope}?${query.toString()}`, { waitUntil: "networkidle", timeout: 30_000 });
    if (!res || !res.ok()) throw new Error(`Report page returned ${res?.status() ?? "no response"}`);
    await page.emulateMedia({ media: "print" });
    return await page.pdf({
      format: "A4",
      printBackground: true,
      preferCSSPageSize: true,
      displayHeaderFooter: true,
      headerTemplate: "<span></span>",
      footerTemplate: `<div style="width:100%;font-size:8px;color:#748198;padding:0 12mm;display:flex;justify-content:space-between;font-family:system-ui,sans-serif"><span>FamilyFolio · private</span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>`,
    });
  } finally {
    await browser.close();
  }
}
